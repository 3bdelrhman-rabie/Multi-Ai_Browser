package com.multiai.browser.webview

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class SessionIsolationManagerTest {

    @Test
    fun sharedOAuthDomainsProtectGoogleAppleAndAuth0() {
        assertTrue(SessionIsolationManager.isSharedOAuthDomain("accounts.google.com"))
        assertTrue(SessionIsolationManager.isSharedOAuthDomain("google.com"))
        assertTrue(SessionIsolationManager.isSharedOAuthDomain("appleid.apple.com"))
        assertTrue(SessionIsolationManager.isSharedOAuthDomain("auth0.com"))
        assertTrue(SessionIsolationManager.isSharedOAuthDomain("tenant.us.auth0.com"))

        assertFalse(SessionIsolationManager.isSharedOAuthDomain("chatgpt.com"))
        assertFalse(SessionIsolationManager.isSharedOAuthDomain("claude.ai"))
        assertFalse(SessionIsolationManager.isSharedOAuthDomain("chat.deepseek.com"))
    }

    @Test
    fun crossProviderSwitchNeverClearsOrOverwritesSharedOAuthCookies() {
        val chatGptDomains = SessionIsolationManager.domainsForPreset("https://chatgpt.com")
        val claudeDomains = SessionIsolationManager.domainsForPreset("https://claude.ai")

        val plan = SessionIsolationManager.computeCookieSwapPlan(
            previousTabId = "chatgpt-1",
            previousDomains = chatGptDomains,
            targetTabId = "claude-1",
            targetDomains = claudeDomains
        )

        assertFalse(plan.isSameProviderSwap)
        assertTrue(plan.domainsToClear.isEmpty())
        assertTrue(plan.domainsToRestore.isEmpty())
        assertTrue(plan.preservedOAuthDomains.contains("accounts.google.com"))
        assertTrue(plan.preservedOAuthDomains.contains("appleid.apple.com"))
        assertTrue(plan.preservedOAuthDomains.contains("auth0.com"))
    }

    @Test
    fun sameProviderSlotSwapTargetsOnlyProviderDomainAndPreservesOAuthHosts() {
        val slot1Domains = SessionIsolationManager.domainsForPreset("https://claude.ai")
        val slot2Domains = SessionIsolationManager.domainsForPreset("https://claude.ai")

        val plan = SessionIsolationManager.computeCookieSwapPlan(
            previousTabId = "claude-1",
            previousDomains = slot1Domains,
            targetTabId = "claude-2",
            targetDomains = slot2Domains
        )

        assertTrue(plan.isSameProviderSwap)
        assertEquals(listOf("claude.ai"), plan.domainsToClear)
        assertEquals(listOf("claude.ai"), plan.domainsToRestore)
        assertTrue(plan.preservedOAuthDomains.contains("accounts.google.com"))
        assertTrue(plan.preservedOAuthDomains.contains("appleid.apple.com"))
        assertTrue(plan.preservedOAuthDomains.contains("auth0.com"))
    }

    @Test
    fun oauthPopupAutoCloseDetectsReturnToMainProviderDomainOnly() {
        assertFalse(
            WebViewPool.isOAuthReturnToProviderDomain(
                "https://accounts.google.com/o/oauth2/v2/auth",
                "https://chatgpt.com"
            )
        )
        assertFalse(
            WebViewPool.isOAuthReturnToProviderDomain(
                "https://appleid.apple.com/auth/authorize",
                "https://claude.ai"
            )
        )
        assertFalse(
            WebViewPool.isOAuthReturnToProviderDomain(
                "https://chatgpt.com/api/auth/callback/google?code=123",
                "https://chatgpt.com"
            )
        )
        assertTrue(
            WebViewPool.isOAuthReturnToProviderDomain(
                "https://chatgpt.com/",
                "https://chatgpt.com"
            )
        )
        assertTrue(
            WebViewPool.isOAuthReturnToProviderDomain(
                "https://claude.ai/new",
                "https://claude.ai"
            )
        )
        assertTrue(
            WebViewPool.isOAuthReturnToProviderDomain(
                "https://chat.deepseek.com/",
                "https://chat.deepseek.com"
            )
        )
    }

    @Test
    fun hostPrefixCookiesNeverReceiveDomainAttributeWhileSubdomainsExpandSafely() {
        val urls = SessionIsolationManager.expandSubdomainCookieUrls("claude.ai")
        assertEquals(listOf("https://claude.ai", "https://.claude.ai"), urls)

        val oauthUrls = SessionIsolationManager.expandSubdomainCookieUrls("accounts.google.com")
        assertEquals(listOf("https://accounts.google.com"), oauthUrls)

        val (hostTarget, hostValue) = SessionIsolationManager.buildCookieSetTargetAndValue(
            url = "https://.claude.ai",
            pair = "__Host-session=secret123"
        )
        assertEquals("https://claude.ai", hostTarget)
        assertFalse(hostValue.contains("Domain="))
        assertTrue(hostValue.contains("Path=/; Secure"))

        val (subTarget, subValue) = SessionIsolationManager.buildCookieSetTargetAndValue(
            url = "https://.claude.ai",
            pair = "cf_clearance=abc"
        )
        assertEquals("https://claude.ai", subTarget)
        assertTrue(subValue.contains("Domain=.claude.ai"))
    }

    @Test
    fun webStorageScriptsPreserveDraftKeysAndIntentFallbackBlocksDangerousSchemes() {
        val snapScript = SessionIsolationManager.buildSnapshotWebStorageScript()
        assertTrue(snapScript.contains("__multiai_"))
        val restoreScript = SessionIsolationManager.buildRestoreWebStorageScript("""{"userToken":"tok-2"}""")
        assertTrue(restoreScript.contains("userToken"))
        assertTrue(restoreScript.contains("__multiai_"))

        assertTrue(WebViewPool.isBlockedDangerousScheme("javascript"))
        assertTrue(WebViewPool.isBlockedDangerousScheme("file"))
        assertTrue(WebViewPool.isBlockedDangerousScheme("content"))
        assertTrue(WebViewPool.isBlockedDangerousScheme("data"))
        assertTrue(WebViewPool.isAllowedWebScheme("https"))
        assertFalse(WebViewPool.isAllowedWebScheme("intent"))

        val safeFallback = WebViewPool.extractSafeIntentFallbackUrl(
            "intent://open#Intent;scheme=https;S.browser_fallback_url=https%3A%2F%2Fchatgpt.com%2Fauth;end"
        )
        assertEquals("https://chatgpt.com/auth", safeFallback)

        val unsafeFallback = WebViewPool.extractSafeIntentFallbackUrl(
            "intent://open#Intent;S.browser_fallback_url=javascript%3Aalert(1);end"
        )
        assertEquals(null, unsafeFallback)
    }

    @Test
    fun intermediateCrossProviderSwitchStillTriggersSameProviderCookieSwap() {
        val geminiDomains = SessionIsolationManager.domainsForPreset("https://gemini.google.com")
        val chatGptDomains = SessionIsolationManager.domainsForPreset("https://chatgpt.com")

        // User was on chatgpt-1 -> switched to gemini-1 -> now switches to chatgpt-2
        val swapToSecondSlot = SessionIsolationManager.computeCookieSwapPlan(
            previousTabId = "gemini-1",
            previousDomains = geminiDomains,
            targetTabId = "chatgpt-2",
            targetDomains = chatGptDomains,
            lastSlotIdForTargetProvider = "chatgpt-1"
        )
        assertTrue(swapToSecondSlot.isSameProviderSwap)
        assertEquals(listOf("chatgpt.com", "chat.openai.com"), swapToSecondSlot.domainsToClear)
        assertEquals(listOf("chatgpt.com", "chat.openai.com"), swapToSecondSlot.domainsToRestore)
        assertTrue(swapToSecondSlot.preservedOAuthDomains.contains("accounts.google.com"))

        // Returning to the slot that already owns ChatGPT live cookies performs zero clear/restore
        val returnToSameSlot = SessionIsolationManager.computeCookieSwapPlan(
            previousTabId = "gemini-1",
            previousDomains = geminiDomains,
            targetTabId = "chatgpt-1",
            targetDomains = chatGptDomains,
            lastSlotIdForTargetProvider = "chatgpt-1"
        )
        assertFalse(returnToSameSlot.isSameProviderSwap)
        assertTrue(returnToSameSlot.domainsToClear.isEmpty())
    }

    @Test
    fun cookiePairDeduplicationProviderKeyAndExpandedOAuthHostsWorkSafely() {
        assertEquals(
            listOf("cf_clearance=new", "sessionKey=abc"),
            SessionIsolationManager.parseCookiePairs("cf_clearance=old; sessionKey=abc; cf_clearance=new; invalid")
        )
        assertEquals(
            "chatgpt.com",
            SessionIsolationManager.resolveProviderKey(listOf("chat.openai.com", "accounts.google.com"))
        )
        assertEquals(
            "gemini.google.com",
            SessionIsolationManager.resolveProviderKey(listOf("aistudio.google.com", "accounts.google.com"))
        )
        assertTrue(SessionIsolationManager.isSharedOAuthDomain("login.microsoftonline.com"))
        assertTrue(SessionIsolationManager.isSharedOAuthDomain("oauth.googleusercontent.com"))
        assertTrue(SessionIsolationManager.buildClearWebStorageScript().contains("__multiai_"))
    }

    @Test
    fun nativeAlphaHardeningsCoverHeadersRfc5987FilenamesAndSessionStorageV2() {
        assertEquals("", WebViewPool.DEFAULT_WEBVIEW_HEADERS["X-Requested-With"])

        assertEquals(
            "日本語 brief.md",
            WebViewPool.resolveDownloadFileName(
                url = "https://chatgpt.com/backend-api/files/dl",
                contentDisposition = "attachment; filename=\"fallback.md\"; filename*=UTF-8''%E6%97%A5%E6%9C%AC%E8%AA%9E%20brief.md",
                mimeType = "text/markdown"
            )
        )
        assertEquals(
            "evil.md",
            WebViewPool.resolveDownloadFileName(
                url = "https://claude.ai/api/export",
                contentDisposition = "attachment; filename=\"../dir/..\\evil.md\u0000\"",
                mimeType = "text/markdown"
            )
        )

        val snapScript = SessionIsolationManager.buildSnapshotWebStorageScript()
        assertTrue(snapScript.contains("entries"))
        assertTrue(snapScript.contains("sessionEntries"))
        assertTrue(snapScript.contains("window.sessionStorage"))

        val v2Restore = SessionIsolationManager.buildRestoreWebStorageScript(
            """{"__multiai_ws_v2":true,"entries":{"accessToken":"tokA"},"sessionEntries":{"tabLock":"slot-2"}}"""
        )
        assertTrue(v2Restore.contains("__multiai_ws_v2"))
        assertTrue(v2Restore.contains("sessionEntries"))
        assertTrue(v2Restore.contains("window.sessionStorage"))
        assertTrue(v2Restore.contains("tabLock"))
    }

    @Test
    fun webAppsSandboxingGuardsHttpsUpgradeTrackerBlockingAndRedirectUnwrap() {
        assertEquals(
            "https://chatgpt.com/c/123",
            WebViewPool.upgradeHttpToHttpsIfSafe("http://chatgpt.com/c/123", "https://chatgpt.com/")
        )
        assertEquals(
            null,
            WebViewPool.upgradeHttpToHttpsIfSafe("http://chatgpt.com/c/123", "https://chatgpt.com/c/123")
        )
        assertEquals(
            null,
            WebViewPool.upgradeHttpToHttpsIfSafe("http://127.0.0.1:11434/v1/chat", null)
        )

        assertTrue(WebViewPool.isBlockedCleartextSubresource("http://cdn.example.com/pixel.js"))
        assertFalse(WebViewPool.isBlockedCleartextSubresource("http://localhost:11434/api"))
        assertFalse(WebViewPool.isBlockedCleartextSubresource("https://cdn.oaistatic.com/app.js"))

        assertTrue(WebViewPool.isBlockedThirdPartyTrackerHost("www.google-analytics.com"))
        assertTrue(WebViewPool.isBlockedThirdPartyTrackerHost("stats.g.doubleclick.net"))
        assertFalse(WebViewPool.isBlockedThirdPartyTrackerHost("cdn.oaistatic.com"))
        assertFalse(WebViewPool.isBlockedThirdPartyTrackerHost("challenges.cloudflare.com"))
        assertFalse(WebViewPool.isBlockedThirdPartyTrackerHost("accounts.google.com"))
        assertFalse(WebViewPool.isBlockedThirdPartyTrackerHost("a-cdn.claude.ai"))

        assertEquals(
            "https://claude.ai/docs",
            WebViewPool.unwrapSafeGoogleRedirectUrl(
                "https://www.google.com/url?q=https%3A%2F%2Fclaude.ai%2Fdocs&sa=D"
            )
        )
        assertEquals(
            null,
            WebViewPool.unwrapSafeGoogleRedirectUrl(
                "https://accounts.google.com/o/oauth2/v2/auth?redirect_uri=https%3A%2F%2Fchatgpt.com%2Fcallback"
            )
        )
    }

    @Test
    fun busySummarizingTabStaysActiveAndIsNeverPausedByLifecycleSync() {
        assertTrue(
            WebViewPool.shouldKeepWebViewActive(
                tabId = "claude-1",
                activeTabId = "claude-1",
                busySummarizingTabIds = emptySet()
            )
        )
        assertFalse(
            WebViewPool.shouldKeepWebViewActive(
                tabId = "chatgpt-1",
                activeTabId = "claude-1",
                busySummarizingTabIds = emptySet()
            )
        )
        assertTrue(
            WebViewPool.shouldKeepWebViewActive(
                tabId = "chatgpt-1",
                activeTabId = "claude-1",
                busySummarizingTabIds = setOf("chatgpt-1")
            )
        )
    }
}
