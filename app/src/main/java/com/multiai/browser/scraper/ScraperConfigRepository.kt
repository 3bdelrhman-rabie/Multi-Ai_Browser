package com.multiai.browser.scraper

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File

data class QuotaTriggers(
    val textPatterns: List<String> = DEFAULT_TEXT_PATTERNS,
    val bannerSelectors: List<String> = DEFAULT_BANNER_SELECTORS,
    val cooldownMs: Long = 30_000L,
    val debounceMs: Long = 450L,
    val longChatThresholdChars: Int = DEFAULT_LONG_CHAT_THRESHOLD_CHARS
) {
    companion object {
        const val DEFAULT_LONG_CHAT_THRESHOLD_CHARS = 25_000
        val DEFAULT_TEXT_PATTERNS = listOf(
            "You've reached your limit",
            "Message cap reached",
            "Too many requests",
            "quota exceeded",
            "limit reached"
        )
        val DEFAULT_BANNER_SELECTORS = listOf(
            "[role='alert']",
            "[data-role='quota-banner']"
        )
    }
}

data class ScraperProfile(
    val providerId: String,
    val displayName: String,
    val hostPatterns: List<String>,
    val messageTurnSelector: String,
    val userMessageSelector: String,
    val assistantMessageSelector: String,
    val codeBlockSelector: String,
    val stripSelectors: List<String>,
    val inputSelectors: List<String> = DEFAULT_INPUT_SELECTORS,
    val fileInputSelector: String? = "input[type='file']",
    val quotaTriggers: QuotaTriggers = QuotaTriggers()
) {
    companion object {
        val DEFAULT_INPUT_SELECTORS = listOf(
            "#prompt-textarea",
            "div.ProseMirror[contenteditable='true']",
            "rich-textarea div[contenteditable='true']",
            "textarea",
            "div[contenteditable='true']",
            "[contenteditable='plaintext-only']",
            "[role='textbox']"
        )
    }
}

data class ScraperConfig(
    val version: Int,
    val profiles: List<ScraperProfile>
)

/**
 * Loads customizable CSS/DOM scraper profiles, input selectors, and quota triggers from
 * `File(appContext.filesDir, "scraper_profiles.json")`, automatically seeded on first run
 * from `app/src/main/assets/scraper_profiles.json` so users can live-edit broken selectors
 * in Settings without rebuilding the APK.
 */
class ScraperConfigRepository(private val appContext: Context) {

