package com.multiai.browser.webview

import android.content.Context
import android.os.Build
import android.webkit.CookieManager
import android.webkit.WebView
import androidx.core.content.edit
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import kotlin.coroutines.resume

/**
 * Isolates cookies and session storage across multi-account profile slots (e.g. Claude #1 vs Claude #2).
 *
 * - Cross-provider switches (e.g. ChatGPT -> Gemini -> Claude -> DeepSeek) do NOT clear or call
 *   [CookieManager.removeAllCookies], preserving Google Sign-In (`accounts.google.com`) and all
 *   other provider cookies untouched.
 * - Switching between two different account slots of the SAME provider domain snapshots the
 *   outgoing slot's cookies, performs the cookie swap while awaiting completion via
 *   [suspendCancellableCoroutine], and flushes before loading the target slot URL.
 */
class SessionIsolationManager(context: Context) {

    private val prefs = context.applicationContext.getSharedPreferences(
        PREFS_NAME,
        Context.MODE_PRIVATE
    )
    private val cookieManager: CookieManager by lazy { CookieManager.getInstance() }
    private var lastAppliedSlotId: String? = null
    private var dataDirectoryConfigured = false
    private val activeSlotDomainsByTab = linkedMapOf<String, List<String>>()

    fun tryConfigureProcessDataDirectorySuffix(suffix: String): Boolean {
        if (dataDirectoryConfigured) return false
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return false
        return try {
            val safeSuffix = sanitizeDirectorySuffix(suffix)
            WebView.setDataDirectorySuffix(safeSuffix)
            dataDirectoryConfigured = true
            true
        } catch (_: IllegalStateException) {
            dataDirectoryConfigured = true
            false
        }
    }

    fun buildPartitionKey(tabId: String, presetId: String): String {
        val cleanTab = tabId.replace(Regex("[^A-Za-z0-9_-]"), "_").lowercase()
        return "slot_${presetId}_$cleanTab"
    }

    /**
     * Suspends until any required same-provider cookie snapshot swap completes before a WebView
     * begins loading the target URL. Never wipes cookies across different provider domains.
     */
    suspend fun switchActiveAccountSlotAsync(
        previousTabId: String?,
        previousDomains: List<String>,
        targetTabId: String,
        targetDomains: List<String>
    ) = withContext(Dispatchers.Main) {
        if (previousTabId != null && previousDomains.isNotEmpty()) {
            activeSlotDomainsByTab[previousTabId] = previousDomains
        }
        if (targetDomains.isNotEmpty()) {
            activeSlotDomainsByTab[targetTabId] = targetDomains
        }

        if (previousTabId != null && previousTabId != targetTabId && previousDomains.isNotEmpty()) {
            snapshotSlotCookies(previousTabId, previousDomains)
        }

        val isSameProviderSwap = previousTabId != null &&
            previousTabId != targetTabId &&
            isSameProviderDomain(previousDomains, targetDomains)

        if (isSameProviderSwap) {
            val isGoogleAccountSwap = isGoogleProviderDomains(previousDomains) &&
                isGoogleProviderDomains(targetDomains)

            // Only clear the swapped provider's domains; never wipe google.com / accounts.google.com
            // unless explicitly switching between two different Google/Gemini account slots.
            val domainsToClear = if (isGoogleAccountSwap) {
                targetDomains
            } else {
                targetDomains.filterNot { isGoogleAuthDomain(it) }
            }
            val domainsToRestore = if (isGoogleAccountSwap) {
                targetDomains
            } else {
                targetDomains.filterNot { isGoogleAuthDomain(it) }
            }
            clearDomainCookiesSuspending(domainsToClear)
            restoreSlotCookiesSuspending(targetTabId, domainsToRestore)
        } else if (lastAppliedSlotId == null) {
            restoreSlotCookiesSuspending(targetTabId, targetDomains)
        }

        lastAppliedSlotId = targetTabId
        cookieManager.flush()
    }

    /**
     * Synchronous helper for non-coroutine callers. Only swaps cookies when switching between two
     * different slots of the SAME provider domain; excludes google.com and accounts.google.com
     * unless swapping between two Google/Gemini account slots.
     */
    fun switchActiveAccountSlot(
        previousTabId: String?,
        previousDomains: List<String>,
        targetTabId: String,
        targetDomains: List<String>
    ) {
        if (previousTabId != null && previousTabId != targetTabId && previousDomains.isNotEmpty()) {
            snapshotSlotCookies(previousTabId, previousDomains)
        }

        val isSameProviderSwap = previousTabId != null &&
            previousTabId != targetTabId &&
            isSameProviderDomain(previousDomains, targetDomains)

        if (isSameProviderSwap) {
            val isGoogleAccountSwap = isGoogleProviderDomains(previousDomains) &&
                isGoogleProviderDomains(targetDomains)
            val scopedDomains = if (isGoogleAccountSwap) {
                targetDomains
            } else {
                targetDomains.filterNot { isGoogleAuthDomain(it) }
            }
            clearDomainCookies(scopedDomains)
            restoreSlotCookies(targetTabId, scopedDomains)
        } else if (lastAppliedSlotId == null) {
            restoreSlotCookies(targetTabId, targetDomains)
        }

        lastAppliedSlotId = targetTabId
        cookieManager.flush()
    }

    fun snapshotSlotCookies(tabId: String, domains: List<String>) {
        if (domains.isNotEmpty()) {
            activeSlotDomainsByTab[tabId] = domains
        }
        val jar = JSONObject()
        domains.forEach { domain ->
            val url = normalizeDomainUrl(domain)
            val rawCookie = cookieManager.getCookie(url).orEmpty()
            if (rawCookie.isNotBlank()) {
                jar.put(url, rawCookie)
            }
        }
        prefs.edit {
            putString(jarKey(tabId), jar.toString())
        }
    }

