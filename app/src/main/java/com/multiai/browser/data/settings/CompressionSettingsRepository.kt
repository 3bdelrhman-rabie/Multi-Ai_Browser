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
        displayName = "Operit Local Fallback (Zero Cookies)",
        description = "Hidden background WebView tab hijacking is disabled to prevent CookieManager conflicts; routes cleanly to the Operit-Style Smart Local Compactor."
    ),
    LOCAL_DETERMINISTIC(
        displayName = "Operit Smart Local (Offline · Default)",
        description = "Operit-style two-tier compaction: structural summary of older turns + verbatim last-6-turns tail. Zero API keys, zero cookies, <50ms."
    ),
    EXTERNAL_API(
        displayName = "External API (No Cookies)",
        description = "Optional OpenAI-compatible or Gemini REST endpoint isolated with CookieJar.NO_COOKIES (never touches WebView session cookies)."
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
    val summarizationMode: SummarizationMode = SummarizationMode.LOCAL_DETERMINISTIC,
    val summarizerTabId: String = DEFAULT_SUMMARIZER_TAB_ID,
    val providerFormat: LlmProviderFormat = LlmProviderFormat.GEMINI_REST,
    val baseUrl: String = LlmProviderFormat.GEMINI_REST.defaultBaseUrl,
    val apiKey: String = "",
    val modelName: String = "gemini-2.5-flash",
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
    }
}

/**
 * Persists zero-cookie summarization preferences (Operit Smart Local Offline default,
 * or optional External API with CookieJar.NO_COOKIES) in [EncryptedSharedPreferences]
 * backed by Android Keystore [MasterKey].
 */
class CompressionSettingsRepository(appContext: Context) {

    private val prefs: SharedPreferences = createEncryptedPrefs(appContext)
    private val _settings = MutableStateFlow(readFromPrefs())
    val settings: StateFlow<CompressionSettings> = _settings.asStateFlow()

    fun getCurrent(): CompressionSettings = _settings.value

    fun saveSettings(updated: CompressionSettings) {
        val effectiveMode = if (updated.summarizationMode == SummarizationMode.WEB_TAB_SUMMARIZER) {
            SummarizationMode.LOCAL_DETERMINISTIC
        } else {
            updated.summarizationMode
        }
        val sanitized = updated.copy(
            summarizationMode = effectiveMode,
            summarizerTabId = updated.summarizerTabId.trim()
                .ifBlank { CompressionSettings.DEFAULT_SUMMARIZER_TAB_ID },
            baseUrl = updated.baseUrl.trim().trimEnd('/'),
            apiKey = updated.apiKey.trim(),
            modelName = updated.modelName.trim().ifBlank { "gemini-2.5-flash" },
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
            SummarizationMode.LOCAL_DETERMINISTIC.name
        )
        val parsedMode = SummarizationMode.entries.firstOrNull { it.name == modeName }
            ?: SummarizationMode.LOCAL_DETERMINISTIC
        val summarizationMode = if (parsedMode == SummarizationMode.WEB_TAB_SUMMARIZER) {
            SummarizationMode.LOCAL_DETERMINISTIC
        } else {
            parsedMode
        }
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
        val targetBudgetChars = prefs.getInt(
            KEY_TARGET_BUDGET_CHARS,
            CompressionSettings.DEFAULT_TARGET_BUDGET_CHARS
        ).coerceIn(
            CompressionSettings.MIN_TARGET_BUDGET_CHARS,
            CompressionSettings.MAX_TARGET_BUDGET_CHARS
        )
        val autoContinueSameProvider = prefs.getBoolean(KEY_AUTO_CONTINUE_SAME_PROVIDER, true)
        val verbatimTailTurns = prefs.getInt(
            KEY_VERBATIM_TAIL_TURNS,
            CompressionSettings.DEFAULT_VERBATIM_TAIL_TURNS
        ).coerceIn(
            CompressionSettings.MIN_VERBATIM_TAIL_TURNS,
            CompressionSettings.MAX_VERBATIM_TAIL_TURNS
        )

        return CompressionSettings(
            summarizationMode = summarizationMode,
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
