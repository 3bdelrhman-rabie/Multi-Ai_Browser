package com.multiai.browser.webview

import android.annotation.SuppressLint
import android.app.DownloadManager
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
import android.net.http.SslError
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.Message
import android.util.Base64
import android.view.View
import android.view.ViewGroup
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.SslErrorHandler
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.appcompat.app.AppCompatDelegate
import androidx.webkit.WebSettingsCompat
import androidx.webkit.WebViewFeature
import com.multiai.browser.data.export.TranscriptExporter
import com.multiai.browser.model.AiPreset
import com.multiai.browser.scraper.ScraperConfigRepository
import com.multiai.browser.scraper.TranscriptExtractor
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.util.Collections
import java.util.WeakHashMap
import java.util.concurrent.ConcurrentHashMap

interface WebViewEventListener {
    fun onTabUpdated(
        tabId: String,
        url: String,
        title: String?,
        isLoading: Boolean,
        progress: Int,
        canGoBack: Boolean,
        canGoForward: Boolean
    )

    fun onWebViewEvicted(tabId: String, savedUrl: String)

    fun onShowFileChooser(
        filePathCallback: ValueCallback<Array<Uri>>?,
        fileChooserParams: WebChromeClient.FileChooserParams?
    ): Boolean

    fun onOpenOAuthPopup(popupWebView: WebView)
    fun onCloseOAuthPopup(popupWebView: WebView)
    fun onQuotaLimitDetected(tabId: String, reason: String)
    fun onLongChatThresholdExceeded(tabId: String, charCount: Int)
    fun onChatLengthUpdated(tabId: String, charCount: Int)
    fun onDraftBackupAvailable(tabId: String, draftText: String?)
    fun onAudioPermissionRequested(request: PermissionRequest)
    fun onFileDownloaded(fileName: String)
    fun onMainFrameError(tabId: String, failingUrl: String, errorCode: Int, description: String)
    fun onMainFrameRecovered(tabId: String)
}

/**
 * Maintains an LRU-bounded pool of native [WebView] instances capped at [MAX_ACTIVE_WEBVIEWS] (2)
 * for mobile RAM & battery optimization.
 *
 * When a 3rd account slot is activated:
 * 1. The least-recently-used WebView's current URL and partitioned cookies are saved via
 *    [SessionIsolationManager].
 * 2. Its native Chromium view is detached and destroyed to reclaim RAM/battery immediately.
 * 3. Switching back transparently recreates and reloads that slot at its saved URL with its
 *    isolated cookie jar restored.
 */
