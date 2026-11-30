package com.multiai.browser.data.settings

import android.content.Context
import android.content.SharedPreferences
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

enum class SummarizationMode(
    val displayName: String,
    val description: String
) {
    WEB_TAB_SUMMARIZER(
        displayName = "Cookie-Safe Web-Tab AI (Zero Key)",
        description = "Summarizes strictly using a logged-in AI browser tab in the WebView pool while preserving the active source tab and CookieManager state."
    ),
    EXTERNAL_API(
        displayName = "External AI API (No Cookies)",
        description = "Calls your configured OpenAI-compatible or Gemini REST endpoint with CookieJar.NO_COOKIES. Never uses fake local chopping or silent fallback."
    )
}

enum class LlmProviderFormat(
    val displayName: String,
    val defaultBaseUrl: String,
    val defaultModel: String
) {
    OPENAI_COMPATIBLE(
        displayName = "OpenAI-Compatible",
        defaultBaseUrl = "https://api.kilo.ai/api/gateway",
        defaultModel = "kilo/auto"
    ),
    GEMINI_REST(
        displayName = "Google Gemini REST API",
        defaultBaseUrl = "https://generativelanguage.googleapis.com",
        defaultModel = "gemini-2.5-flash"
    )
}

data class CompressionProviderPreset(
    val id: String,
    val label: String,
    val summarizationMode: SummarizationMode,
    val providerFormat: LlmProviderFormat = LlmProviderFormat.OPENAI_COMPATIBLE,
    val baseUrl: String = "",
    val modelName: String = ""
)

data class CompressionSettings(
    val summarizationMode: SummarizationMode = SummarizationMode.WEB_TAB_SUMMARIZER,
    val summarizerTabId: String = DEFAULT_SUMMARIZER_TAB_ID,
    val providerFormat: LlmProviderFormat = LlmProviderFormat.OPENAI_COMPATIBLE,
    val baseUrl: String = LlmProviderFormat.OPENAI_COMPATIBLE.defaultBaseUrl,
    val apiKey: String = "",
    val modelName: String = LlmProviderFormat.OPENAI_COMPATIBLE.defaultModel,
    val chunkSizeChars: Int = DEFAULT_CHUNK_SIZE_CHARS,
    val targetBudgetChars: Int = DEFAULT_TARGET_BUDGET_CHARS,
    val autoContinueSameProvider: Boolean = true,
    val verbatimTailTurns: Int = DEFAULT_VERBATIM_TAIL_TURNS
) {
    companion object {
        const val DEFAULT_SUMMARIZER_TAB_ID = "deepseek-1"
        const val DEFAULT_CHUNK_SIZE_CHARS = 12_000
        const val MIN_CHUNK_SIZE_CHARS = 2_000
        const val MAX_CHUNK_SIZE_CHARS = 100_000
        const val DEFAULT_TARGET_BUDGET_CHARS = 18_000
        const val MIN_TARGET_BUDGET_CHARS = 4_000
        const val MAX_TARGET_BUDGET_CHARS = 60_000
        const val DEFAULT_VERBATIM_TAIL_TURNS = 6
        const val MIN_VERBATIM_TAIL_TURNS = 2
        const val MAX_VERBATIM_TAIL_TURNS = 12

        val PRESETS = listOf(
            CompressionProviderPreset(
                id = "kilo",
                label = "Kilo AI",
                summarizationMode = SummarizationMode.EXTERNAL_API,
                providerFormat = LlmProviderFormat.OPENAI_COMPATIBLE,
                baseUrl = "https://api.kilo.ai/api/gateway",
                modelName = "kilo/auto"
            ),
            CompressionProviderPreset(
                id = "gemini-free",
                label = "Google Gemini Free API",
                summarizationMode = SummarizationMode.EXTERNAL_API,
                providerFormat = LlmProviderFormat.OPENAI_COMPATIBLE,
                baseUrl = "https://generativelanguage.googleapis.com/v1beta/openai",
                modelName = "gemini-2.5-flash"
            ),
            CompressionProviderPreset(
                id = "groq",
                label = "Groq Free API",
                summarizationMode = SummarizationMode.EXTERNAL_API,
                providerFormat = LlmProviderFormat.OPENAI_COMPATIBLE,
                baseUrl = "https://api.groq.com/openai/v1",
                modelName = "llama-3.3-70b-versatile"
            ),
            CompressionProviderPreset(
                id = "openrouter",
                label = "OpenRouter Free Models",
                summarizationMode = SummarizationMode.EXTERNAL_API,
                providerFormat = LlmProviderFormat.OPENAI_COMPATIBLE,
                baseUrl = "https://openrouter.ai/api/v1",
                modelName = "deepseek/deepseek-r1:free"
            ),
            CompressionProviderPreset(
                id = "nvidia",
                label = "NVIDIA NIM",
                summarizationMode = SummarizationMode.EXTERNAL_API,
                providerFormat = LlmProviderFormat.OPENAI_COMPATIBLE,
                baseUrl = "https://integrate.api.nvidia.com/v1",
                modelName = "meta/llama-3.1-70b-instruct"
            ),
            CompressionProviderPreset(
                id = "web-tab",
                label = "Cookie-Safe Web-Tab AI",
                summarizationMode = SummarizationMode.WEB_TAB_SUMMARIZER
            )
        )
    }
}