    companion object {
        private const val ASSET_FILE_NAME = "scraper_profiles.json"
        private const val EDITABLE_FILE_NAME = "scraper_profiles.json"

        fun parseConfigJson(jsonText: String): ScraperConfig {
            val root = JSONObject(jsonText)
            val version = root.optInt("version", 1)
            val profilesArray = root.optJSONArray("profiles")
                ?: throw IllegalArgumentException("scraper_profiles.json must define a 'profiles' array")
            if (profilesArray.length() == 0) {
                throw IllegalArgumentException("scraper_profiles.json 'profiles' array cannot be empty")
            }
            val profiles = buildList {
                for (i in 0 until profilesArray.length()) {
                    val item = profilesArray.optJSONObject(i) ?: continue
                    val quotaObj = item.optJSONObject("quotaTriggers")
                    val quotaTriggers = if (quotaObj != null) {
                        QuotaTriggers(
                            textPatterns = quotaObj.optJSONArray("textPatterns").toStringList()
                                .ifEmpty { QuotaTriggers.DEFAULT_TEXT_PATTERNS },
                            bannerSelectors = quotaObj.optJSONArray("bannerSelectors").toStringList()
                                .ifEmpty { QuotaTriggers.DEFAULT_BANNER_SELECTORS },
                            cooldownMs = quotaObj.optLong("cooldownMs", 30_000L).coerceAtLeast(1_000L),
                            debounceMs = quotaObj.optLong("debounceMs", 450L).coerceAtLeast(100L),
                            longChatThresholdChars = quotaObj.optInt(
                                "longChatThresholdChars",
                                QuotaTriggers.DEFAULT_LONG_CHAT_THRESHOLD_CHARS
                            ).coerceAtLeast(1_000)
                        )
                    } else {
                        QuotaTriggers()
                    }

                    val inputSelectors = item.optJSONArray("inputSelectors").toStringList()
                        .ifEmpty { ScraperProfile.DEFAULT_INPUT_SELECTORS }
                    val fileInputSelector = item.optString("fileInputSelector")
                        .takeIf { it.isNotBlank() }

                    add(
                        ScraperProfile(
                            providerId = item.optString("providerId"),
                            displayName = item.optString("displayName"),
                            hostPatterns = item.optJSONArray("hostPatterns").toStringList(),
                            messageTurnSelector = item.optString("messageTurnSelector"),
                            userMessageSelector = item.optString("userMessageSelector"),
                            assistantMessageSelector = item.optString("assistantMessageSelector"),
                            codeBlockSelector = item.optString("codeBlockSelector", "pre code, pre"),
                            stripSelectors = item.optJSONArray("stripSelectors").toStringList(),
                            inputSelectors = inputSelectors,
                            fileInputSelector = fileInputSelector,
                            quotaTriggers = quotaTriggers
                        )
                    )
                }
            }
            if (profiles.isEmpty()) {
                throw IllegalArgumentException("No valid scraper profiles found in JSON")
            }
            return ScraperConfig(version = version, profiles = profiles)
        }

        private fun JSONArray?.toStringList(): List<String> {
            if (this == null) return emptyList()
            return buildList {
                for (i in 0 until length()) {
                    val value = optString(i)
                    if (value.isNotBlank()) add(value)
                }
            }
        }
    }

    @Volatile
    private var cachedConfig: ScraperConfig? = null

    private fun readBundledAssetJson(): String {
        return appContext.assets.open(ASSET_FILE_NAME).bufferedReader(Charsets.UTF_8).use {
            it.readText()
        }
    }

    private fun ensureSeededEditableFile(): File {
        val localFile = File(appContext.filesDir, EDITABLE_FILE_NAME)
        if (!localFile.exists() || localFile.length() == 0L) {
            localFile.writeText(readBundledAssetJson(), Charsets.UTF_8)
        }
        return localFile
    }

    fun getEditableJsonText(): String {
        return ensureSeededEditableFile().readText(Charsets.UTF_8)
    }

    fun loadConfig(forceReload: Boolean = false): ScraperConfig {
        if (!forceReload) {
            cachedConfig?.let { return it }
        }

        val rawJson = try {
            getEditableJsonText()
        } catch (_: Exception) {
            readBundledAssetJson()
        }

        return parseConfigJson(rawJson).also { cachedConfig = it }
    }

    fun getProfile(providerId: String, currentUrl: String? = null): ScraperProfile {
        val config = loadConfig()
        if (!currentUrl.isNullOrBlank()) {
            val hostMatch = config.profiles.firstOrNull { profile ->
                profile.hostPatterns.any { host -> currentUrl.contains(host, ignoreCase = true) }
            }
            if (hostMatch != null) return hostMatch
        }

        return config.profiles.firstOrNull { it.providerId == providerId }
            ?: config.profiles.first()
    }

    fun saveEditableJson(jsonText: String): ScraperConfig {
        val parsed = parseConfigJson(jsonText)
        File(appContext.filesDir, EDITABLE_FILE_NAME).writeText(jsonText, Charsets.UTF_8)
        cachedConfig = parsed
        return parsed
    }

    fun resetToBundledDefaults(): String {
        val bundled = readBundledAssetJson()
        val parsed = parseConfigJson(bundled)
        File(appContext.filesDir, EDITABLE_FILE_NAME).writeText(bundled, Charsets.UTF_8)
        cachedConfig = parsed
        return bundled
    }
}