class WebViewPool(
    private val appContext: Context,
    private val scraperConfigRepository: ScraperConfigRepository,
    private val transcriptExporter: TranscriptExporter,
    private val listener: WebViewEventListener,
    private val maxActiveWebViews: Int = MAX_ACTIVE_WEBVIEWS
) {
    private val instances = LinkedHashMap<String, WebView>()
    private val lruOrder = ArrayDeque<String>()
    private val tabPresets = LinkedHashMap<String, AiPreset>()
    private val tabDesktopModes = LinkedHashMap<String, Boolean>()
    private val tabLastKnownUrls = LinkedHashMap<String, String>()
    private val pausedTabIds = mutableSetOf<String>()
    private val destroyedTabIds = mutableSetOf<String>()
    private val pendingWebStorageRestoreTabs = mutableSetOf<String>()
    private val activePopups = Collections.newSetFromMap(WeakHashMap<WebView, Boolean>())
    private val closedPopups = Collections.newSetFromMap(WeakHashMap<WebView, Boolean>())
    private val blockedHostsByTab = ConcurrentHashMap<String, MutableSet<String>>()
    private val busySummarizingTabIds = ConcurrentHashMap.newKeySet<String>()
    val sessionIsolationManager = SessionIsolationManager(appContext)
    private var activeSlotId: String? = null
    private var darkModeEnabled: Boolean = true

    init {
        runCatching {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
                @Suppress("DEPRECATION")
                CookieManager.setAcceptFileSchemeCookies(false)
            }
            CookieManager.getInstance().apply {
                setAcceptCookie(true)
                flush()
            }
        }
    }

    suspend fun getOrCreateAsync(
        tabId: String,
        preset: AiPreset,
        initialUrl: String = preset.homeUrl,
        isDesktopMode: Boolean = false,
        switchCookieIsolation: Boolean = true,
        protectedTabId: String? = null
    ): WebView = withContext(Dispatchers.Main) {
        if (instances.isEmpty()) {
            sessionIsolationManager.tryConfigureProcessDataDirectorySuffix("multiai_pool")
        }
        destroyedTabIds.remove(tabId)
        if (switchCookieIsolation) {
            activateSlotIsolationAsync(tabId, preset)
        }
        tabPresets[tabId] = preset
        tabDesktopModes[tabId] = isDesktopMode
        if (initialUrl.isNotBlank()) {
            tabLastKnownUrls.putIfAbsent(tabId, initialUrl)
        }

        val existing = instances[tabId]
        if (existing != null) {
            configureCookies(existing)
            touchLru(tabId)
            syncTabVisibilityAndLifecycle(protectedTabId ?: tabId)
            return@withContext existing
        }

        evictOldestIfNeeded(incomingTabId = tabId, protectedTabId = protectedTabId)

        val created = createConfiguredWebView(
            tabId = tabId,
            preset = preset,
            initialUrl = initialUrl,
            isDesktopMode = isDesktopMode
        )
        instances[tabId] = created
        touchLru(tabId)
        syncTabVisibilityAndLifecycle(protectedTabId ?: tabId)
        created
    }

    fun getOrCreate(
        tabId: String,
        preset: AiPreset,
        initialUrl: String = preset.homeUrl,
        isDesktopMode: Boolean = false,
        switchCookieIsolation: Boolean = true,
        protectedTabId: String? = null
    ): WebView {
        if (instances.isEmpty()) {
            sessionIsolationManager.tryConfigureProcessDataDirectorySuffix("multiai_pool")
        }
        destroyedTabIds.remove(tabId)
        if (switchCookieIsolation) {
            activateSlotIsolation(tabId, preset)
        }
        tabPresets[tabId] = preset
        tabDesktopModes[tabId] = isDesktopMode
        if (initialUrl.isNotBlank()) {
            tabLastKnownUrls.putIfAbsent(tabId, initialUrl)
        }

        val existing = instances[tabId]
        if (existing != null) {
            configureCookies(existing)
            touchLru(tabId)
            syncTabVisibilityAndLifecycle(protectedTabId ?: tabId)
            return existing
        }

        evictOldestIfNeeded(incomingTabId = tabId, protectedTabId = protectedTabId)

        val created = createConfiguredWebView(
            tabId = tabId,
            preset = preset,
            initialUrl = initialUrl,
            isDesktopMode = isDesktopMode
        )
        instances[tabId] = created
        touchLru(tabId)
        syncTabVisibilityAndLifecycle(protectedTabId ?: tabId)
        return created
    }

    fun setTabBusySummarizing(tabId: String, busy: Boolean) {
        if (busy) {
            busySummarizingTabIds.add(tabId)
            val webView = instances[tabId] ?: return
            val resumeAction = Runnable {
                if (!destroyedTabIds.contains(tabId) && instances[tabId] === webView) {
                    pausedTabIds.remove(tabId)
                    runCatching {
                        webView.resumeTimers()
                        webView.onResume()
                    }
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        runCatching {
                            webView.setRendererPriorityPolicy(
                                WebView.RENDERER_PRIORITY_IMPORTANT,
                                true
                            )
                        }
                    }
                }
            }
            if (Looper.myLooper() == Looper.getMainLooper()) {
                resumeAction.run()
            } else {
                webView.post(resumeAction)
            }
        } else {
            busySummarizingTabIds.remove(tabId)
            syncTabVisibilityAndLifecycle(activeSlotId ?: tabId)
        }
    }

    fun isTabBusySummarizing(tabId: String): Boolean = busySummarizingTabIds.contains(tabId)

    /**
     * Hermit / NativeAlpha lifecycle pattern:
     * Pauses background WebViews retained inside the 2-slot LRU pool via per-instance [WebView.onPause]
     * (without calling process-global pauseTimers), stopping idle CPU/battery drain while keeping
     * the live DOM & scroll position intact with zero page reload on return via [WebView.onResume].
     * Tabs marked busy summarizing remain active (`onResume()`) so background AI streaming never freezes.
     */
    fun syncTabVisibilityAndLifecycle(activeTabId: String) {
        instances.forEach { (tabId, webView) ->
            if (shouldKeepWebViewActive(tabId, activeTabId, busySummarizingTabIds)) {
                val wasPaused = pausedTabIds.remove(tabId)
                if (wasPaused || busySummarizingTabIds.contains(tabId)) {
                    webView.resumeTimers()
                    webView.onResume()
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    webView.setRendererPriorityPolicy(
                        WebView.RENDERER_PRIORITY_IMPORTANT,
                        true
                    )
                }
            } else {
                if (pausedTabIds.add(tabId)) {
                    pauseWebViewWithMedia(webView)
                }
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    webView.setRendererPriorityPolicy(
                        WebView.RENDERER_PRIORITY_WAIVED,
                        true
                    )
                }
            }
        }
    }

    private fun pauseWebViewWithMedia(webView: WebView) {
        runCatching { webView.evaluateJavascript(PAUSE_MEDIA_SCRIPT, null) }
        webView.onPause()
    }

    fun isTabPaused(tabId: String): Boolean = pausedTabIds.contains(tabId)

    fun isTabDestroyed(tabId: String): Boolean = destroyedTabIds.contains(tabId)

    fun evictBackgroundTabsOnLowMemory() {
        val keepId = activeSlotId
        val victims = lruOrder.filter { it != keepId && !busySummarizingTabIds.contains(it) }
        victims.forEach { victimId ->
            val victimView = instances.remove(victimId)
            lruOrder.remove(victimId)
            val victimPreset = tabPresets[victimId]
            val savedUrl = victimView?.url?.takeIf { it.isNotBlank() }
                ?: tabLastKnownUrls[victimId]
                ?: victimPreset?.homeUrl.orEmpty()
            if (savedUrl.isNotBlank()) {
                tabLastKnownUrls[victimId] = savedUrl
            }
            if (victimPreset != null) {
                sessionIsolationManager.snapshotSlotCookies(
                    tabId = victimId,
                    domains = SessionIsolationManager.domainsForPreset(victimPreset.homeUrl)
                )
            }
            if (victimView != null) {
                teardownWebView(victimId, victimView)
            }
            listener.onWebViewEvicted(victimId, savedUrl)
        }
        CookieManager.getInstance().flush()
    }

    private fun touchLru(tabId: String) {
        lruOrder.remove(tabId)
        lruOrder.addLast(tabId)
    }

    private fun evictOldestIfNeeded(incomingTabId: String, protectedTabId: String?) {
        val cap = maxActiveWebViews.coerceAtLeast(1)
        while (instances.size >= cap) {
            val victimId = lruOrder.firstOrNull { id ->
                id != incomingTabId && id != protectedTabId && !busySummarizingTabIds.contains(id)
            } ?: lruOrder.firstOrNull { id ->
                id != incomingTabId && !busySummarizingTabIds.contains(id)
            } ?: lruOrder.firstOrNull { it != incomingTabId } ?: break

            val victimView = instances.remove(victimId)
            lruOrder.remove(victimId)

            val victimPreset = tabPresets[victimId]
            val savedUrl = victimView?.url?.takeIf { it.isNotBlank() }
                ?: tabLastKnownUrls[victimId]
                ?: victimPreset?.homeUrl.orEmpty()
            if (savedUrl.isNotBlank()) {
                tabLastKnownUrls[victimId] = savedUrl
            }

            if (victimPreset != null) {
                sessionIsolationManager.snapshotSlotCookies(
                    tabId = victimId,
                    domains = SessionIsolationManager.domainsForPreset(victimPreset.homeUrl)
                )
                CookieManager.getInstance().flush()
            }

            if (victimView != null) {
                teardownWebView(victimId, victimView)
            }

            listener.onWebViewEvicted(victimId, savedUrl)
        }
    }

    private fun teardownWebView(tabId: String, webView: WebView) {
        destroyedTabIds.add(tabId)
        pausedTabIds.remove(tabId)
        busySummarizingTabIds.remove(tabId)
        pendingWebStorageRestoreTabs.remove(tabId)
        webView.removeJavascriptInterface(QuotaDetectorBridge.BRIDGE_NAME)
        webView.removeJavascriptInterface(BLOB_BRIDGE_NAME)
        webView.removeJavascriptInterface(DRAFT_BRIDGE_NAME)
        teardownStandaloneWebView(webView)
    }

    private fun teardownStandaloneWebView(webView: WebView) {
        webView.stopLoading()
        webView.onPause()
        runCatching {
            webView.clearFormData()
            webView.clearHistory()
        }
        webView.webChromeClient = null
        webView.webViewClient = WebViewClient()
        webView.setDownloadListener(null)
        (webView.parent as? ViewGroup)?.removeView(webView)
        webView.removeAllViews()
        webView.destroy()
    }

    suspend fun activateSlotIsolationAsync(targetTabId: String, targetPreset: AiPreset) {
        val prevId = activeSlotId
        val prevPreset = prevId?.let { tabPresets[it] }
        val prevDomains = prevPreset?.let { SessionIsolationManager.domainsForPreset(it.homeUrl) }
            ?: emptyList()
        val nextDomains = SessionIsolationManager.domainsForPreset(targetPreset.homeUrl)
        val prevProviderOwnerId = sessionIsolationManager.getProviderCookieOwner(nextDomains)
        val swapPlan = SessionIsolationManager.computeCookieSwapPlan(
            previousTabId = prevId,
            previousDomains = prevDomains,
            targetTabId = targetTabId,
            targetDomains = nextDomains,
            lastSlotIdForTargetProvider = prevProviderOwnerId
        )

        val snapshotTargetForStorage = when {
            swapPlan.isSameProviderSwap && prevProviderOwnerId != null && instances[prevProviderOwnerId] != null ->
                prevProviderOwnerId
            swapPlan.isSameProviderSwap && prevId != null && instances[prevId] != null ->
                prevId
            else -> null
        }

        if (snapshotTargetForStorage != null) {
            val rawStorage = evaluateJavascriptAsync(
                snapshotTargetForStorage,
                SessionIsolationManager.buildSnapshotWebStorageScript()
            )
            saveSnapshotWebStoragePayload(snapshotTargetForStorage, rawStorage)
        }
        if (swapPlan.isSameProviderSwap) {
            pendingWebStorageRestoreTabs.add(targetTabId)
        }

        sessionIsolationManager.switchActiveAccountSlotAsync(
            previousTabId = prevId,
            previousDomains = prevDomains,
            targetTabId = targetTabId,
            targetDomains = nextDomains
        )
        activeSlotId = targetTabId
    }

    fun activateSlotIsolation(targetTabId: String, targetPreset: AiPreset) {
        val prevId = activeSlotId
        val prevPreset = prevId?.let { tabPresets[it] }
        val prevDomains = prevPreset?.let { SessionIsolationManager.domainsForPreset(it.homeUrl) }
            ?: emptyList()
        val nextDomains = SessionIsolationManager.domainsForPreset(targetPreset.homeUrl)
        val prevProviderOwnerId = sessionIsolationManager.getProviderCookieOwner(nextDomains)
        val swapPlan = SessionIsolationManager.computeCookieSwapPlan(
            previousTabId = prevId,
            previousDomains = prevDomains,
            targetTabId = targetTabId,
            targetDomains = nextDomains,
            lastSlotIdForTargetProvider = prevProviderOwnerId
        )

        if (swapPlan.isSameProviderSwap) {
            val storageSourceId = if (prevProviderOwnerId != null && instances[prevProviderOwnerId] != null) {
                prevProviderOwnerId
            } else {
                prevId
            }
            val prevWv = storageSourceId?.let { instances[it] }
            if (storageSourceId != null && prevWv != null) {
                prevWv.evaluateJavascript(SessionIsolationManager.buildSnapshotWebStorageScript()) { raw ->
                    saveSnapshotWebStoragePayload(storageSourceId, raw)
                }
            }
            pendingWebStorageRestoreTabs.add(targetTabId)
        }

        sessionIsolationManager.switchActiveAccountSlot(
            previousTabId = prevId,
            previousDomains = prevDomains,
            targetTabId = targetTabId,
            targetDomains = nextDomains
        )
        activeSlotId = targetTabId
    }

    private fun saveSnapshotWebStoragePayload(tabId: String, rawEvalResult: String?) {
        if (rawEvalResult.isNullOrBlank() || rawEvalResult == "null") return
        val unwrapped = try {
            val trimmed = rawEvalResult.trim()
            if (trimmed.startsWith("\"")) {
                org.json.JSONTokener(trimmed).nextValue() as? String
            } else {
                trimmed
            }
        } catch (_: Exception) {
            null
        } ?: return
        val obj = try { JSONObject(unwrapped) } catch (_: Exception) { return }
        val origin = obj.optString("origin")
        if (origin.isBlank()) return
        val entriesObj = obj.optJSONObject("entries")
        val sessionObj = obj.optJSONObject("sessionEntries")
        if (entriesObj == null && sessionObj == null) return
        val payload = JSONObject().apply {
            put("__multiai_ws_v2", true)
            put("entries", entriesObj ?: JSONObject())
            put("sessionEntries", sessionObj ?: JSONObject())
        }
        sessionIsolationManager.saveSlotWebStorage(tabId, origin, payload.toString())
    }

    private fun applyPendingWebStorageRestore(tabId: String, webView: WebView, currentUrl: String) {
        if (!pendingWebStorageRestoreTabs.remove(tabId)) return
        val origin = extractOrigin(currentUrl) ?: return
        val host = extractHostFromUrl(currentUrl)
        if (host != null && SessionIsolationManager.isSharedOAuthDomain(host)) return
        val entriesJson = sessionIsolationManager.loadSlotWebStorage(tabId, origin)
        val restoreScript = if (entriesJson != null) {
            SessionIsolationManager.buildRestoreWebStorageScript(entriesJson)
        } else {
            SessionIsolationManager.buildClearWebStorageScript()
        }
        webView.evaluateJavascript(restoreScript, null)
    }

    fun setDesktopMode(tabId: String, desktopMode: Boolean) {
        tabDesktopModes[tabId] = desktopMode
        val webView = instances[tabId] ?: return
        val rawUa = WebSettings.getDefaultUserAgent(appContext)
        val resolvedUa = UserAgentSanitizer.resolveUserAgent(rawUa, desktopMode)
        webView.settings.apply {
            userAgentString = resolvedUa
            useWideViewPort = true
            loadWithOverviewMode = true
        }
        configureCookies(webView)
        webView.reload()
    }

    fun setDarkModeForWebsites(enabled: Boolean) {
        darkModeEnabled = enabled
        AppCompatDelegate.setDefaultNightMode(
            if (enabled) AppCompatDelegate.MODE_NIGHT_YES else AppCompatDelegate.MODE_NIGHT_FOLLOW_SYSTEM
        )
        syncDarkModeSettings()
    }

    fun syncDarkModeSettings() {
        val enabled = darkModeEnabled
        val themeScript = buildDarkModeInjectionScript(enabled)
        instances.values.forEach { webView ->
            webView.post {
                applyDarkModeSettings(webView, enabled)
                webView.evaluateJavascript(themeScript, null)
            }
        }
    }

    private fun applyDarkModeSettings(webView: WebView, enabled: Boolean) {
        webView.setBackgroundColor(if (enabled) DARK_SURFACE_COLOR else Color.WHITE)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            webView.isForceDarkAllowed = enabled
        }
        if (WebViewFeature.isFeatureSupported(WebViewFeature.ALGORITHMIC_DARKENING)) {
            WebSettingsCompat.setAlgorithmicDarkeningAllowed(webView.settings, enabled)
        }
        @Suppress("DEPRECATION")
        if (WebViewFeature.isFeatureSupported(WebViewFeature.FORCE_DARK)) {
            WebSettingsCompat.setForceDark(
                webView.settings,
                if (enabled) WebSettingsCompat.FORCE_DARK_ON else WebSettingsCompat.FORCE_DARK_OFF
            )
        }
        @Suppress("DEPRECATION")
        if (WebViewFeature.isFeatureSupported(WebViewFeature.FORCE_DARK_STRATEGY)) {
            WebSettingsCompat.setForceDarkStrategy(
                webView.settings,
                if (enabled) {
                    WebSettingsCompat.DARK_STRATEGY_PREFER_WEB_THEME_OVER_USER_AGENT_DARKENING
                } else {
                    WebSettingsCompat.DARK_STRATEGY_WEB_THEME_DARKENING_ONLY
                }
            )
        }
    }

    fun getIfInitialized(tabId: String): WebView? = instances[tabId]

    fun getActivePoolTabIds(): List<String> = lruOrder.toList()

    fun getAllInitialized(): List<Pair<String, WebView>> = instances.entries.map { it.key to it.value }

    fun goBack(tabId: String) {
        instances[tabId]?.let { webView ->
            if (webView.canGoBack()) {
                webView.goBack()
            }
        }
    }

    fun goForward(tabId: String) {
        instances[tabId]?.let { webView ->
            if (webView.canGoForward()) {
                webView.goForward()
            }
        }
    }

    fun reload(tabId: String) {
        val wv = instances[tabId] ?: return
        configureCookies(wv)
        wv.reload()
    }

    fun stopLoading(tabId: String) {
        instances[tabId]?.stopLoading()
    }

    fun loadHome(tabId: String, preset: AiPreset) {
        val isDesktop = tabDesktopModes[tabId] ?: false
        tabLastKnownUrls[tabId] = preset.homeUrl
        val wv = getOrCreate(tabId, preset, preset.homeUrl, isDesktop)
        configureCookies(wv)
        wv.loadUrl(preset.homeUrl, DEFAULT_WEBVIEW_HEADERS)
    }

    fun loadUrl(tabId: String, url: String) {
        tabLastKnownUrls[tabId] = url
        val wv = instances[tabId] ?: return
        configureCookies(wv)
        wv.loadUrl(url, DEFAULT_WEBVIEW_HEADERS)
    }

    fun getBlockedTrackerHosts(tabId: String): Set<String> =
        blockedHostsByTab[tabId]?.toSet() ?: emptySet()

    fun destroyTab(tabId: String) {
        if (activeSlotId == tabId) {
            activeSlotId = null
        }
        busySummarizingTabIds.remove(tabId)
        sessionIsolationManager.clearSlotJar(tabId)
        blockedHostsByTab.remove(tabId)
        tabPresets.remove(tabId)
        tabDesktopModes.remove(tabId)
        tabLastKnownUrls.remove(tabId)
        lruOrder.remove(tabId)
        val webView = instances.remove(tabId) ?: return
        teardownWebView(tabId, webView)
    }

    fun evaluateJavascript(
        tabId: String,
        script: String,
        onResult: (String?) -> Unit
    ) {
        val webView = instances[tabId]
        if (webView == null || destroyedTabIds.contains(tabId)) {
            onResult(null)
            return
        }
        webView.evaluateJavascript(script, onResult)
    }

    suspend fun evaluateJavascriptAsync(tabId: String, script: String): String? =
        kotlinx.coroutines.suspendCancellableCoroutine { continuation ->
            val webView = instances[tabId]
            if (webView == null || destroyedTabIds.contains(tabId)) {
                if (continuation.isActive) {
                    continuation.resumeWith(Result.success(null))
                }
                return@suspendCancellableCoroutine
            }
            webView.post {
                if (!continuation.isActive) return@post
                if (destroyedTabIds.contains(tabId) || instances[tabId] !== webView) {
                    continuation.resumeWith(Result.success(null))
                    return@post
                }
                val isBusySummarizing = busySummarizingTabIds.contains(tabId)
                if (isBusySummarizing || (tabId == activeSlotId && pausedTabIds.remove(tabId))) {
                    pausedTabIds.remove(tabId)
                    runCatching {
                        webView.resumeTimers()
                        webView.onResume()
                    }
                    if (isBusySummarizing && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        runCatching {
                            webView.setRendererPriorityPolicy(
                                WebView.RENDERER_PRIORITY_IMPORTANT,
                                true
                            )
                        }
                    }
                }
                runCatching {
                    webView.evaluateJavascript(script) { result ->
                        if (continuation.isActive) {
                            continuation.resumeWith(Result.success(result))
                        }
                    }
                }.onFailure {
                    if (continuation.isActive) {
                        continuation.resumeWith(Result.success(null))
                    }
                }
            }
        }

    fun scrollActiveElementIntoView(tabId: String) {
        val webView = instances[tabId] ?: return
        webView.post {
            webView.evaluateJavascript(SCROLL_ACTIVE_ELEMENT_SCRIPT, null)
        }
    }

    fun onHostResume() {
        val activeId = activeSlotId
        instances.forEach { (tabId, webView) ->
            webView.resumeTimers()
            applyDarkModeSettings(webView, darkModeEnabled)
            if (activeId == null || shouldKeepWebViewActive(tabId, activeId, busySummarizingTabIds)) {
                pausedTabIds.remove(tabId)
                webView.onResume()
            } else {
                pausedTabIds.add(tabId)
                pauseWebViewWithMedia(webView)
            }
        }
    }

    fun onHostPause() {
        activeSlotId?.let { slotId ->
            val domains = tabPresets[slotId]?.let { SessionIsolationManager.domainsForPreset(it.homeUrl) }
                ?: emptyList()
            if (domains.isNotEmpty()) {
                sessionIsolationManager.snapshotSlotCookies(slotId, domains)
            }
        }
        runCatching { CookieManager.getInstance().flush() }
        instances.forEach { (tabId, webView) ->
            if (!busySummarizingTabIds.contains(tabId)) {
                pausedTabIds.add(tabId)
                pauseWebViewWithMedia(webView)
            }
        }
    }

    fun destroyAll() {
        busySummarizingTabIds.clear()
        onHostPause()
        activePopups.toList().forEach { popup ->
            closedPopups.add(popup)
            teardownStandaloneWebView(popup)
        }
        activePopups.clear()
        closedPopups.clear()
        instances.entries.toList().forEach { (tabId, webView) ->
            teardownWebView(tabId, webView)
        }
        instances.clear()
        lruOrder.clear()
        pausedTabIds.clear()
        tabPresets.clear()
        tabDesktopModes.clear()
        tabLastKnownUrls.clear()
        blockedHostsByTab.clear()
        activeSlotId = null
    }

    @SuppressLint("SetJavaScriptEnabled", "JavascriptInterface")
    private fun createConfiguredWebView(
        tabId: String,
        preset: AiPreset,
        initialUrl: String,
        isDesktopMode: Boolean
    ): WebView {
        val webView = WebView(appContext).apply {
            layoutParams = ViewGroup.LayoutParams(
                ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.MATCH_PARENT
            )
        }

        configureWebSettings(webView, appContext, isDesktopMode)
        configureCookies(webView)

        val slotQuotaBridge = QuotaDetectorBridge(
            onDetected = { _, reason ->
                listener.onQuotaLimitDetected(tabId, reason)
            },
            onLongChatThreshold = { _, charCount ->
                listener.onLongChatThresholdExceeded(tabId, charCount)
            },
            onChatLengthUpdated = { _, charCount ->
                listener.onChatLengthUpdated(tabId, charCount)
            }
        )
        webView.addJavascriptInterface(slotQuotaBridge, QuotaDetectorBridge.BRIDGE_NAME)
        webView.addJavascriptInterface(BlobDownloadBridge(), BLOB_BRIDGE_NAME)
        webView.addJavascriptInterface(DraftBackupBridge(tabId), DRAFT_BRIDGE_NAME)
        attachDownloadListener(webView)
        attachClients(webView, tabId, preset)

        webView.loadUrl(initialUrl, DEFAULT_WEBVIEW_HEADERS)
        return webView
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebSettings(
        webView: WebView,
        context: Context,
        isDesktopMode: Boolean
    ) {
        val rawUa = WebSettings.getDefaultUserAgent(context)
        val resolvedUa = UserAgentSanitizer.resolveUserAgent(rawUa, isDesktopMode)

        webView.setLayerType(View.LAYER_TYPE_HARDWARE, null)
        webView.isVerticalScrollBarEnabled = true
        webView.isHorizontalScrollBarEnabled = false
        webView.overScrollMode = View.OVER_SCROLL_IF_CONTENT_SCROLLS
        webView.isNestedScrollingEnabled = true

        @Suppress("DEPRECATION")
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            javaScriptCanOpenWindowsAutomatically = true
            setSupportMultipleWindows(true)
            setSupportZoom(true)
            builtInZoomControls = true
            displayZoomControls = false
            loadWithOverviewMode = true
            useWideViewPort = true
            allowFileAccess = false
            allowContentAccess = true
            allowFileAccessFromFileURLs = false
            allowUniversalAccessFromFileURLs = false
            saveFormData = false
            setGeolocationEnabled(false)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                offscreenPreRaster = true
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                safeBrowsingEnabled = true
            }
            mediaPlaybackRequiresUserGesture = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            cacheMode = WebSettings.LOAD_DEFAULT
            userAgentString = resolvedUa
        }
        applyDarkModeSettings(webView, darkModeEnabled)
    }

    private fun configureCookies(webView: WebView) {
        runCatching {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) {
                @Suppress("DEPRECATION")
                CookieManager.setAcceptFileSchemeCookies(false)
            }
            CookieManager.getInstance().apply {
                setAcceptCookie(true)
                setAcceptThirdPartyCookies(webView, true)
                flush()
            }
        }
    }

    private fun attachDownloadListener(webView: WebView) {
        webView.setDownloadListener { url, userAgent, contentDisposition, mimetype, _ ->
            if (url.isNullOrBlank()) return@setDownloadListener
            val guessedName = resolveDownloadFileName(url, contentDisposition, mimetype)

            when {
                url.startsWith("data:", ignoreCase = true) -> {
                    saveDataUrlToDownloads(url, guessedName, mimetype)
                }
                url.startsWith("blob:", ignoreCase = true) -> {
                    val fetchBlobScript = buildBlobFetchScript(url, guessedName, mimetype)
                    webView.evaluateJavascript(fetchBlobScript, null)
                }
                else -> {
                    enqueueHttpDownload(url, userAgent, mimetype, guessedName)
                }
            }
        }
    }

    private fun enqueueHttpDownload(
        url: String,
        userAgent: String?,
        mimetype: String?,
        fileName: String
    ) {
        try {
            val dm = appContext.getSystemService(Context.DOWNLOAD_SERVICE) as? DownloadManager ?: return
            val request = DownloadManager.Request(Uri.parse(url)).apply {
                if (!mimetype.isNullOrBlank()) setMimeType(mimetype)
                val cookies = runCatching { CookieManager.getInstance().getCookie(url) }.getOrNull()
                if (!cookies.isNullOrBlank()) addRequestHeader("Cookie", cookies)
                if (!userAgent.isNullOrBlank()) addRequestHeader("User-Agent", userAgent)
                setTitle(fileName)
                setDescription("Downloading AI asset to Downloads")
                setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName)
            }
            dm.enqueue(request)
            listener.onFileDownloaded(fileName)
        } catch (_: Exception) {
            listener.onFileDownloaded(fileName)
        }
    }

    private fun saveDataUrlToDownloads(dataUrl: String, fallbackName: String, fallbackMime: String?) {
        val commaIndex = dataUrl.indexOf(',')
        if (commaIndex <= 0) return
        val header = dataUrl.substring(5, commaIndex)
        val body = dataUrl.substring(commaIndex + 1)
        val isBase64 = header.contains(";base64", ignoreCase = true)
        val mime = header.substringBefore(';').ifBlank { fallbackMime ?: "application/octet-stream" }
        val bytes = try {
            if (isBase64) Base64.decode(body, Base64.DEFAULT)
            else Uri.decode(body).toByteArray(Charsets.UTF_8)
        } catch (_: Exception) {
            return
        }
        val exported = transcriptExporter.exportBinaryDownload(fallbackName, mime, bytes)
        listener.onFileDownloaded(exported.fileName)
    }

    private inner class DraftBackupBridge(private val tabId: String) {
        private val mainHandler = Handler(Looper.getMainLooper())

        @JavascriptInterface
        fun onDraftBackupState(hasRestorableDraft: Boolean, draftText: String?) {
            val cleaned = draftText?.takeIf { hasRestorableDraft && it.isNotBlank() }
            mainHandler.post {
                listener.onDraftBackupAvailable(tabId, cleaned)
            }
        }
    }

    private inner class BlobDownloadBridge {
        private val mainHandler = Handler(Looper.getMainLooper())

        @JavascriptInterface
        fun onBlobData(base64Payload: String, fileName: String, mimeType: String) {
            val bytes = try {
                val clean = base64Payload.substringAfter("base64,", base64Payload)
                Base64.decode(clean, Base64.DEFAULT)
            } catch (_: Exception) {
                return
            }
            val exported = transcriptExporter.exportBinaryDownload(fileName, mimeType, bytes)
            mainHandler.post {
                listener.onFileDownloaded(exported.fileName)
            }
        }
    }

    private fun attachClients(webView: WebView, tabId: String, preset: AiPreset) {
        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?
            ): Boolean {
                val uri = request?.url ?: return false
                val rawUrl = uri.toString()
                val scheme = uri.scheme?.lowercase()

                if (request.isForMainFrame) {
                    val unwrappedUrl = unwrapSafeGoogleRedirectUrl(rawUrl)
                    if (unwrappedUrl != null && !unwrappedUrl.equals(rawUrl, ignoreCase = true)) {
                        view?.loadUrl(unwrappedUrl, DEFAULT_WEBVIEW_HEADERS)
                        return true
                    }
                }

                if (scheme == "http") {
                    if (isLoopbackHost(uri.host)) {
                        return false
                    }
                    if (request.isForMainFrame) {
                        val upgraded = upgradeHttpToHttpsIfSafe(rawUrl, view?.url)
                        if (upgraded != null) {
                            view?.loadUrl(upgraded, DEFAULT_WEBVIEW_HEADERS)
                            return true
                        }
                    }
                    // Prevent cleartext HTTP downgrades and recursive HTTPS -> HTTP loops
                    return true
                }

                if (scheme == "https") {
                    if (view != null && request.isForMainFrame) {
                        applyDarkModeSettings(view, darkModeEnabled)
                    }
                    return false
                }
                if (isBlockedDangerousScheme(scheme)) {
                    return true
                }

                if (scheme == "tel") {
                    return try {
                        val dialIntent = Intent(Intent.ACTION_DIAL, uri).apply {
                            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        }
                        appContext.startActivity(dialIntent)
                        true
                    } catch (_: Exception) {
                        true
                    }
                }

                if (scheme == "mailto") {
                    return try {
                        val sendToIntent = Intent(Intent.ACTION_SENDTO, uri).apply {
                            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        }
                        if (appContext.packageManager.resolveActivity(sendToIntent, 0) != null) {
                            appContext.startActivity(sendToIntent)
                        } else {
                            appContext.startActivity(
                                Intent(Intent.ACTION_VIEW, uri).apply {
                                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                                }
                            )
                        }
                        true
                    } catch (_: Exception) {
                        true
                    }
                }

                if (scheme == "market") {
                    return try {
                        val marketIntent = Intent(Intent.ACTION_VIEW, uri).apply {
                            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                        }
                        appContext.startActivity(marketIntent)
                        true
                    } catch (_: Exception) {
                        true
                    }
                }

                if (scheme == "intent") {
                    try {
                        val intent = Intent.parseUri(rawUrl, Intent.URI_INTENT_SCHEME).apply {
                            selector = null
                            addCategory(Intent.CATEGORY_BROWSABLE)
                            flags = (flags and Intent.FLAG_GRANT_READ_URI_PERMISSION.inv()) or
                                Intent.FLAG_ACTIVITY_NEW_TASK
                        }
                        if (appContext.packageManager.resolveActivity(intent, 0) != null) {
                            appContext.startActivity(intent)
                            return true
                        }
                    } catch (_: Exception) {
                        // Fall through to safe HTTPS fallback
                    }
                    val fallbackUrl = extractSafeIntentFallbackUrl(rawUrl)
                    if (request.isForMainFrame && fallbackUrl != null) {
                        view?.loadUrl(fallbackUrl, DEFAULT_WEBVIEW_HEADERS)
                    }
                    return true
                }

                return try {
                    val intent = Intent(Intent.ACTION_VIEW, uri).apply {
                        addCategory(Intent.CATEGORY_BROWSABLE)
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                    appContext.startActivity(intent)
                    true
                } catch (_: Exception) {
                    true
                }
            }

            override fun shouldInterceptRequest(
                view: WebView?,
                request: WebResourceRequest?
            ): WebResourceResponse? {
                val req = request ?: return null
                if (!req.isForMainFrame) {
                    val subUrl = req.url?.toString()
                    val subHost = req.url?.host?.lowercase()?.removePrefix("www.")
                    if (isBlockedCleartextSubresource(subUrl) ||
                        isBlockedThirdPartyTrackerHost(subHost)
                    ) {
                        if (!subHost.isNullOrBlank()) {
                            blockedHostsByTab
                                .computeIfAbsent(tabId) { ConcurrentHashMap.newKeySet() }
                                .add(subHost)
                        }
                        return emptyBlockedWebResourceResponse()
                    }
                }
                return super.shouldInterceptRequest(view, request)
            }

            override fun onReceivedSslError(
                view: WebView?,
                handler: SslErrorHandler?,
                error: SslError?
            ) {
                handler?.cancel()
                if (destroyedTabIds.contains(tabId)) return
                val failingUrl = error?.url
                    ?: view?.url
                    ?: tabLastKnownUrls[tabId]
                    ?: preset.homeUrl
                listener.onMainFrameError(
                    tabId = tabId,
                    failingUrl = failingUrl,
                    errorCode = error?.primaryError ?: -1,
                    description = "Untrusted SSL certificate blocked for your security"
                )
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                if (destroyedTabIds.contains(tabId)) return
                val wv = view ?: return
                val resolvedUrl = url ?: wv.url.orEmpty()
                if (resolvedUrl.isNotBlank()) {
                    tabLastKnownUrls[tabId] = resolvedUrl
                }
                applyPendingWebStorageRestore(tabId, wv, resolvedUrl)
                wv.evaluateJavascript(TranscriptExtractor.INTERSECTION_HOOK_SCRIPT, null)
                wv.evaluateJavascript(buildDarkModeInjectionScript(darkModeEnabled), null)
                listener.onMainFrameRecovered(tabId)
                listener.onTabUpdated(
                    tabId = tabId,
                    url = resolvedUrl,
                    title = wv.title,
                    isLoading = true,
                    progress = wv.progress.coerceAtLeast(10),
                    canGoBack = wv.canGoBack(),
                    canGoForward = wv.canGoForward()
                )
            }

            override fun onReceivedError(
                view: WebView?,
                request: WebResourceRequest?,
                error: WebResourceError?
            ) {
                if (destroyedTabIds.contains(tabId)) return
                if (request?.isForMainFrame == true) {
                    val desc = error?.description?.toString().orEmpty()
                    if (desc.contains("ERR_ABORTED", ignoreCase = true)) return
                    val failingUrl = request.url?.toString()
                        ?: view?.url
                        ?: tabLastKnownUrls[tabId]
                        ?: preset.homeUrl
                    listener.onMainFrameError(
                        tabId = tabId,
                        failingUrl = failingUrl,
                        errorCode = error?.errorCode ?: -1,
                        description = desc.ifBlank { "Unable to reach AI provider" }
                    )
                }
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                if (destroyedTabIds.contains(tabId)) return
                val wv = view ?: return
                val resolvedUrl = url ?: wv.url.orEmpty()
                if (resolvedUrl.isNotBlank()) {
                    tabLastKnownUrls[tabId] = resolvedUrl
                }
                applyPendingWebStorageRestore(tabId, wv, resolvedUrl)
                sessionIsolationManager.snapshotSlotCookies(
                    tabId = tabId,
                    domains = SessionIsolationManager.domainsForPreset(preset.homeUrl)
                )
                val finishedHost = extractHostFromUrl(resolvedUrl)
                if (finishedHost != null && !SessionIsolationManager.isSharedOAuthDomain(finishedHost)) {
                    wv.evaluateJavascript(SessionIsolationManager.buildSnapshotWebStorageScript()) { raw ->
                        if (!destroyedTabIds.contains(tabId)) {
                            saveSnapshotWebStoragePayload(tabId, raw)
                        }
                    }
                }
                CookieManager.getInstance().flush()
                listener.onTabUpdated(
                    tabId = tabId,
                    url = resolvedUrl,
                    title = wv.title,
                    isLoading = false,
                    progress = 100,
                    canGoBack = wv.canGoBack(),
                    canGoForward = wv.canGoForward()
                )

                val profile = scraperConfigRepository.getProfile(
                    providerId = preset.id,
                    currentUrl = resolvedUrl
                )
                val observerScript = QuotaDetectorBridge.buildObserverScript(profile)
                wv.evaluateJavascript(TranscriptExtractor.INTERSECTION_HOOK_SCRIPT, null)
                wv.evaluateJavascript(buildDarkModeInjectionScript(darkModeEnabled), null)
                wv.evaluateJavascript(observerScript, null)
                wv.evaluateJavascript(KEYBOARD_FOCUS_SCROLL_SCRIPT, null)
                wv.evaluateJavascript(buildDraftGuardianScript(tabId), null)
                if (busySummarizingTabIds.contains(tabId)) {
                    syncTabVisibilityAndLifecycle(activeSlotId ?: tabId)
                }
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView?, newProgress: Int) {
                val wv = view ?: return
                listener.onTabUpdated(
                    tabId = tabId,
                    url = wv.url.orEmpty(),
                    title = wv.title,
                    isLoading = newProgress < 100,
                    progress = newProgress,
                    canGoBack = wv.canGoBack(),
                    canGoForward = wv.canGoForward()
                )
            }

            override fun onReceivedTitle(view: WebView?, title: String?) {
                val wv = view ?: return
                listener.onTabUpdated(
                    tabId = tabId,
                    url = wv.url.orEmpty(),
                    title = title,
                    isLoading = wv.progress < 100,
                    progress = wv.progress,
                    canGoBack = wv.canGoBack(),
                    canGoForward = wv.canGoForward()
                )
            }

            override fun onPermissionRequest(request: PermissionRequest?) {
                val req = request ?: return
                if (req.resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) {
                    listener.onAudioPermissionRequested(req)
                } else {
                    req.deny()
                }
            }

            override fun onShowFileChooser(
                webView: WebView?,
                filePathCallback: ValueCallback<Array<Uri>>?,
                fileChooserParams: FileChooserParams?
            ): Boolean {
                return listener.onShowFileChooser(filePathCallback, fileChooserParams)
            }

            override fun onCreateWindow(
                view: WebView?,
                isDialog: Boolean,
                isUserGesture: Boolean,
                resultMsg: Message?
            ): Boolean {
                val transport = resultMsg?.obj as? WebView.WebViewTransport ?: return false
                val popupWebView = createPopupWebView(tabId, preset)
                transport.webView = popupWebView
                resultMsg.sendToTarget()
                listener.onOpenOAuthPopup(popupWebView)
                return true
            }

            override fun getDefaultVideoPoster(): Bitmap {
                return Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888).apply {
                    eraseColor(Color.TRANSPARENT)
                }
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun createPopupWebView(tabId: String, preset: AiPreset): WebView {
        val popup = WebView(appContext)
        activePopups.add(popup)
        configureWebSettings(popup, appContext, isDesktopMode = tabDesktopModes[tabId] ?: false)
        popup.settings.setSupportMultipleWindows(false)
        instances[tabId]?.settings?.userAgentString?.takeIf { it.isNotBlank() }?.let { parentUa ->
            popup.settings.userAgentString = parentUa
        }
        configureCookies(popup)

        popup.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?
            ): Boolean {
                val uri = request?.url ?: return false
                val rawUrl = uri.toString()
                val scheme = uri.scheme?.lowercase()
                if (scheme == "http") {
                    if (isLoopbackHost(uri.host)) return false
                    if (request.isForMainFrame) {
                        val upgraded = upgradeHttpToHttpsIfSafe(rawUrl, view?.url)
                        if (upgraded != null) {
                            view?.loadUrl(upgraded, DEFAULT_WEBVIEW_HEADERS)
                        }
                    }
                    return true
                }
                if (scheme == "https") return false
                if (isBlockedDangerousScheme(scheme)) return true
                if (scheme == "intent") {
                    val fallbackUrl = extractSafeIntentFallbackUrl(rawUrl)
                    if (request.isForMainFrame && fallbackUrl != null) {
                        view?.loadUrl(fallbackUrl, DEFAULT_WEBVIEW_HEADERS)
                    }
                    return true
                }
                return true
            }

            override fun shouldInterceptRequest(
                view: WebView?,
                request: WebResourceRequest?
            ): WebResourceResponse? {
                val req = request ?: return null
                if (!req.isForMainFrame) {
                    val subUrl = req.url?.toString()
                    val subHost = req.url?.host?.lowercase()?.removePrefix("www.")
                    if (isBlockedCleartextSubresource(subUrl) ||
                        isBlockedThirdPartyTrackerHost(subHost)
                    ) {
                        return emptyBlockedWebResourceResponse()
                    }
                }
                return super.shouldInterceptRequest(view, request)
            }

            override fun onReceivedSslError(
                view: WebView?,
                handler: SslErrorHandler?,
                error: SslError?
            ) {
                handler?.cancel()
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                val wv = view ?: return
                if (closedPopups.contains(wv)) return
                wv.evaluateJavascript(buildDarkModeInjectionScript(darkModeEnabled), null)
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                val wv = view ?: return
                if (closedPopups.contains(wv)) return
                wv.evaluateJavascript(buildDarkModeInjectionScript(darkModeEnabled), null)
                sessionIsolationManager.snapshotSlotCookies(
                    tabId = tabId,
                    domains = SessionIsolationManager.domainsForPreset(preset.homeUrl)
                )
                CookieManager.getInstance().flush()

                if (isOAuthReturnToProviderDomain(url, preset.homeUrl)) {
                    wv.postDelayed({
                        if (!closedPopups.contains(wv) &&
                            isOAuthReturnToProviderDomain(wv.url ?: url, preset.homeUrl)
                        ) {
                            closeOAuthPopupSafely(wv)
                        }
                    }, 220L)
                }
            }
        }

        popup.webChromeClient = object : WebChromeClient() {
            override fun onCloseWindow(window: WebView?) {
                if (window != null) {
                    closeOAuthPopupSafely(window)
                }
            }

            override fun getDefaultVideoPoster(): Bitmap {
                return Bitmap.createBitmap(1, 1, Bitmap.Config.ARGB_8888).apply {
                    eraseColor(Color.TRANSPARENT)
                }
            }
        }

        return popup
    }

    private fun closeOAuthPopupSafely(popup: WebView) {
        if (!closedPopups.add(popup)) return
        activePopups.remove(popup)
        CookieManager.getInstance().flush()
        listener.onCloseOAuthPopup(popup)
    }

    fun teardownPopupWebView(popup: WebView) {
        closedPopups.add(popup)
        activePopups.remove(popup)
        CookieManager.getInstance().flush()
        teardownStandaloneWebView(popup)
    }

    companion object {
        const val MAX_ACTIVE_WEBVIEWS = 2
        private const val BLOB_BRIDGE_NAME = "AndroidBlobBridge"
        private const val DRAFT_BRIDGE_NAME = "MultiAiDraftBridge"
        private val DARK_SURFACE_COLOR = Color.parseColor("#121212")

        val DEFAULT_WEBVIEW_HEADERS: Map<String, String> = mapOf("X-Requested-With" to "")

        private const val PAUSE_MEDIA_SCRIPT =
            "(function(){try{document.querySelectorAll('audio,video').forEach(function(m){try{m.pause();}catch(_){}});}catch(_){}})();"

        fun resolveDownloadFileName(
            url: String,
            contentDisposition: String?,
            mimeType: String?
        ): String {
            if (!contentDisposition.isNullOrBlank()) {
                val extMatch = Regex(
                    """filename\*\s*=\s*(?:UTF-8|utf-8)?''([^;\r\n]+)""",
                    RegexOption.IGNORE_CASE
                ).find(contentDisposition)
                val rawExt = extMatch?.groupValues?.getOrNull(1)?.trim()?.trim('"', '\'')
                if (!rawExt.isNullOrBlank()) {
                    val decoded = try {
                        java.net.URLDecoder.decode(rawExt, "UTF-8")
                    } catch (_: Exception) {
                        rawExt
                    }
                    val sanitized = sanitizeDownloadFilename(decoded)
                    if (sanitized.isNotBlank()) return sanitized
                }

                val plainMatch = Regex(
                    """(?:^|[;\s])filename\s*=\s*(?:"([^"\r\n]+)"|([^;\r\n]+))""",
                    RegexOption.IGNORE_CASE
                ).find(contentDisposition)
                val rawPlain = (plainMatch?.groupValues?.getOrNull(1)?.takeIf { it.isNotBlank() }
                    ?: plainMatch?.groupValues?.getOrNull(2))?.trim()
                if (!rawPlain.isNullOrBlank()) {
                    val decoded = try {
                        java.net.URLDecoder.decode(rawPlain, "UTF-8")
                    } catch (_: Exception) {
                        rawPlain
                    }
                    val sanitized = sanitizeDownloadFilename(decoded)
                    if (sanitized.isNotBlank()) return sanitized
                }
            }
            val guessed = try {
                URLUtil.guessFileName(url, contentDisposition, mimeType)
            } catch (_: Exception) {
                ""
            }
            return sanitizeDownloadFilename(guessed).ifBlank { "download.bin" }
        }

        private fun sanitizeDownloadFilename(raw: String): String {
            val noControl = raw.replace(Regex("[\\u0000\\r\\n]"), "").trim()
            val leaf = noControl.substringAfterLast('/').substringAfterLast('\\').trim()
            return leaf.replace(Regex("^\\.+"), "").trim()
        }

        val BLOCKED_TRACKER_DOMAINS: Set<String> = setOf(
            "google-analytics.com",
            "analytics.google.com",
            "googletagmanager.com",
            "doubleclick.net",
            "googlesyndication.com",
            "googleadservices.com",
            "connect.facebook.net",
            "hotjar.com",
            "clarity.ms",
            "fullstory.com",
            "mouseflow.com",
            "scorecardresearch.com",
            "quantserve.com"
        )

        private fun emptyBlockedWebResourceResponse(): WebResourceResponse =
            WebResourceResponse("text/plain", "utf-8", ByteArrayInputStream(ByteArray(0)))

        fun isLoopbackHost(host: String?): Boolean {
            val clean = host?.trim()?.lowercase()?.removePrefix("[")?.removeSuffix("]") ?: return false
            return clean == "localhost" ||
                clean == "127.0.0.1" ||
                clean == "::1" ||
                clean == "10.0.2.2"
        }

        fun isBlockedCleartextSubresource(url: String?): Boolean {
            if (url.isNullOrBlank()) return false
            val parsed = try {
                java.net.URI(url)
            } catch (_: Exception) {
                return false
            }
            if (parsed.scheme?.lowercase() != "http") return false
            return !isLoopbackHost(parsed.host)
        }

        fun isBlockedThirdPartyTrackerHost(hostOrUrl: String?): Boolean {
            if (hostOrUrl.isNullOrBlank()) return false
            val clean = if (hostOrUrl.contains("://")) {
                extractHostFromUrl(hostOrUrl)
            } else {
                hostOrUrl.trim().lowercase().removePrefix("www.")
            } ?: return false
            if (clean.isBlank()) return false
            return BLOCKED_TRACKER_DOMAINS.any { tracker ->
                clean == tracker || clean.endsWith(".$tracker")
            }
        }

        fun upgradeHttpToHttpsIfSafe(rawUrl: String, currentPageUrl: String? = null): String? {
            val parsed = try {
                java.net.URI(rawUrl.trim())
            } catch (_: Exception) {
                return null
            }
            if (parsed.scheme?.lowercase() != "http") return null
            if (parsed.host.isNullOrBlank() || isLoopbackHost(parsed.host)) return null
            val upgraded = "https://" + rawUrl.trim().substring(7)
            if (!currentPageUrl.isNullOrBlank() && currentPageUrl.equals(upgraded, ignoreCase = true)) {
                return null
            }
            return upgraded
        }

        fun unwrapSafeGoogleRedirectUrl(rawUrl: String): String? {
            val parsed = try {
                java.net.URI(rawUrl.trim())
            } catch (_: Exception) {
                return null
            }
            val host = parsed.host?.lowercase()?.removePrefix("www.") ?: return null
            val path = parsed.path?.lowercase().orEmpty()
            if (host != "google.com" || path != "/url") return null
            val rawQuery = parsed.rawQuery ?: return null
            for (pair in rawQuery.split('&')) {
                val eqIdx = pair.indexOf('=')
                if (eqIdx <= 0) continue
                val key = pair.substring(0, eqIdx).lowercase()
                if (key != "q" && key != "url") continue
                val decoded = try {
                    java.net.URLDecoder.decode(pair.substring(eqIdx + 1), "UTF-8").trim()
                } catch (_: Exception) {
                    continue
                }
                val targetUri = try {
                    java.net.URI(decoded)
                } catch (_: Exception) {
                    continue
                }
                if (targetUri.scheme?.lowercase() == "https" && !targetUri.host.isNullOrBlank()) {
                    return decoded
                }
            }
            return null
        }

        fun isAllowedWebScheme(scheme: String?): Boolean {
            val s = scheme?.trim()?.lowercase() ?: return false
            return s == "http" || s == "https"
        }

        fun isBlockedDangerousScheme(scheme: String?): Boolean {
            val s = scheme?.trim()?.lowercase() ?: return true
            return s == "javascript" ||
                s == "file" ||
                s == "content" ||
                s == "data" ||
                s == "vbscript" ||
                s == "about"
        }

        fun extractSafeIntentFallbackUrl(intentUrl: String): String? {
            if (!intentUrl.startsWith("intent://", ignoreCase = true)) return null
            val match = Regex("(?:^|;)S\\.browser_fallback_url=([^;]+)").find(intentUrl) ?: return null
            val decoded = try {
                java.net.URLDecoder.decode(match.groupValues[1], "UTF-8").trim()
            } catch (_: Exception) {
                return null
            }
            val parsed = try {
                java.net.URI(decoded)
            } catch (_: Exception) {
                return null
            }
            return if (isAllowedWebScheme(parsed.scheme)) decoded else null
        }

        fun extractOrigin(url: String?): String? {
            if (url.isNullOrBlank()) return null
            return try {
                val uri = java.net.URI(url)
                val scheme = uri.scheme?.lowercase() ?: return null
                val host = uri.host?.lowercase() ?: return null
                val port = uri.port
                if (port > 0) "$scheme://$host:$port" else "$scheme://$host"
            } catch (_: Exception) {
                null
            }
        }

        fun extractHostFromUrl(url: String?): String? {
            if (url.isNullOrBlank()) return null
            return try {
                java.net.URI(url).host?.lowercase()?.removePrefix("www.")
            } catch (_: Exception) {
                null
            }
        }

        fun isOAuthReturnToProviderDomain(url: String?, providerHomeUrl: String): Boolean {
            if (url.isNullOrBlank()) return false
            val parsed = try {
                java.net.URI(url)
            } catch (_: Exception) {
                return false
            }
            val scheme = parsed.scheme?.lowercase() ?: return false
            if (scheme != "http" && scheme != "https") return false
            val host = parsed.host?.lowercase()?.removePrefix("www.") ?: return false
            if (SessionIsolationManager.isSharedOAuthDomain(host)) return false

            val providerHost = try {
                java.net.URI(providerHomeUrl).host?.lowercase()?.removePrefix("www.")
            } catch (_: Exception) {
                null
            } ?: return false

            val matchesProvider = host == providerHost ||
                host.endsWith(".$providerHost") ||
                (providerHost == "chatgpt.com" && (host == "chat.openai.com" || host.endsWith(".chatgpt.com")))
            if (!matchesProvider) return false

            val path = parsed.path?.lowercase().orEmpty()
            val query = parsed.query?.lowercase().orEmpty()
            val isIntermediateAuthStep = path.contains("/oauth") ||
                path.contains("/authorize") ||
                path.contains("/api/auth/callback") ||
                path.contains("/auth/login") ||
                path.endsWith("/login") ||
                query.contains("code=") && path.contains("/callback")
            return !isIntermediateAuthStep
        }

        fun buildDraftBackupKey(tabId: String): String = "__multiai_draft_backup_$tabId"

        fun buildClearDraftBackupScript(tabId: String): String {
            val qKey = JSONObject.quote(buildDraftBackupKey(tabId))
            return """
                (function() {
                  try {
                    if (window.localStorage) window.localStorage.removeItem($qKey);
                    if (window.$DRAFT_BRIDGE_NAME) {
                      window.$DRAFT_BRIDGE_NAME.onDraftBackupState(false, '');
                    }
                  } catch (_) {}
                })();
            """.trimIndent()
        }

        fun buildDraftGuardianScript(tabId: String): String {
            val qKey = JSONObject.quote(buildDraftBackupKey(tabId))
            return """
                (function() {
                  try {
                    var key = $qKey;
                    var EDITOR_SELECTOR = "textarea, [contenteditable='true'], [contenteditable='plaintext-only'], rich-textarea div.ql-editor, div.ProseMirror, [role='textbox']";
                    function resolveEditableTarget(node) {
                      if (!node || node.nodeType !== 1) return null;
                      try {
                        if (node.matches && node.matches(EDITOR_SELECTOR)) return node;
                        if (node.closest) {
                          var matched = node.closest(EDITOR_SELECTOR);
                          if (matched) return matched;
                        }
                      } catch (_) {}
                      if (node.isContentEditable) return node;
                      return null;
                    }
                    function readEditorText(el) {
                      if (!el) return '';
                      var tag = (el.tagName || '').toLowerCase();
                      return String(tag === 'textarea' || tag === 'input' ? (el.value || '') : (el.innerText || el.textContent || ''));
                    }
                    function findEditor() {
                      return document.querySelector(EDITOR_SELECTOR);
                    }
                    function clearBackup() {
                      try {
                        if (window.localStorage) window.localStorage.removeItem(key);
                        if (window.$DRAFT_BRIDGE_NAME) window.$DRAFT_BRIDGE_NAME.onDraftBackupState(false, '');
                      } catch (_) {}
                    }
                    function notifyRestorableIfNeeded() {
                      if (!window.localStorage) return;
                      var saved = window.localStorage.getItem(key) || '';
                      if (!saved.trim()) return;
                      var ed = findEditor();
                      var current = readEditorText(ed).trim();
                      if (!current && window.$DRAFT_BRIDGE_NAME) {
                        window.$DRAFT_BRIDGE_NAME.onDraftBackupState(true, saved);
                      }
                    }

                    if (!window.__multiAiDraftGuardianAttached) {
                      window.__multiAiDraftGuardianAttached = true;
                      var saveTimer = null;
                      document.addEventListener('input', function(e) {
                        if (e && e.isComposing) return;
                        var t = resolveEditableTarget(e && e.target);
                        if (!t) return;
                        if (saveTimer) clearTimeout(saveTimer);
                        saveTimer = setTimeout(function() {
                          try {
                            var val = readEditorText(t);
                            if (window.localStorage) {
                              if (val && val.trim().length > 0) {
                                window.localStorage.setItem(key, val);
                              } else {
                                window.localStorage.removeItem(key);
                              }
                            }
                            if (window.$DRAFT_BRIDGE_NAME) {
                              window.$DRAFT_BRIDGE_NAME.onDraftBackupState(false, '');
                            }
                          } catch (_) {}
                        }, 250);
                      }, true);

                      document.addEventListener('submit', clearBackup, true);
                      document.addEventListener('keydown', function(e) {
                        if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
                          var t = resolveEditableTarget(e && e.target);
                          if (t) {
                            setTimeout(clearBackup, 150);
                          }
                        }
                      }, true);
                      document.addEventListener('click', function(e) {
                        var btn = e.target && e.target.closest ? e.target.closest('button') : null;
                        if (!btn) return;
                        var label = ((btn.getAttribute('aria-label') || '') + ' ' + (btn.getAttribute('data-testid') || '') + ' ' + (btn.innerText || '')).toLowerCase();
                        if (/send|submit/.test(label)) {
                          setTimeout(clearBackup, 150);
                        }
                      }, true);
                    }

                    setTimeout(notifyRestorableIfNeeded, 350);
                  } catch (_) {}
                })();
            """.trimIndent()
        }

        fun buildDarkModeInjectionScript(enabled: Boolean): String {
            return if (enabled) {
                """
                    (function() {
                      try {
                        var root = document.documentElement;
                        if (root) {
                          root.classList.add('dark');
                          root.classList.remove('light');
                          root.setAttribute('data-theme', 'dark');
                          root.setAttribute('data-mode', 'dark');
                          root.style.colorScheme = 'dark';
                        }
                        if (document.head) {
                          var meta = document.querySelector('meta[name="color-scheme"]');
                          if (!meta) {
                            meta = document.createElement('meta');
                            meta.name = 'color-scheme';
                            document.head.appendChild(meta);
                          }
                          meta.content = 'dark';
                          if (!document.getElementById('__multiai_dark_style')) {
                            var style = document.createElement('style');
                            style.id = '__multiai_dark_style';
                            style.textContent = 'html, :root { color-scheme: dark !important; }';
                            document.head.appendChild(style);
                          }
                        }
                        if (window.localStorage) {
                          var keys = ['theme', 'color-theme', 'appearance', '__app_theme'];
                          for (var i = 0; i < keys.length; i++) {
                            if (!window.localStorage.getItem(keys[i])) {
                              window.localStorage.setItem(keys[i], 'dark');
                            }
                          }
                          if (!window.localStorage.getItem('darkMode')) {
                            window.localStorage.setItem('darkMode', 'true');
                          }
                        }
                      } catch (_) {}
                    })();
                """.trimIndent()
            } else {
                """
                    (function() {
                      try {
                        var root = document.documentElement;
                        if (root) {
                          root.classList.remove('dark');
                          root.style.colorScheme = '';
                          if (root.getAttribute('data-theme') === 'dark') {
                            root.removeAttribute('data-theme');
                          }
                          if (root.getAttribute('data-mode') === 'dark') {
                            root.removeAttribute('data-mode');
                          }
                        }
                        var injectedStyle = document.getElementById('__multiai_dark_style');
                        if (injectedStyle && injectedStyle.remove) {
                          injectedStyle.remove();
                        }
                      } catch (_) {}
                    })();
                """.trimIndent()
            }
        }

        fun buildBlobFetchScript(blobUrl: String, fileName: String, mimeType: String?): String {
            val qUrl = JSONObject.quote(blobUrl)
            val qName = JSONObject.quote(fileName)
            val qMime = JSONObject.quote(mimeType ?: "application/octet-stream")
            return """
                (function() {
                  fetch($qUrl).then(function(r) { return r.blob(); }).then(function(blob) {
                    var reader = new FileReader();
                    reader.onloadend = function() {
                      if (window.$BLOB_BRIDGE_NAME && reader.result) {
                        window.$BLOB_BRIDGE_NAME.onBlobData(String(reader.result), $qName, blob.type || $qMime);
                      }
                    };
                    reader.readAsDataURL(blob);
                  }).catch(function() {});
                })();
            """.trimIndent()
        }

        val SCROLL_ACTIVE_ELEMENT_SCRIPT = """
            (function() {
              try {
                var el = document.activeElement;
                if (el && el !== document.body && el !== document.documentElement) {
                  el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
                }
              } catch (_) {}
            })();
        """.trimIndent()

        val KEYBOARD_FOCUS_SCROLL_SCRIPT = """
            (function() {
              if (window.__multiAiImeScrollAttached) return;
              window.__multiAiImeScrollAttached = true;

              function isEditableInput(el) {
                if (!el || el.nodeType !== 1) return false;
                var tag = (el.tagName || '').toLowerCase();
                if (tag === 'textarea' || tag === 'input') return true;
                var ce = typeof el.getAttribute === 'function' ? el.getAttribute('contenteditable') : '';
                if (el.isContentEditable || ce === 'true' || ce === 'plaintext-only') return true;
                if (typeof el.getAttribute === 'function' && el.getAttribute('role') === 'textbox') return true;
                if (typeof el.closest === 'function') {
                  try {
                    if (el.closest("[contenteditable='true'], [contenteditable='plaintext-only'], [role='textbox']")) return true;
                  } catch (_) {}
                }
                return false;
              }

              function scheduleScroll(el) {
                var target = el || document.activeElement;
                if (!isEditableInput(target)) return;
                window.setTimeout(function() {
                  try {
                    if (document.activeElement && isEditableInput(document.activeElement)) {
                      document.activeElement.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
                    }
                  } catch (_) {}
                }, 220);
              }

              document.addEventListener('focusin', function(e) {
                scheduleScroll(e.target);
              }, true);

              if (window.visualViewport) {
                window.visualViewport.addEventListener('resize', function() {
                  scheduleScroll(document.activeElement);
                });
              }
            })();
        """.trimIndent()

        fun shouldKeepWebViewActive(
            tabId: String,
            activeTabId: String?,
            busySummarizingTabIds: Set<String>
        ): Boolean = tabId == activeTabId || busySummarizingTabIds.contains(tabId)
    }
}