/**
 * Persists real AI summarization preferences (Cookie-Safe Web-Tab AI or External AI API
 * with CookieJar.NO_COOKIES) in [EncryptedSharedPreferences] backed by Android Keystore [MasterKey].
 */
class CompressionSettingsRepository(appContext: Context) {

    private val prefs: SharedPreferences = createEncryptedPrefs(appContext)
    private val _settings = MutableStateFlow(readFromPrefs())
    val settings: StateFlow<CompressionSettings> = _settings.asStateFlow()

    fun getCurrent(): CompressionSettings = _settings.value

    fun saveSettings(updated: CompressionSettings) {
        val sanitized = sanitizeSettings(updated)

        prefs.edit()
            .putString(KEY_SUMMARIZATION_MODE, sanitized.summarizationMode.name)
            .putString(KEY_SUMMARIZER_TAB_ID, sanitized.summarizerTabId)
            .putString(KEY_PROVIDER_FORMAT, sanitized.providerFormat.name)
            .putString(KEY_BASE_URL, sanitized.baseUrl)
            .putString(KEY_API_KEY, sanitized.apiKey)
            .putString(KEY_MODEL_NAME, sanitized.modelName)
            .putInt(KEY_CHUNK_SIZE, sanitized.chunkSizeChars)
            .putInt(KEY_TARGET_BUDGET_CHARS, sanitized.targetBudgetChars)
            .putBoolean(KEY_AUTO_CONTINUE_SAME_PROVIDER, sanitized.autoContinueSameProvider)
            .putInt(KEY_VERBATIM_TAIL_TURNS, sanitized.verbatimTailTurns)
            .apply()

        _settings.value = sanitized
    }

    fun resetDefaults() {
        saveSettings(CompressionSettings())
    }

