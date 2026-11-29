package com.multiai.browser.webview

import android.os.Build

/**
 * Produces a standard Chrome Mobile User-Agent string without the Android WebView (`wv`) token.
 *
 * Google OAuth (`accounts.google.com`) blocks embedded WebViews that expose `; wv` in their
 * User-Agent header with `Error 403: disallowed_useragent`. Stripping `wv` and `Version/x.y`
 * ensures OAuth login flows work seamlessly inside persistent WebView tabs.
 */
object UserAgentSanitizer {

    private const val FALLBACK_CHROME_VERSION = "131.0.0.0"

    private val CONTROL_CHARS_REGEX = Regex("[\\u0000\\r\\n]")
    private val WV_SEGMENT_REGEX = Regex(";\\s*wv(?=\\s*[;)])", RegexOption.IGNORE_CASE)
    private val WV_LEADING_REGEX = Regex("\\(\\s*wv\\s*;\\s*", RegexOption.IGNORE_CASE)
    private val WV_SOLO_REGEX = Regex("\\(\\s*wv\\s*\\)", RegexOption.IGNORE_CASE)
    private val VERSION_TOKEN_REGEX = Regex("\\s+Version/\\d+(?:\\.\\d+)*", RegexOption.IGNORE_CASE)
    private val CHROME_VERSION_REGEX = Regex("Chrome/(\\d+\\.\\d+\\.\\d+\\.\\d+)")

    fun stripControlCharacters(value: String): String =
        value.replace(CONTROL_CHARS_REGEX, "")

    fun toChromeMobileUserAgent(
        rawDefaultUserAgent: String?,
        androidRelease: String = Build.VERSION.RELEASE ?: "14",
        deviceModel: String = Build.MODEL ?: "Pixel 8"
    ): String {
        val safeRelease = stripControlCharacters(androidRelease).trim().ifBlank { "14" }
        val safeModel = stripControlCharacters(deviceModel).trim().ifBlank { "Pixel 8" }
        val sanitizedInput = rawDefaultUserAgent?.let(::stripControlCharacters)

        if (sanitizedInput.isNullOrBlank()) {
            return buildStandardChromeMobileUa(safeRelease, safeModel, FALLBACK_CHROME_VERSION)
        }

        val cleaned = sanitizedInput
            .replace(WV_SEGMENT_REGEX, "")
            .replace(WV_LEADING_REGEX, "(")
            .replace(WV_SOLO_REGEX, "(Linux; Android $safeRelease; $safeModel)")
            .replace(VERSION_TOKEN_REGEX, "")
            .replace(Regex("\\s{2,}"), " ")
            .trim()

        val hasChrome = CHROME_VERSION_REGEX.containsMatchIn(cleaned)
        val hasMobileSafari = cleaned.contains("Mobile Safari/", ignoreCase = true)

        return if (hasChrome && hasMobileSafari && !containsWvToken(cleaned)) {
            cleaned
        } else {
            val detectedChrome = CHROME_VERSION_REGEX.find(cleaned)?.groupValues?.getOrNull(1)
                ?: FALLBACK_CHROME_VERSION
            buildStandardChromeMobileUa(safeRelease, safeModel, detectedChrome)
        }
    }

    fun resolveUserAgent(
        rawDefaultUserAgent: String?,
        desktopMode: Boolean,
        androidRelease: String = Build.VERSION.RELEASE ?: "14",
        deviceModel: String = Build.MODEL ?: "Pixel 8"
    ): String {
        return if (desktopMode) {
            toDesktopChromeUserAgent(rawDefaultUserAgent)
        } else {
            toChromeMobileUserAgent(rawDefaultUserAgent, androidRelease, deviceModel)
        }
    }

    fun toDesktopChromeUserAgent(rawDefaultUserAgent: String?): String {
        val sanitizedInput = rawDefaultUserAgent?.let(::stripControlCharacters)
        val detectedChrome = sanitizedInput
            ?.let { CHROME_VERSION_REGEX.find(it)?.groupValues?.getOrNull(1) }
            ?: FALLBACK_CHROME_VERSION
        return "Mozilla/5.0 (X11; Linux x86_64) " +
            "AppleWebKit/537.36 (KHTML, like Gecko) " +
            "Chrome/$detectedChrome Safari/537.36"
    }

    fun containsWvToken(userAgent: String): Boolean {
        return Regex("(?:^|[\\s(;])wv(?=[\\s);]|$)", RegexOption.IGNORE_CASE)
            .containsMatchIn(userAgent)
    }

    private fun buildStandardChromeMobileUa(
        androidRelease: String,
        deviceModel: String,
        chromeVersion: String
    ): String {
        val safeRelease = stripControlCharacters(androidRelease).ifBlank { "14" }
        val safeModel = stripControlCharacters(deviceModel).ifBlank { "Pixel 8" }
        return "Mozilla/5.0 (Linux; Android $safeRelease; $safeModel) " +
            "AppleWebKit/537.36 (KHTML, like Gecko) " +
            "Chrome/$chromeVersion Mobile Safari/537.36"
    }
}