    fun restoreSlotCookies(tabId: String, domains: List<String>) {
        val rawJson = prefs.getString(jarKey(tabId), null) ?: return
        val jar = try {
            JSONObject(rawJson)
        } catch (_: Exception) {
            return
        }

        domains.forEach { domain ->
            val url = normalizeDomainUrl(domain)
            val cookieHeader = jar.optString(url)
            if (cookieHeader.isNotBlank()) {
                parseCookiePairs(cookieHeader).forEach { pair ->
                    cookieManager.setCookie(url, "$pair; Path=/; Secure")
                }
            }
        }
        cookieManager.flush()
    }

    private suspend fun clearDomainCookiesSuspending(domains: List<String>) {
        val expirations = buildList {
            domains.forEach { domain ->
                val url = normalizeDomainUrl(domain)
                val existing = cookieManager.getCookie(url).orEmpty()
                if (existing.isNotBlank()) {
                    parseCookiePairs(existing).forEach { pair ->
                        val name = pair.substringBefore('=').trim()
                        if (name.isNotEmpty()) {
                            add(url to "$name=; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0; Path=/")
                        }
                    }
                }
            }
        }
        expirations.forEach { (url, expiredCookie) ->
            suspendCancellableCoroutine { continuation ->
                cookieManager.setCookie(url, expiredCookie) {
                    if (continuation.isActive) {
                        continuation.resume(Unit)
                    }
                }
            }
        }
        cookieManager.flush()
    }

    private suspend fun restoreSlotCookiesSuspending(tabId: String, domains: List<String>) {
        val rawJson = prefs.getString(jarKey(tabId), null) ?: return
        val jar = try {
            JSONObject(rawJson)
        } catch (_: Exception) {
            return
        }

        val pendingCookies = buildList {
            domains.forEach { domain ->
                val url = normalizeDomainUrl(domain)
                val cookieHeader = jar.optString(url)
                if (cookieHeader.isNotBlank()) {
                    parseCookiePairs(cookieHeader).forEach { pair ->
                        add(url to "$pair; Path=/; Secure")
                    }
                }
            }
        }

        pendingCookies.forEach { (url, cookieValue) ->
            suspendCancellableCoroutine { continuation ->
                cookieManager.setCookie(url, cookieValue) {
                    if (continuation.isActive) {
                        continuation.resume(Unit)
                    }
                }
            }
        }
        cookieManager.flush()
    }

    fun clearSlotJar(tabId: String) {
        activeSlotDomainsByTab.remove(tabId)
        prefs.edit { remove(jarKey(tabId)) }
    }

    private fun clearDomainCookies(domains: List<String>) {
        domains.forEach { domain ->
            val url = normalizeDomainUrl(domain)
            val existing = cookieManager.getCookie(url).orEmpty()
            if (existing.isNotBlank()) {
                parseCookiePairs(existing).forEach { pair ->
                    val name = pair.substringBefore('=').trim()
                    if (name.isNotEmpty()) {
                        cookieManager.setCookie(
                            url,
                            "$name=; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0; Path=/"
                        )
                    }
                }
            }
        }
        cookieManager.flush()
    }

    private fun jarKey(tabId: String): String = "cookie_jar_$tabId"

    companion object {
        private const val PREFS_NAME = "multi_ai_slot_cookie_jars"

        fun isGoogleAuthDomain(domain: String): Boolean {
            val clean = domain.trim().lowercase().removePrefix("https://").removePrefix("http://").substringBefore('/')
            return clean == "google.com" ||
                clean == ".google.com" ||
                clean == "accounts.google.com"
        }

        fun isGoogleProviderDomains(domains: List<String>): Boolean {
            return domains.any { domain ->
                val clean = domain.trim().lowercase()
                clean.contains("gemini.google.com") || clean.contains("aistudio.google.com")
            }
        }

        fun isSameProviderDomain(previousDomains: List<String>, targetDomains: List<String>): Boolean {
            val prevPrimary = previousDomains.filterNot { isGoogleAuthDomain(it) }
            val nextPrimary = targetDomains.filterNot { isGoogleAuthDomain(it) }
            if (prevPrimary.isEmpty() || nextPrimary.isEmpty()) return false
            return nextPrimary.any { d -> prevPrimary.any { it.equals(d, ignoreCase = true) } }
        }

        fun sanitizeDirectorySuffix(raw: String): String {
            return raw.replace(Regex("[^A-Za-z0-9._-]"), "_")
                .ifBlank { "default_slot" }
                .take(48)
        }

        fun normalizeDomainUrl(domainOrUrl: String): String {
            val trimmed = domainOrUrl.trim()
            return if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
                trimmed
            } else {
                "https://$trimmed"
            }
        }

        fun domainsForPreset(homeUrl: String): List<String> {
            val host = try {
                java.net.URI(homeUrl).host ?: homeUrl
            } catch (_: Exception) {
                homeUrl
            }
            return if (host.contains("google.com", ignoreCase = true)) {
                listOf(host, "google.com", "accounts.google.com").distinct()
            } else {
                listOf(host, "accounts.google.com").distinct()
            }
        }

        fun parseCookiePairs(cookieHeader: String): List<String> {
            return cookieHeader.split(';')
                .map { it.trim() }
                .filter { it.contains('=') }
        }

        fun serializeCookieMap(map: Map<String, String>): String {
            val arr = JSONArray()
            map.forEach { (k, v) ->
                arr.put(JSONObject().apply {
                    put("domain", k)
                    put("cookies", v)
                })
            }
            return arr.toString()
        }
    }
}