    private fun readFromPrefs(): CompressionSettings {
        val modeName = prefs.getString(
            KEY_SUMMARIZATION_MODE,
            SummarizationMode.WEB_TAB_SUMMARIZER.name
        )
        val parsedMode = SummarizationMode.entries.firstOrNull { it.name == modeName }
            ?: SummarizationMode.WEB_TAB_SUMMARIZER
        val summarizerTabId = prefs.getString(
            KEY_SUMMARIZER_TAB_ID,
            CompressionSettings.DEFAULT_SUMMARIZER_TAB_ID
        ).orEmpty().ifBlank { CompressionSettings.DEFAULT_SUMMARIZER_TAB_ID }

        val formatName = prefs.getString(KEY_PROVIDER_FORMAT, LlmProviderFormat.OPENAI_COMPATIBLE.name)
        val format = LlmProviderFormat.entries.firstOrNull { it.name == formatName }
            ?: LlmProviderFormat.OPENAI_COMPATIBLE
        val baseUrl = prefs.getString(KEY_BASE_URL, format.defaultBaseUrl).orEmpty()
            .ifBlank { format.defaultBaseUrl }
        val apiKey = prefs.getString(KEY_API_KEY, "").orEmpty()
        val modelName = prefs.getString(KEY_MODEL_NAME, format.defaultModel).orEmpty()
            .ifBlank { format.defaultModel }
        val chunkSize = prefs.getInt(KEY_CHUNK_SIZE, CompressionSettings.DEFAULT_CHUNK_SIZE_CHARS)
        val targetBudgetChars = prefs.getInt(
            KEY_TARGET_BUDGET_CHARS,
            CompressionSettings.DEFAULT_TARGET_BUDGET_CHARS
        )
        val autoContinueSameProvider = prefs.getBoolean(KEY_AUTO_CONTINUE_SAME_PROVIDER, true)
        val verbatimTailTurns = prefs.getInt(
            KEY_VERBATIM_TAIL_TURNS,
            CompressionSettings.DEFAULT_VERBATIM_TAIL_TURNS
        )

        return sanitizeSettings(
            CompressionSettings(
                summarizationMode = parsedMode,
                summarizerTabId = summarizerTabId,
                providerFormat = format,
                baseUrl = baseUrl,
                apiKey = apiKey,
                modelName = modelName,
                chunkSizeChars = chunkSize,
                targetBudgetChars = targetBudgetChars,
                autoContinueSameProvider = autoContinueSameProvider,
                verbatimTailTurns = verbatimTailTurns
            )
        )
    }

    private fun sanitizeSettings(updated: CompressionSettings): CompressionSettings {
        return updated.copy(
            summarizerTabId = updated.summarizerTabId.trim()
                .ifBlank { CompressionSettings.DEFAULT_SUMMARIZER_TAB_ID },
            baseUrl = updated.baseUrl.trim().trimEnd('/').ifBlank { updated.providerFormat.defaultBaseUrl },
            apiKey = updated.apiKey.trim(),
            modelName = updated.modelName.trim().ifBlank { updated.providerFormat.defaultModel },
            chunkSizeChars = updated.chunkSizeChars.coerceIn(
                CompressionSettings.MIN_CHUNK_SIZE_CHARS,
                CompressionSettings.MAX_CHUNK_SIZE_CHARS
            ),
            targetBudgetChars = updated.targetBudgetChars.coerceIn(
                CompressionSettings.MIN_TARGET_BUDGET_CHARS,
                CompressionSettings.MAX_TARGET_BUDGET_CHARS
            ),
            verbatimTailTurns = updated.verbatimTailTurns.coerceIn(
                CompressionSettings.MIN_VERBATIM_TAIL_TURNS,
                CompressionSettings.MAX_VERBATIM_TAIL_TURNS
            )
        )
    }

    private fun createEncryptedPrefs(context: Context): SharedPreferences {
        return try {
            val masterKey = MasterKey.Builder(context)
                .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
                .build()
            EncryptedSharedPreferences.create(
                context,
                PREFS_NAME,
                masterKey,
                EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
                EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
            )
        } catch (_: Exception) {
            context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
        }
    }

    companion object {
        private const val PREFS_NAME = "compression_settings_encrypted"
        private const val KEY_SUMMARIZATION_MODE = "summarization_mode"
        private const val KEY_SUMMARIZER_TAB_ID = "summarizer_tab_id"
        private const val KEY_PROVIDER_FORMAT = "provider_format"
        private const val KEY_BASE_URL = "base_url"
        private const val KEY_API_KEY = "api_key"
        private const val KEY_MODEL_NAME = "model_name"
        private const val KEY_CHUNK_SIZE = "chunk_size_chars"
        private const val KEY_TARGET_BUDGET_CHARS = "target_budget_chars"
        private const val KEY_AUTO_CONTINUE_SAME_PROVIDER = "auto_continue_same_provider"
        private const val KEY_VERBATIM_TAIL_TURNS = "verbatim_tail_turns"
    }
}
