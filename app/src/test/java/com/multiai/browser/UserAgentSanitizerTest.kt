package com.multiai.browser

import com.multiai.browser.webview.UserAgentSanitizer
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class UserAgentSanitizerTest {

    @Test
    fun stripsWvFlagAndVersionTokenFromDefaultAndroidWebViewUa() {
        val rawWebViewUa =
            "Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP1A.240405.002; wv) " +
                "AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 " +
                "Chrome/131.0.6778.104 Mobile Safari/537.36"

        val sanitized = UserAgentSanitizer.toChromeMobileUserAgent(rawWebViewUa)

        assertFalse("wv token must be removed for Google OAuth", UserAgentSanitizer.containsWvToken(sanitized))
        assertFalse("Version/4.0 WebView marker should be removed", sanitized.contains("Version/4.0"))
        assertTrue("Chrome token must remain", sanitized.contains("Chrome/131.0.6778.104"))
        assertTrue("Mobile Safari token must remain", sanitized.contains("Mobile Safari/537.36"))
    }

    @Test
    fun buildsCleanChromeMobileUaWhenRawUaIsNull() {
        val sanitized = UserAgentSanitizer.toChromeMobileUserAgent(
            rawDefaultUserAgent = null,
            androidRelease = "15",
            deviceModel = "Pixel 9"
        )

        assertFalse(UserAgentSanitizer.containsWvToken(sanitized))
        assertTrue(sanitized.contains("Android 15; Pixel 9"))
        assertTrue(sanitized.contains("Mobile Safari/537.36"))
    }

    @Test
    fun resolveUserAgentSwitchesCleanlyBetweenDesktopAndMobile() {
        val rawWebViewUa =
            "Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 Chrome/131.0.6778.104 Mobile Safari/537.36"

        val desktopUa = UserAgentSanitizer.resolveUserAgent(rawWebViewUa, desktopMode = true)
        assertTrue(desktopUa.contains("X11; Linux x86_64"))
        assertTrue(desktopUa.contains("Chrome/131.0.6778.104"))
        assertFalse(desktopUa.contains("Mobile Safari"))
        assertFalse(UserAgentSanitizer.containsWvToken(desktopUa))

        val mobileUa = UserAgentSanitizer.resolveUserAgent(rawWebViewUa, desktopMode = false)
        assertTrue(mobileUa.contains("Mobile Safari/537.36"))
        assertFalse(UserAgentSanitizer.containsWvToken(mobileUa))
    }

    @Test
    fun stripsControlCharactersFromRawAndCustomUserAgentInputs() {
        val dirtyUa = "Mozilla/5.0 (Linux; Android 14\r\n; Pixel 8\u0000; wv) Chrome/131.0.6778.104 Mobile Safari/537.36\n"
        val cleaned = UserAgentSanitizer.toChromeMobileUserAgent(dirtyUa)
        assertFalse(cleaned.contains("\u0000"))
        assertFalse(cleaned.contains("\r"))
        assertFalse(cleaned.contains("\n"))
        assertFalse(UserAgentSanitizer.containsWvToken(cleaned))
    }
}
