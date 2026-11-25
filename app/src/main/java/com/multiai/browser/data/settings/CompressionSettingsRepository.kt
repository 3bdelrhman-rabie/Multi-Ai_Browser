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
        displayName = "Web-Tab Summarizer",
        description = "Uses a free logged-in web tab (DeepSeek or Gemini) in the background via evaluateJavascript—zero API keys or proxies required."
    ),
    LOCAL_DETERMINISTIC(
        displayName = "Instant Local (Offline)",
        description = "Pure offline Kotlin parser preserving 100% of code blocks, file paths, all user prompts, and the final 4 assistant responses in <50ms."
    ),
    EXTERNAL_API(
        displayName = "External API",
        description = "Optional OpenAI-compatible gateway or Google Gemini REST endpoint."
    )
}

enum class LlmProviderFormat(
    val displayName: String,
    val defaultBaseUrl: String,
    val defaultModel: String
) {
    OPENAI_COMPATIBLE(
        displayName = "OpenAI-Compatible",
        defaultBaseUrl = "http://127.0.0.1:8080/v1",
        defaultModel = "gemini-2.5-flash"
    ),
    GEMINI_REST(
        displayName = "Google Gemini REST API",
        defaultBaseUrl = "https://generativelanguage.googleapis.com",
        defaultModel = "gemini-2.5-flash"
    )
}

data class CompressionSettings(
    val summarizationMode: SummarizationMode = SummarizationMode.WEB_TAB_SUMMARIZER,
    val summarizerTabId: String = DEFAULT_SUMMARIZER_TAB_ID,
    val providerFormat: LlmProviderFormat = LlmProviderFormat.GEMINI_REST,
    val baseUrl: String = LlmProviderFormat.GEMINI_REST.defaultBaseUrl,
    val apiKey: String = "",
    val modelName: String = "gemini-2.5-flash",
    val chunkSizeChars: Int = DEFAULT_CHUNK_SIZE_CHARS
) {
    companion object {
        const val DEFAULT_SUMMARIZER_TAB_ID = "deepseek-1"
        const val DEFAULT_CHUNK_SIZE_CHARS = 12_000
        const val MIN_CHUNK_SIZE_CHARS = 2_000
        const val MAX_CHUNK_SIZE_CHARS = 100_000
    }
}

/**
 * Persists zero-dependency summarization preferences (Web-Tab Summarizer, Instant Local Offline,
 * or optional External API) in [EncryptedSharedPreferences] backed by Android Keystore [MasterKey].
 */
class CompressionSettingsRepository(appContext: Context) {

    private val prefs: SharedPreferences = createEncryptedPrefs(appContext)
    private val _settings = MutableStateFlow(readFromPrefs())
    val settings: StateFlow<CompressionSettings> = _settings.asStateFlow()

    fun getCurrent(): CompressionSettings = _settings.value

    fun saveSettings(updated: CompressionSettings) {
        val sanitized = updated.copy(
            summarizerTabId = updated.summarizerTabId.trim()
                .ifBlank { CompressionSettings.DEFAULT_SUMMARIZER_TAB_ID },
            baseUrl = updated.baseUrl.trim().trimEnd('/'),
            apiKey = updated.apiKey.trim(),
            modelName = updated.modelName.trim().ifBlank { "gemini-2.5-flash" },
            chunkSizeChars = updated.chunkSizeChars.coerceIn(
                CompressionSettings.MIN_CHUNK_SIZE_CHARS,
                CompressionSettings.MAX_CHUNK_SIZE_CHARS
            )
        )

        prefs.edit()
            .putString(KEY_SUMMARIZATION_MODE, sanitized.summarizationMode.name)
            .putString(KEY_SUMMARIZER_TAB_ID, sanitized.summarizerTabId)
            .putString(KEY_PROVIDER_FORMAT, sanitized.providerFormat.name)
            .putString(KEY_BASE_URL, sanitized.baseUrl)
            .putString(KEY_API_KEY, sanitized.apiKey)
            .putString(KEY_MODEL_NAME, sanitized.modelName)
            .putInt(KEY_CHUNK_SIZE, sanitized.chunkSizeChars)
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
        val summarizationMode = SummarizationMode.entries.firstOrNull { it.name == modeName }
            ?: SummarizationMode.WEB_TAB_SUMMARIZER
        val summarizerTabId = prefs.getString(
            KEY_SUMMARIZER_TAB_ID,
            CompressionSettings.DEFAULT_SUMMARIZER_TAB_ID
        ).orEmpty().ifBlank { CompressionSettings.DEFAULT_SUMMARIZER_TAB_ID }

        val formatName = prefs.getString(KEY_PROVIDER_FORMAT, LlmProviderFormat.GEMINI_REST.name)
        val format = LlmProviderFormat.entries.firstOrNull { it.name == formatName }
            ?: LlmProviderFormat.GEMINI_REST
        val baseUrl = prefs.getString(KEY_BASE_URL, format.defaultBaseUrl).orEmpty()
            .ifBlank { format.defaultBaseUrl }
        val apiKey = prefs.getString(KEY_API_KEY, "").orEmpty()
        val modelName = prefs.getString(KEY_MODEL_NAME, format.defaultModel).orEmpty()
            .ifBlank { "gemini-2.5-flash" }
        val chunkSize = prefs.getInt(KEY_CHUNK_SIZE, CompressionSettings.DEFAULT_CHUNK_SIZE_CHARS)
            .coerceIn(
                CompressionSettings.MIN_CHUNK_SIZE_CHARS,
                CompressionSettings.MAX_CHUNK_SIZE_CHARS
            )

        return CompressionSettings(
            summarizationMode = summarizationMode,
            summarizerTabId = summarizerTabId,
            providerFormat = format,
            baseUrl = baseUrl,
            apiKey = apiKey,
            modelName = modelName,
            chunkSizeChars = chunkSize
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
    }
}
