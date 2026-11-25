package com.multiai.browser.webview

import android.content.Context
import android.os.Build
import android.webkit.CookieManager
import android.webkit.WebView
import androidx.core.content.edit
import org.json.JSONArray
import org.json.JSONObject

/**
 * Isolates cookies and session storage across multi-account profile slots (e.g. Claude #1 vs Claude #2).
 *
 * Android WebView architecture note:
 * - On Android 9+ (API 28+), [WebView.setDataDirectorySuffix] isolates WebView storage directories
 *   per suffix, but Android permits calling it at most once per OS process before the first WebView
 *   is instantiated. We invoke [tryConfigureProcessDataDirectorySuffix] safely prior to creating the
 *   first WebView in the process.
 * - Because multiple account slots inside the same app process share Chromium's singleton [CookieManager],
 *   [SessionIsolationManager] snapshots and restores per-slot domain cookies into partitioned jars
 *   (`slot_<tabId>`) whenever switching between slots sharing the same provider domain, keeping
 *   multiple Claude / ChatGPT / Gemini / DeepSeek accounts signed in simultaneously without overwriting
 *   each other's session cookies.
 */
class SessionIsolationManager(context: Context) {

    private val prefs = context.applicationContext.getSharedPreferences(
        PREFS_NAME,
        Context.MODE_PRIVATE
    )
    private val cookieManager: CookieManager by lazy { CookieManager.getInstance() }
    private var lastAppliedSlotId: String? = null
    private var dataDirectoryConfigured = false

    fun tryConfigureProcessDataDirectorySuffix(suffix: String): Boolean {
        if (dataDirectoryConfigured) return false
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return false
        return try {
            val safeSuffix = sanitizeDirectorySuffix(suffix)
            WebView.setDataDirectorySuffix(safeSuffix)
            dataDirectoryConfigured = true
            true
        } catch (_: IllegalStateException) {
            // WebView already initialized in this process; cookie jar partitioning handles per-slot isolation.
            dataDirectoryConfigured = true
            false
        }
    }

    fun buildPartitionKey(tabId: String, presetId: String): String {
        val cleanTab = tabId.replace(Regex("[^A-Za-z0-9_-]"), "_").lowercase()
        return "slot_${presetId}_$cleanTab"
    }

    /**
     * Snapshots cookies for [previousTabId] (if any) and swaps the active domain cookie jar to
     * [targetTabId] when switching between slots sharing the same AI provider domain.
     */
    fun switchActiveAccountSlot(
        previousTabId: String?,
        previousDomains: List<String>,
        targetTabId: String,
        targetDomains: List<String>
    ) {
        if (previousTabId != null && previousTabId != targetTabId) {
            snapshotSlotCookies(previousTabId, previousDomains)
        }

        if (lastAppliedSlotId != null && lastAppliedSlotId != targetTabId) {
            val sharedDomains = targetDomains.filter { d ->
                previousDomains.any { it.equals(d, ignoreCase = true) }
            }
            if (sharedDomains.isNotEmpty() || previousTabId != targetTabId) {
                clearDomainCookies(targetDomains)
                restoreSlotCookies(targetTabId, targetDomains)
            }
        } else if (lastAppliedSlotId == null) {
            restoreSlotCookies(targetTabId, targetDomains)
        }

        lastAppliedSlotId = targetTabId
        cookieManager.flush()
    }

    fun snapshotSlotCookies(tabId: String, domains: List<String>) {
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

    fun clearSlotJar(tabId: String) {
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
            return listOf(host, "accounts.google.com").distinct()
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
