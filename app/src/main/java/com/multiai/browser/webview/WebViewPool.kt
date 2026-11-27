package com.multiai.browser.webview

import android.annotation.SuppressLint
import android.app.DownloadManager
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Color
import android.net.Uri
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
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.appcompat.app.AppCompatDelegate
import androidx.webkit.WebSettingsCompat
import androidx.webkit.WebViewFeature
import com.multiai.browser.data.export.TranscriptExporter
import com.multiai.browser.model.AiPreset
import com.multiai.browser.scraper.ScraperConfigRepository
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject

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
    val sessionIsolationManager = SessionIsolationManager(appContext)
    private var activeSlotId: String? = null
    private var darkModeEnabled: Boolean = true

    init {
        CookieManager.getInstance().apply {
            setAcceptCookie(true)
            flush()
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
        return created
    }

    private fun touchLru(tabId: String) {
        lruOrder.remove(tabId)
        lruOrder.addLast(tabId)
    }

    private fun evictOldestIfNeeded(incomingTabId: String, protectedTabId: String?) {
        val cap = maxActiveWebViews.coerceAtLeast(1)
        while (instances.size >= cap) {
            val victimId = lruOrder.firstOrNull { id ->
                id != incomingTabId && id != protectedTabId
            } ?: lruOrder.firstOrNull { it != incomingTabId } ?: break

            val victimView = instances.remove(victimId)
            lruOrder.remove(victimId)

            val victimPreset = tabPresets[victimId]
            val savedUrl = victimView?.url?.takeIf { it.isNotBlank() }
                ?: tabLastKnownUrls[victimId]
                ?: victimPreset?.homeUrl.orEmpty()

            if (victimPreset != null) {
                sessionIsolationManager.snapshotSlotCookies(
                    tabId = victimId,
                    domains = SessionIsolationManager.domainsForPreset(victimPreset.homeUrl)
                )
                CookieManager.getInstance().flush()
            }

            if (victimView != null) {
                victimView.removeJavascriptInterface(QuotaDetectorBridge.BRIDGE_NAME)
                victimView.removeJavascriptInterface(BLOB_BRIDGE_NAME)
                victimView.removeJavascriptInterface(DRAFT_BRIDGE_NAME)
                (victimView.parent as? ViewGroup)?.removeView(victimView)
                victimView.stopLoading()
                victimView.destroy()
            }

            listener.onWebViewEvicted(victimId, savedUrl)
        }
    }

    suspend fun activateSlotIsolationAsync(targetTabId: String, targetPreset: AiPreset) {
        val prevId = activeSlotId
        val prevPreset = prevId?.let { tabPresets[it] }
        val prevDomains = prevPreset?.let { SessionIsolationManager.domainsForPreset(it.homeUrl) }
            ?: emptyList()
        val nextDomains = SessionIsolationManager.domainsForPreset(targetPreset.homeUrl)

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

        sessionIsolationManager.switchActiveAccountSlot(
            previousTabId = prevId,
            previousDomains = prevDomains,
            targetTabId = targetTabId,
            targetDomains = nextDomains
        )
        activeSlotId = targetTabId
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
        webView.reload()
    }

    fun setDarkModeForWebsites(enabled: Boolean) {
        darkModeEnabled = enabled
        AppCompatDelegate.setDefaultNightMode(
            if (enabled) AppCompatDelegate.MODE_NIGHT_YES else AppCompatDelegate.MODE_NIGHT_FOLLOW_SYSTEM
        )
        val themeScript = buildDarkModeInjectionScript(enabled)
        instances.values.forEach { webView ->
            webView.post {
                applyDarkModeSettings(webView, enabled)
                webView.evaluateJavascript(themeScript, null)
            }
        }
    }

    private fun applyDarkModeSettings(webView: WebView, enabled: Boolean) {
        AppCompatDelegate.setDefaultNightMode(
            if (enabled) AppCompatDelegate.MODE_NIGHT_YES else AppCompatDelegate.MODE_NIGHT_FOLLOW_SYSTEM
        )
        webView.setBackgroundColor(if (enabled) DARK_SURFACE_COLOR else Color.WHITE)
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
        instances[tabId]?.reload()
    }

    fun stopLoading(tabId: String) {
        instances[tabId]?.stopLoading()
    }

    fun loadHome(tabId: String, preset: AiPreset) {
        val isDesktop = tabDesktopModes[tabId] ?: false
        tabLastKnownUrls[tabId] = preset.homeUrl
        val wv = getOrCreate(tabId, preset, preset.homeUrl, isDesktop)
        configureCookies(wv)
        wv.loadUrl(preset.homeUrl)
    }

    fun loadUrl(tabId: String, url: String) {
        tabLastKnownUrls[tabId] = url
        val wv = instances[tabId] ?: return
        configureCookies(wv)
        wv.loadUrl(url)
    }

    fun destroyTab(tabId: String) {
        sessionIsolationManager.clearSlotJar(tabId)
        tabPresets.remove(tabId)
        tabDesktopModes.remove(tabId)
        tabLastKnownUrls.remove(tabId)
        lruOrder.remove(tabId)
        val webView = instances.remove(tabId) ?: return
        webView.removeJavascriptInterface(QuotaDetectorBridge.BRIDGE_NAME)
        webView.removeJavascriptInterface(BLOB_BRIDGE_NAME)
        webView.removeJavascriptInterface(DRAFT_BRIDGE_NAME)
        (webView.parent as? ViewGroup)?.removeView(webView)
        webView.stopLoading()
        webView.destroy()
    }

    fun evaluateJavascript(
        tabId: String,
        script: String,
        onResult: (String?) -> Unit
    ) {
        val webView = instances[tabId]
        if (webView == null) {
            onResult(null)
            return
        }
        webView.evaluateJavascript(script, onResult)
    }

    suspend fun evaluateJavascriptAsync(tabId: String, script: String): String? =
        kotlinx.coroutines.suspendCancellableCoroutine { continuation ->
            val webView = instances[tabId]
            if (webView == null) {
                if (continuation.isActive) {
                    continuation.resumeWith(Result.success(null))
                }
                return@suspendCancellableCoroutine
            }
            webView.post {
                if (!continuation.isActive) return@post
                webView.evaluateJavascript(script) { result ->
                    if (continuation.isActive) {
                        continuation.resumeWith(Result.success(result))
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
        instances.values.forEach { webView ->
            webView.onResume()
            webView.resumeTimers()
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
        CookieManager.getInstance().flush()
        instances.values.forEach { webView ->
            webView.onPause()
        }
    }

    fun destroyAll() {
        onHostPause()
        instances.values.forEach { webView ->
            webView.removeJavascriptInterface(QuotaDetectorBridge.BRIDGE_NAME)
            webView.removeJavascriptInterface(BLOB_BRIDGE_NAME)
            webView.removeJavascriptInterface(DRAFT_BRIDGE_NAME)
            (webView.parent as? ViewGroup)?.removeView(webView)
            webView.stopLoading()
            webView.destroy()
        }
        instances.clear()
        lruOrder.clear()
        tabPresets.clear()
        tabDesktopModes.clear()
        tabLastKnownUrls.clear()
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

        webView.loadUrl(initialUrl)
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
        webView.overScrollMode = View.OVER_SCROLL_IF_CONTENT_SCROLLS
        webView.isNestedScrollingEnabled = true

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            javaScriptCanOpenWindowsAutomatically = true
            setSupportMultipleWindows(true)
            loadWithOverviewMode = true
            useWideViewPort = true
            allowFileAccess = true
            allowContentAccess = true
            mediaPlaybackRequiresUserGesture = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            cacheMode = WebSettings.LOAD_DEFAULT
            userAgentString = resolvedUa
        }
        applyDarkModeSettings(webView, darkModeEnabled)
    }

    private fun configureCookies(webView: WebView) {
        CookieManager.getInstance().apply {
            setAcceptCookie(true)
            setAcceptThirdPartyCookies(webView, true)
            flush()
        }
    }

    private fun attachDownloadListener(webView: WebView) {
        webView.setDownloadListener { url, userAgent, contentDisposition, mimetype, _ ->
            if (url.isNullOrBlank()) return@setDownloadListener
            val guessedName = URLUtil.guessFileName(url, contentDisposition, mimetype)

            when {
                url.startsWith("data:", ignoreCase = true) -> {
                    saveDataUrlToDownloads(url, guessedName, mimetype)
                }
                url.startsWith("blob:", ignoreCase = true) -> {
                    val fetchBlobScript = buildBlobFetchScript(url, guessedName, mimetype)
                    webView.evaluateJavascript(fetchBlobScript, null)
                }
                else -> {
                    enqueueHttpDownload(url, userAgent, contentDisposition, mimetype, guessedName)
                }
            }
        }
    }

    private fun enqueueHttpDownload(
        url: String,
        userAgent: String?,
        contentDisposition: String?,
        mimetype: String?,
        fileName: String
    ) {
        try {
            val request = DownloadManager.Request(Uri.parse(url)).apply {
                if (!mimetype.isNullOrBlank()) setMimeType(mimetype)
                val cookies = CookieManager.getInstance().getCookie(url)
                if (!cookies.isNullOrBlank()) addRequestHeader("Cookie", cookies)
                if (!userAgent.isNullOrBlank()) addRequestHeader("User-Agent", userAgent)
                setTitle(fileName)
                setDescription("Downloading AI asset to Downloads")
                setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
                setDestinationInExternalPublicDir(Environment.DIRECTORY_DOWNLOADS, fileName)
            }
            val dm = appContext.getSystemService(Context.DOWNLOAD_SERVICE) as DownloadManager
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
                val scheme = uri.scheme?.lowercase() ?: return false

                if (scheme == "http" || scheme == "https") {
                    return false
                }

                return try {
                    val intent = Intent(Intent.ACTION_VIEW, uri).apply {
                        addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                    }
                    appContext.startActivity(intent)
                    true
                } catch (_: Exception) {
                    true
                }
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                val wv = view ?: return
                val resolvedUrl = url ?: wv.url.orEmpty()
                if (resolvedUrl.isNotBlank()) {
                    tabLastKnownUrls[tabId] = resolvedUrl
                }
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
                val wv = view ?: return
                val resolvedUrl = url ?: wv.url.orEmpty()
                if (resolvedUrl.isNotBlank()) {
                    tabLastKnownUrls[tabId] = resolvedUrl
                }
                sessionIsolationManager.snapshotSlotCookies(
                    tabId = tabId,
                    domains = SessionIsolationManager.domainsForPreset(preset.homeUrl)
                )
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
                wv.evaluateJavascript(buildDarkModeInjectionScript(darkModeEnabled), null)
                wv.evaluateJavascript(observerScript, null)
                wv.evaluateJavascript(KEYBOARD_FOCUS_SCROLL_SCRIPT, null)
                wv.evaluateJavascript(buildDraftGuardianScript(tabId), null)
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
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun createPopupWebView(tabId: String, preset: AiPreset): WebView {
        val popup = WebView(appContext)
        configureWebSettings(popup, appContext, isDesktopMode = tabDesktopModes[tabId] ?: false)
        configureCookies(popup)

        popup.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?
            ): Boolean {
                val scheme = request?.url?.scheme?.lowercase() ?: return false
                return scheme != "http" && scheme != "https"
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                view?.evaluateJavascript(buildDarkModeInjectionScript(darkModeEnabled), null)
                sessionIsolationManager.snapshotSlotCookies(
                    tabId = tabId,
                    domains = SessionIsolationManager.domainsForPreset(preset.homeUrl)
                )
                CookieManager.getInstance().flush()
            }
        }

        popup.webChromeClient = object : WebChromeClient() {
            override fun onCloseWindow(window: WebView?) {
                if (window != null) {
                    listener.onCloseOAuthPopup(window)
                }
            }
        }

        return popup
    }

    companion object {
        const val MAX_ACTIVE_WEBVIEWS = 2
        private const val BLOB_BRIDGE_NAME = "AndroidBlobBridge"
        private const val DRAFT_BRIDGE_NAME = "MultiAiDraftBridge"
        private val DARK_SURFACE_COLOR = Color.parseColor("#121212")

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
                    var EDITOR_SELECTOR = 'textarea, [contenteditable="true"], [role="textbox"]';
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
                        var t = e.target;
                        if (!t || !t.matches || !t.matches(EDITOR_SELECTOR)) return;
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
                        if (e.key === 'Enter' && !e.shiftKey) {
                          var t = e.target;
                          if (t && t.matches && t.matches(EDITOR_SELECTOR)) {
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
                if (el.isContentEditable || el.getAttribute('contenteditable') === 'true') return true;
                if (el.getAttribute('role') === 'textbox') return true;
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
    }
}
