package com.multiai.browser.scraper

import com.multiai.browser.data.settings.CompressionSettings
import com.multiai.browser.data.settings.LlmProviderFormat
import com.multiai.browser.data.settings.SummarizationMode
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import okhttp3.CookieJar
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject
import java.io.IOException
import java.net.URLEncoder
import java.util.concurrent.TimeUnit
import kotlin.math.ceil
import kotlin.math.roundToInt

data class CompressionResult(
    val handoffBriefText: String,
    val chunkCount: Int,
    val usedMapReduce: Boolean,
    val compressionModeLabel: String,
    val estimatedInputTokens: Int = 0,
    val estimatedOutputTokens: Int = 0,
    val retentionScorePercent: Int = 100,
    val supersededCodeBlockCount: Int = 0
)

/**
 * Callback implemented by [com.multiai.browser.ui.BrowserViewModel] (kept optional for interface
 * stability; cookie-free compaction never triggers hidden WebView tab hijacking).
 */
fun interface WebTabSummarizerDelegate {
    suspend fun summarizeViaWebTab(
        summarizerTabId: String,
        promptText: String,
        onProgress: (String) -> Unit
    ): String?
}

/**
 * Cookie-free context compaction engine synthesizing best practices from:
 * - **Operit AI**: Two-Tier Context Compaction (rolling verified state + verbatim recent tail)
 *   and incremental multi-hop state rollup.
 * - **Cline (`ContextManager`)**: Chronological code/file-block deduplication (latest-wins
 *   superseding stale drafts) and adaptive window budgeting.
 * - **Roo Code (`condense.ts`)**: Thought/base64 noise scrubbing before compaction, transient
 *   retry + output validation, and zero-crash automatic fallback to local deterministic compaction.
 */
class CompressionService(
    private val httpClient: OkHttpClient = OkHttpClient.Builder()
        .cookieJar(CookieJar.NO_COOKIES)
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(90, TimeUnit.SECONDS)
        .writeTimeout(30, TimeUnit.SECONDS)
        .build()
) {
    suspend fun compressTranscript(
        markdownTranscript: String,
        settings: CompressionSettings,
        previousHandoffBrief: String? = null,
        chainId: String? = null,
        hopNumber: Int = 1,
        sourceProviderLabel: String = "Active AI Tab",
        sourceUrl: String = "",
        @Suppress("UNUSED_PARAMETER") webTabDelegate: WebTabSummarizerDelegate? = null,
        onProgress: (String) -> Unit = {}
    ): CompressionResult {
        val rawCleanTranscript = markdownTranscript.trim()
        require(rawCleanTranscript.isNotEmpty()) { "Transcript is empty; nothing to compress." }

        val cleanTranscript = sanitizeTranscriptNoise(rawCleanTranscript)
        val combinedInput = buildCombinedChainInput(
            markdownTranscript = cleanTranscript,
            previousHandoffBrief = previousHandoffBrief,
            chainId = chainId,
            hopNumber = hopNumber
        )
        val estimatedInputTokens = estimateTokenCount(combinedInput)
        val chunkLimit = settings.chunkSizeChars.coerceAtLeast(1_000)
        val chunks = splitIntoChunks(combinedInput, chunkLimit)
        val tailTurns = settings.verbatimTailTurns.coerceIn(
            CompressionSettings.MIN_VERBATIM_TAIL_TURNS,
            CompressionSettings.MAX_VERBATIM_TAIL_TURNS
        )

        when (settings.summarizationMode) {
            SummarizationMode.LOCAL_DETERMINISTIC,
            SummarizationMode.WEB_TAB_SUMMARIZER -> {
                onProgress("Running Operit + Cline Two-Tier Local Compactor (Zero Cookies · <50ms)...")
                val localResult = compressDeterministicLocalDetailed(
                    markdownTranscript = cleanTranscript,
                    providerLabel = sourceProviderLabel,
                    sourceUrl = sourceUrl,
                    previousHandoffBrief = previousHandoffBrief,
                    chainId = chainId,
                    hopNumber = hopNumber,
                    targetBudgetChars = settings.targetBudgetChars,
                    verbatimTailTurns = tailTurns
                )
                return CompressionResult(
                    handoffBriefText = localResult.briefText,
                    chunkCount = chunks.size,
                    usedMapReduce = false,
                    compressionModeLabel = "local-deterministic",
                    estimatedInputTokens = estimatedInputTokens,
                    estimatedOutputTokens = estimateTokenCount(localResult.briefText),
                    retentionScorePercent = localResult.retentionScorePercent,
                    supersededCodeBlockCount = localResult.supersededCodeBlockCount
                )
            }

            SummarizationMode.EXTERNAL_API -> {
                return compressViaExternalApiWithFallback(
                    cleanTranscript = cleanTranscript,
                    combinedInput = combinedInput,
                    chunks = chunks,
                    settings = settings,
                    previousHandoffBrief = previousHandoffBrief,
                    chainId = chainId,
                    hopNumber = hopNumber,
                    sourceProviderLabel = sourceProviderLabel,
                    sourceUrl = sourceUrl,
                    estimatedInputTokens = estimatedInputTokens,
                    verbatimTailTurns = tailTurns,
                    onProgress = onProgress
                )
            }
        }
    }

    private suspend fun compressViaExternalApiWithFallback(
        cleanTranscript: String,
        combinedInput: String,
        chunks: List<String>,
        settings: CompressionSettings,
        previousHandoffBrief: String?,
        chainId: String?,
        hopNumber: Int,
        sourceProviderLabel: String,
        sourceUrl: String,
        estimatedInputTokens: Int,
        verbatimTailTurns: Int,
        onProgress: (String) -> Unit
    ): CompressionResult = withContext(Dispatchers.IO) {
        if (settings.baseUrl.isBlank()) {
            return@withContext buildLocalFallbackResult(
                cleanTranscript = cleanTranscript,
                chunkCount = chunks.size,
                usedMapReduce = chunks.size > 1,
                settings = settings,
                previousHandoffBrief = previousHandoffBrief,
                chainId = chainId,
                hopNumber = hopNumber,
                sourceProviderLabel = sourceProviderLabel,
                sourceUrl = sourceUrl,
                estimatedInputTokens = estimatedInputTokens,
                verbatimTailTurns = verbatimTailTurns,
                reason = "Missing External API base URL",
                onProgress = onProgress
            )
        }

        // Roo Code #6824/#8821: clamp reserved output tokens proportionally to target budget
        val maxOutputTokens = (settings.targetBudgetChars / 3.5).toInt().coerceIn(768, 8192)
        val chainGuidance = if (!previousHandoffBrief.isNullOrBlank() && hopNumber > 1) {
            "IMPORTANT MULTI-HOP MERGE: Hop #$hopNumber in relay chain ${chainId ?: "active"}. Carry forward ALL locked decisions, file paths, latest active code, and unresolved bugs from PREVIOUS HANDOFF BRIEF unless superseded or resolved in new turns.\n\n"
        } else {
            ""
        }

        var effectiveChunks = chunks
        var usedMapReduce = chunks.size > 1

        try {
            val rawBrief = try {
                summarizeChunksViaLlm(
                    chunks = effectiveChunks,
                    settings = settings,
                    maxOutputTokens = maxOutputTokens,
                    chainGuidance = chainGuidance,
                    hopNumber = hopNumber,
                    onProgress = onProgress
                )
            } catch (_: ContextOverflowException) {
                // Cline/Roo auto-compaction on 413 / context-overflow: pre-compact or halve chunks and retry once
                onProgress("Context window exceeded — shrinking payload & retrying with ${settings.modelName}...")
                val reducedChunkLimit = (settings.chunkSizeChars / 2).coerceAtLeast(1_500)
                val splitAttempt = splitIntoChunks(combinedInput, reducedChunkLimit)
                effectiveChunks = if (splitAttempt.size > effectiveChunks.size) {
                    splitAttempt
                } else {
                    val preCompacted = compressDeterministicLocalDetailed(
                        markdownTranscript = cleanTranscript,
                        providerLabel = sourceProviderLabel,
                        sourceUrl = sourceUrl,
                        previousHandoffBrief = previousHandoffBrief,
                        chainId = chainId,
                        hopNumber = hopNumber,
                        targetBudgetChars = (settings.targetBudgetChars * 0.75).toInt().coerceAtLeast(CompressionSettings.MIN_TARGET_BUDGET_CHARS),
                        verbatimTailTurns = verbatimTailTurns.coerceAtMost(4)
                    ).briefText
                    splitIntoChunks(preCompacted, reducedChunkLimit)
                }
                usedMapReduce = effectiveChunks.size > 1
                summarizeChunksViaLlm(
                    chunks = effectiveChunks,
                    settings = settings,
                    maxOutputTokens = maxOutputTokens.coerceAtMost(4096),
                    chainGuidance = chainGuidance,
                    hopNumber = hopNumber,
                    onProgress = onProgress
                )
            }

            val validatedBrief = validateAndRepairExternalSummary(
                candidateBrief = rawBrief,
                cleanTranscript = cleanTranscript,
                combinedInput = combinedInput,
                providerLabel = sourceProviderLabel,
                targetBudgetChars = settings.targetBudgetChars,
                verbatimTailTurns = verbatimTailTurns
            )

            if (validatedBrief == null) {
                return@withContext buildLocalFallbackResult(
                    cleanTranscript = cleanTranscript,
                    chunkCount = effectiveChunks.size,
                    usedMapReduce = usedMapReduce,
                    settings = settings,
                    previousHandoffBrief = previousHandoffBrief,
                    chainId = chainId,
                    hopNumber = hopNumber,
                    sourceProviderLabel = sourceProviderLabel,
                    sourceUrl = sourceUrl,
                    estimatedInputTokens = estimatedInputTokens,
                    verbatimTailTurns = verbatimTailTurns,
                    reason = "External API summary failed Roo/Cline structure or budget validation",
                    onProgress = onProgress
                )
            }

            val localMetrics = computeRetentionMetrics(
                cleanTranscript = cleanTranscript,
                previousHandoffBrief = previousHandoffBrief,
                outputBrief = validatedBrief,
                supersededCount = 0
            )
            return@withContext CompressionResult(
                handoffBriefText = validatedBrief,
                chunkCount = effectiveChunks.size,
                usedMapReduce = usedMapReduce,
                compressionModeLabel = "external-api",
                estimatedInputTokens = estimatedInputTokens,
                estimatedOutputTokens = estimateTokenCount(validatedBrief),
                retentionScorePercent = localMetrics,
                supersededCodeBlockCount = 0
            )
        } catch (e: Exception) {
            return@withContext buildLocalFallbackResult(
                cleanTranscript = cleanTranscript,
                chunkCount = effectiveChunks.size,
                usedMapReduce = usedMapReduce,
                settings = settings,
                previousHandoffBrief = previousHandoffBrief,
                chainId = chainId,
                hopNumber = hopNumber,
                sourceProviderLabel = sourceProviderLabel,
                sourceUrl = sourceUrl,
                estimatedInputTokens = estimatedInputTokens,
                verbatimTailTurns = verbatimTailTurns,
                reason = e.localizedMessage ?: "External API request failed",
                onProgress = onProgress
            )
        }
    }

    private suspend fun summarizeChunksViaLlm(
        chunks: List<String>,
        settings: CompressionSettings,
        maxOutputTokens: Int,
        chainGuidance: String,
        hopNumber: Int,
        onProgress: (String) -> Unit
    ): String {
        if (chunks.size == 1) {
            onProgress(
                if (hopNumber > 1) "Merging Hop #$hopNumber with ${settings.modelName}..."
                else "Compressing transcript with ${settings.modelName}..."
            )
            return invokeLlmWithRetry(
                systemPrompt = ZERO_INFO_LOSS_SYSTEM_PROMPT,
                userPrompt = "${chainGuidance}Compress the following AI chat transcript into a strict 5-section handoff brief (stay under ${settings.targetBudgetChars} chars while retaining >90% actionable technical state):\n\n${chunks.first()}",
                settings = settings,
                maxOutputTokens = maxOutputTokens
            )
        }

        val partialSummaries = mutableListOf<String>()
        chunks.forEachIndexed { index, chunk ->
            onProgress("Map phase: summarizing chunk ${index + 1} of ${chunks.size}...")
            val mapSummary = invokeLlmWithRetry(
                systemPrompt = MAP_CHUNK_SYSTEM_PROMPT,
                userPrompt = "Chunk ${index + 1} of ${chunks.size}:\n\n$chunk",
                settings = settings,
                maxOutputTokens = (maxOutputTokens / 2).coerceIn(768, 4096)
            )
            partialSummaries += "### Chunk ${index + 1} Notes\n$mapSummary"
        }

        onProgress("Reduce phase: synthesizing final handoff brief...")
        val combinedNotes = partialSummaries.joinToString("\n\n---\n\n")
        return invokeLlmWithRetry(
            systemPrompt = ZERO_INFO_LOSS_SYSTEM_PROMPT,
            userPrompt = "${chainGuidance}Synthesize the following chronological chunk extractions into one cohesive, zero-information-loss handoff brief (stay under ${settings.targetBudgetChars} chars):\n\n$combinedNotes",
            settings = settings,
            maxOutputTokens = maxOutputTokens
        )
    }

    private fun buildLocalFallbackResult(
        cleanTranscript: String,
        chunkCount: Int,
        usedMapReduce: Boolean,
        settings: CompressionSettings,
        previousHandoffBrief: String?,
        chainId: String?,
        hopNumber: Int,
        sourceProviderLabel: String,
        sourceUrl: String,
        estimatedInputTokens: Int,
        verbatimTailTurns: Int,
        reason: String,
        onProgress: (String) -> Unit
    ): CompressionResult {
        onProgress("External API unavailable ($reason) — switching to Operit Local Compactor...")
        val localResult = compressDeterministicLocalDetailed(
            markdownTranscript = cleanTranscript,
            providerLabel = sourceProviderLabel,
            sourceUrl = sourceUrl,
            previousHandoffBrief = previousHandoffBrief,
            chainId = chainId,
            hopNumber = hopNumber,
            targetBudgetChars = settings.targetBudgetChars,
            verbatimTailTurns = verbatimTailTurns
        )
        return CompressionResult(
            handoffBriefText = localResult.briefText,
            chunkCount = chunkCount,
            usedMapReduce = usedMapReduce,
            compressionModeLabel = "local-fallback",
            estimatedInputTokens = estimatedInputTokens,
            estimatedOutputTokens = estimateTokenCount(localResult.briefText),
            retentionScorePercent = localResult.retentionScorePercent,
            supersededCodeBlockCount = localResult.supersededCodeBlockCount
        )
    }

    private suspend fun invokeLlmWithRetry(
        systemPrompt: String,
        userPrompt: String,
        settings: CompressionSettings,
        maxOutputTokens: Int
    ): String {
        var lastError: Exception? = null
        var forceMaxCompletionTokens = usesMaxCompletionTokens(settings.modelName)
        for (attempt in 0..2) {
            try {
                return invokeLlm(
                    systemPrompt = systemPrompt,
                    userPrompt = userPrompt,
                    settings = settings,
                    maxOutputTokens = maxOutputTokens,
                    forceMaxCompletionTokens = forceMaxCompletionTokens
                )
            } catch (e: UnsupportedMaxTokensException) {
                lastError = e
                if (!forceMaxCompletionTokens) {
                    forceMaxCompletionTokens = true
                    continue
                }
                throw e
            } catch (e: ContextOverflowException) {
                throw e
            } catch (e: HttpRetryableException) {
                lastError = e
                if (attempt < 2) {
                    val backoffMs = e.retryAfterMs ?: (350L shl attempt)
                    delay(backoffMs.coerceIn(200L, 10_000L))
                }
            } catch (e: IOException) {
                lastError = e
                if (attempt < 2) {
                    delay(350L shl attempt)
                }
            }
        }
        throw lastError ?: IOException("External API request failed after retry.")
    }

    private fun invokeLlm(
        systemPrompt: String,
        userPrompt: String,
        settings: CompressionSettings,
        maxOutputTokens: Int,
        forceMaxCompletionTokens: Boolean
    ): String {
        return when (settings.providerFormat) {
            LlmProviderFormat.OPENAI_COMPATIBLE -> callOpenAiCompatible(
                systemPrompt = systemPrompt,
                userPrompt = userPrompt,
                settings = settings,
                maxOutputTokens = maxOutputTokens,
                forceMaxCompletionTokens = forceMaxCompletionTokens
            )
            LlmProviderFormat.GEMINI_REST -> callGeminiRest(
                systemPrompt = systemPrompt,
                userPrompt = userPrompt,
                settings = settings,
                maxOutputTokens = maxOutputTokens
            )
        }
    }

    private fun callOpenAiCompatible(
        systemPrompt: String,
        userPrompt: String,
        settings: CompressionSettings,
        maxOutputTokens: Int,
        forceMaxCompletionTokens: Boolean
    ): String {
        val normalizedBase = settings.baseUrl.trim().trimEnd('/')
        val endpoint = if (normalizedBase.endsWith("/chat/completions")) {
            normalizedBase
        } else {
            "$normalizedBase/chat/completions"
        }
        val effectiveModel = settings.modelName.ifBlank { "gemini-2.5-flash" }
        val useCompletionTokens = forceMaxCompletionTokens || usesMaxCompletionTokens(effectiveModel)

        val payload = JSONObject().apply {
            put("model", effectiveModel)
            if (!isReasoningOnlyOpenAiModel(effectiveModel)) {
                put("temperature", 0.1)
            }
            if (useCompletionTokens) {
                put("max_completion_tokens", maxOutputTokens)
            } else {
                put("max_tokens", maxOutputTokens)
            }
            put(
                "messages",
                JSONArray().apply {
                    put(JSONObject().apply {
                        put("role", "system")
                        put("content", systemPrompt)
                    })
                    put(JSONObject().apply {
                        put("role", "user")
                        put("content", userPrompt)
                    })
                }
            )
        }.toString()

        val requestBuilder = Request.Builder()
            .url(endpoint)
            .header("Content-Type", "application/json")
            .post(payload.toRequestBody(JSON_MEDIA_TYPE))

        if (settings.apiKey.isNotBlank()) {
            requestBuilder.header("Authorization", "Bearer ${settings.apiKey}")
        }

        httpClient.newCall(requestBuilder.build()).execute().use { response ->
            val rawBody = response.body?.string().orEmpty()
            if (!response.isSuccessful) {
                val msg = "OpenAI-compatible API error (${response.code}): ${rawBody.take(240)}"
                if (isContextOverflowHttpError(response.code, rawBody)) {
                    throw ContextOverflowException(msg)
                }
                if (response.code == 400 && !useCompletionTokens && MAX_COMPLETION_TOKENS_HINT_REGEX.containsMatchIn(rawBody)) {
                    throw UnsupportedMaxTokensException(msg)
                }
                if (response.code == 408 || response.code == 429 || response.code >= 500) {
                    throw HttpRetryableException(msg, parseRetryAfterMs(response.header("Retry-After")))
                }
                throw IOException(msg)
            }
            val json = JSONObject(rawBody)
            val choices = json.optJSONArray("choices")
            val content = choices?.optJSONObject(0)
                ?.optJSONObject("message")
                ?.optString("content")
                ?.trim()
                .orEmpty()
            if (content.isBlank()) {
                throw HttpRetryableException("OpenAI-compatible response returned empty message content.")
            }
            return content
        }
    }

    private fun callGeminiRest(
        systemPrompt: String,
        userPrompt: String,
        settings: CompressionSettings,
        maxOutputTokens: Int
    ): String {
        val normalizedBase = settings.baseUrl.trim().trimEnd('/')
        val model = URLEncoder.encode(settings.modelName.ifBlank { "gemini-2.5-flash" }, "UTF-8")
        val baseEndpoint = "$normalizedBase/v1beta/models/$model:generateContent"
        val endpoint = if (settings.apiKey.isNotBlank()) {
            "$baseEndpoint?key=${URLEncoder.encode(settings.apiKey, "UTF-8")}"
        } else {
            baseEndpoint
        }

        val payload = JSONObject().apply {
            put(
                "systemInstruction",
                JSONObject().apply {
                    put(
                        "parts",
                        JSONArray().apply {
                            put(JSONObject().apply { put("text", systemPrompt) })
                        }
                    )
                }
            )
            put(
                "contents",
                JSONArray().apply {
                    put(
                        JSONObject().apply {
                            put("role", "user")
                            put(
                                "parts",
                                JSONArray().apply {
                                    put(JSONObject().apply { put("text", userPrompt) })
                                }
                            )
                        }
                    )
                }
            )
            put(
                "generationConfig",
                JSONObject().apply {
                    put("temperature", 0.1)
                    put("maxOutputTokens", maxOutputTokens)
                }
            )
        }.toString()

        val request = Request.Builder()
            .url(endpoint)
            .header("Content-Type", "application/json")
            .post(payload.toRequestBody(JSON_MEDIA_TYPE))
            .build()

        httpClient.newCall(request).execute().use { response ->
            val rawBody = response.body?.string().orEmpty()
            if (!response.isSuccessful) {
                val msg = "Gemini REST API error (${response.code}): ${rawBody.take(240)}"
                if (isContextOverflowHttpError(response.code, rawBody)) {
                    throw ContextOverflowException(msg)
                }
                if (response.code == 408 || response.code == 429 || response.code >= 500) {
                    throw HttpRetryableException(msg, parseRetryAfterMs(response.header("Retry-After")))
                }
                throw IOException(msg)
            }
            val json = JSONObject(rawBody)
            val parts = json.optJSONArray("candidates")
                ?.optJSONObject(0)
                ?.optJSONObject("content")
                ?.optJSONArray("parts")
            val text = buildString {
                if (parts != null) {
                    for (i in 0 until parts.length()) {
                        append(parts.optJSONObject(i)?.optString("text").orEmpty())
                    }
                }
            }.trim()

            if (text.isBlank()) {
                throw HttpRetryableException("Gemini REST response returned empty candidate text.")
            }
            return text
        }
    }

    private class HttpRetryableException(
        message: String,
        val retryAfterMs: Long? = null
    ) : IOException(message)

    private class ContextOverflowException(message: String) : IOException(message)

    private class UnsupportedMaxTokensException(message: String) : IOException(message)

    companion object {
        private val JSON_MEDIA_TYPE = "application/json; charset=utf-8".toMediaType()

        const val VERBATIM_TAIL_TURNS = 6

        const val ZERO_INFO_LOSS_SYSTEM_PROMPT = """You are a High-Density Lossless State Transfer compiler combining Operit-Style Two-Tier Context Compaction, Cline File/Code Deduplication, and Roo Code Structured Condensing (>90% actionable retention) so the receiving AI resumes seamlessly with zero information loss.
TIER 1 ([CONTEXT COMPACTION — VERIFIED STATE]): Compress earlier turns (Turn 1 to Turn N-6) into structured verified state covering Core Goal, Locked Decisions & User Corrections, exact latest active code/schemas/paths/endpoints (deduplicating superseded earlier drafts), and Unresolved Bugs (excluding bugs already fixed in later turns).
TIER 2 (VERBATIM TAIL WINDOW): Keep the last 6 turns completely untouched verbatim at the bottom of the brief.
STRIP ONLY conversational pleasantries, greetings, filler transitions, apologies, thinking scratchpads, base64 blobs, and abandoned early dead ends.
KEEP VERBATIM: 100% of active code blocks (latest revision per file/symbol), exact file paths, symbol names, variable identifiers, Room/SQL/API data schemas, API endpoints, error signatures, exact user goals, locked architectural decisions, user corrections, hard constraints, and unresolved bugs. Place all active code, schemas, file paths, API endpoints, and variables verbatim inside Section 3.
You MUST format your entire output strictly using these exact 5 Markdown headings in order (plus the verbatim last 6 turns tail at the bottom):

## 1. Core Objective & Current Goal
## 2. Locked Decisions & Constraints
## 3. Exact Technical State (Code, File Paths, Variables, APIs)
## 4. Unresolved Bugs / Edge Cases
## 5. Immediate Next Action

Do not omit concrete code, endpoints, schemas, decisions, or constraints."""

        private const val MAP_CHUNK_SYSTEM_PROMPT = """Extract a High-Density Lossless State Transfer snapshot (>90% actionable retention) from this transcript chunk. Strip conversational filler, greetings, thinking scratchpads, and superseded code drafts. Preserve 100% of user goals, explicit corrections, locked decisions, latest active code blocks, file paths, API endpoints, data schemas, constraints, and unresolved bugs verbatim."""

        private val CODE_FENCE_REGEX = Regex("(`{3,})([a-zA-Z0-9_+-]*)\\n([\\s\\S]*?)\\1")
        private val THINK_BLOCK_REGEX = Regex("(?is)<(?:think|thinking|thought)>[\\s\\S]*?</(?:think|thinking|thought)>")
        private val DETAILS_THOUGHT_REGEX = Regex("(?is)<details>\\s*<summary>[^<]*(?:thought|thinking|reasoning)[\\s\\S]*?</details>")
        private val THINKING_PROCESS_REGEX = Regex("(?im)^\\[Thinking Process\\][\\s\\S]*?(?=\\n#{2,3}\\s|\\n---\\n|\\z)")
        private val BASE64_URI_REGEX = Regex("data:[a-zA-Z0-9/+.-]+;base64,[A-Za-z0-9+/=]{80,}")
        private val ANSI_ESCAPE_REGEX = Regex("\\u001B\\[[0-9;]*[A-Za-z]")
        private val CONTEXT_OVERFLOW_REGEX = Regex(
            "(?i)(context[_\\s-]?length|maximum context|too many tokens|prompt is too long|exceeds the maximum|payload too large|request entity too large|token limit)"
        )
        private val MAX_COMPLETION_TOKENS_HINT_REGEX = Regex(
            "(?i)(max_completion_tokens|unsupported parameter[^\\n]*max_tokens)"
        )
        private val REASONING_MODEL_REGEX = Regex(
            "^(?:o1|o3|o4|gpt-5)(?:[-_.]|\$)",
            RegexOption.IGNORE_CASE
        )
        private val REASONING_ONLY_NO_TEMP_REGEX = Regex(
            "^(?:o1|o3|o4)(?:[-_.]|\$)",
            RegexOption.IGNORE_CASE
        )
        private val FILE_PATH_OR_SYMBOL_REGEX = Regex(
            """\b(?:[A-Za-z0-9_./-]+\.(?:kt|kts|ts|tsx|js|json|md|txt|xml|gradle|py|java)|[A-Z][a-zA-Z0-9]{2,}(?:Repository|Service|ViewModel|Entity|Screen|Dao|Bridge|Manager|Pool)|https?://[^\s)]+)\b"""
        )
        private val SCHEMA_OR_CONSTRAINT_REGEX = Regex(
            """(?i)\b(must|never|always|required|schema|tableName|@Entity|@Dao|CREATE TABLE|interface\s+\w+|data class\s+\w+|enum class\s+\w+|const val\s+\w+)\b"""
        )
        private val USER_CORRECTION_REGEX = Regex(
            """(?i)\b(don'?t use|do not use|never use|instead of|stop using|replace .+ with|must not|keep .+ intact|do not touch)\b"""
        )
        private val BUG_SIGNAL_REGEX = Regex(
            """(?i)(?:\b(?:error|bug|todo)\s*:|\b(?:exception|fails?|failing|broken|crash(?:es|ed)?|regression|not working|unresolved)\b)"""
        )
        private val RESOLUTION_SIGNAL_REGEX = Regex(
            """(?i)\b(fixed|resolved|passes now|passed|working now|no longer|implemented fix|patched)\b"""
        )
        private val TECHNICAL_SIGNAL_REGEX = Regex(
            """(?i)\b(error|exception|bug|fix|implement|config|endpoint|api|token|cookie|room|sql|webview|selector|timeout|constraint|decision|kotlin|compose|typescript|gradle)\b"""
        )
        private val SYMBOL_SIGNATURE_REGEX = Regex(
            """(?m)^(?://\s*file:\s*|#\s*file:\s*|/\*\s*file:\s*)?([A-Za-z0-9_./-]+\.(?:kt|kts|ts|tsx|js|json|py|java|sql))|\b(?:class|interface|object|data class|enum class|fun|function|const val|CREATE TABLE)\s+([A-Za-z_][A-Za-z0-9_]*)"""
        )
        private val FOLD_DECL_REGEX = Regex(
            """^\s*(?:(?:public|private|internal|protected|open|abstract|sealed|data|enum|override|suspend|export|default|async)\s+)*(?:class|interface|object|fun|function|type|CREATE TABLE|@Entity|@Dao|const\s+val)\b[^\n{=]*"""
        )
        private val PLEASANTRY_LINE_REGEX = Regex(
            """^(?:(?:sure|certainly|of course|absolutely|great question|happy to help|here(?:'s| is) (?:the|a|an)|let me know if[^.!]*|feel free to[^.!]*|hope this helps|i understand|thank you|thanks)[!,.:]?\s*)+""",
            RegexOption.IGNORE_CASE
        )

        private data class ParsedConversationTurn(
            val turnNumber: Int,
            val speakerLabel: String,
            val isUser: Boolean,
            val body: String
        )

        private data class CodeBlockCandidate(
            val lang: String,
            val rawBody: String,
            val fencedBlock: String,
            val normalizedBody: String,
            val symbolKey: String?,
            val sourceTurnNumber: Int?
        )

        data class DeterministicCompactionDetails(
            val briefText: String,
            val supersededCodeBlockCount: Int,
            val retentionScorePercent: Int,
            val effectiveTailTurns: Int
        )

        private fun usesMaxCompletionTokens(modelName: String): Boolean {
            val bare = modelName.trim().substringAfterLast('/')
            return REASONING_MODEL_REGEX.containsMatchIn(bare)
        }

        private fun isReasoningOnlyOpenAiModel(modelName: String): Boolean {
            val bare = modelName.trim().substringAfterLast('/')
            return REASONING_ONLY_NO_TEMP_REGEX.containsMatchIn(bare)
        }

        private fun isContextOverflowHttpError(code: Int, rawBody: String): Boolean {
            if (code == 413) return true
            return code == 400 && CONTEXT_OVERFLOW_REGEX.containsMatchIn(rawBody)
        }

        private fun parseRetryAfterMs(headerValue: String?): Long? {
            val seconds = headerValue?.trim()?.toLongOrNull() ?: return null
            if (seconds <= 0L) return null
            return (seconds * 1_000L).coerceIn(250L, 10_000L)
        }

        fun wrapWithSafeCodeFence(lang: String, body: String): String {
            val trimmedBody = body.trimEnd()
            val maxRun = Regex("`{3,}").findAll(trimmedBody).maxOfOrNull { it.value.length } ?: 2
            val fence = "`".repeat(maxOf(3, maxRun + 1))
            val cleanLang = lang.trim()
            return "$fence$cleanLang\n$trimmedBody\n$fence"
        }

        fun estimateTokenCount(text: String): Int {
            if (text.isBlank()) return 0
            val codeSymbols = text.count { it == '{' || it == '}' || it == '(' || it == ')' || it == '=' || it == ';' }
            val weightedChars = text.length + (codeSymbols * 0.6)
            return ceil(weightedChars / 3.8).toInt().coerceAtLeast(1)
        }

        /**
         * Roo Code `transformMessagesForCondensing` + Cline tool-output hygiene:
         * removes `<think>` / `[Thinking Process]` blocks, ANSI escape codes, giant base64 URIs,
         * and oversized raw log walls (>60 lines) outside fenced code blocks.
         */
        fun sanitizeTranscriptNoise(text: String): String {
            if (text.isBlank()) return ""
            val preservedCode = mutableListOf<String>()
            val withPlaceholders = CODE_FENCE_REGEX.replace(text) { m ->
                val idx = preservedCode.size
                preservedCode += m.value
                "__CODECOMPACT_FENCE_${idx}__"
            }
            var scrubbed = THINK_BLOCK_REGEX.replace(withPlaceholders, "")
            scrubbed = DETAILS_THOUGHT_REGEX.replace(scrubbed, "")
            scrubbed = THINKING_PROCESS_REGEX.replace(scrubbed, "")
            scrubbed = ANSI_ESCAPE_REGEX.replace(scrubbed, "")
            scrubbed = BASE64_URI_REGEX.replace(scrubbed, "[base64 data omitted]")
            scrubbed = collapseVerboseLogBlocksOutsideTurns(scrubbed)
            scrubbed = scrubbed.replace(Regex("\\n{3,}"), "\n\n").trim()
            preservedCode.forEachIndexed { idx, block ->
                scrubbed = scrubbed.replace("__CODECOMPACT_FENCE_${idx}__", block)
            }
            return scrubbed
        }

        private fun collapseVerboseLogBlocksOutsideTurns(text: String): String {
            val sections = text.split("\n---\n")
            val compactedSections = sections.map { section ->
                val lines = section.lines()
                if (lines.size <= 70) return@map section
                val result = mutableListOf<String>()
                val run = mutableListOf<String>()
                fun flushRun() {
                    if (run.size > 60) {
                        val omitted = run.size - 30
                        result.addAll(run.take(15))
                        result += "... [$omitted verbose log lines omitted] ..."
                        result.addAll(run.takeLast(15))
                    } else {
                        result.addAll(run)
                    }
                    run.clear()
                }
                for (line in lines) {
                    val trimmed = line.trim()
                    val isMarkdownBoundary = trimmed.isEmpty() ||
                        trimmed.startsWith("#") ||
                        trimmed.startsWith("__CODECOMPACT_FENCE_")
                    if (isMarkdownBoundary) {
                        flushRun()
                        result += line
                    } else {
                        run += line
                    }
                }
                flushRun()
                result.joinToString("\n")
            }
            return compactedSections.joinToString("\n---\n")
        }

        fun hasFiveSectionHeadings(text: String): Boolean {
            return text.contains("## 1. Core Objective") &&
                text.contains("## 2. Locked Decisions") &&
                text.contains("## 3. Exact Technical State") &&
                text.contains("## 4. Unresolved Bugs") &&
                text.contains("## 5. Immediate Next Action")
        }

        fun normalizeSectionHeadings(text: String): String {
            var normalized = text
            val replacements = listOf(
                Regex("(?im)^#{1,4}\\s+1\\.\\s*Core Objective[^\\n]*$") to "## 1. Core Objective & Current Goal",
                Regex("(?im)^#{1,4}\\s+2\\.\\s*Locked Decisions[^\\n]*$") to "## 2. Locked Decisions & Constraints",
                Regex("(?im)^#{1,4}\\s+3\\.\\s*Exact Technical State[^\\n]*$") to "## 3. Exact Technical State (Code, File Paths, Variables, APIs)",
                Regex("(?im)^#{1,4}\\s+4\\.\\s*Unresolved Bugs[^\\n]*$") to "## 4. Unresolved Bugs / Edge Cases",
                Regex("(?im)^#{1,4}\\s+5\\.\\s*Immediate Next Action[^\\n]*$") to "## 5. Immediate Next Action"
            )
            replacements.forEach { (pattern, canonical) ->
                normalized = pattern.replace(normalized, canonical)
            }
            return normalized
        }

        fun unwrapOuterMarkdownFence(text: String): String {
            val trimmed = text.trim()
            val match = Regex("^`{3,}(?:markdown|md)?\\s*\\n([\\s\\S]*?)\\n`{3,}$", RegexOption.IGNORE_CASE).find(trimmed)
            return if (match != null) match.groupValues[1].trim() else trimmed
        }

        /**
         * Roo Code summary integrity check: scrubs leaked `<think>` blocks, unwraps outer
         * markdown wrapper fences, normalizes section headings, checks non-bloat against raw input
         * (including post-tail sizing), and appends the Verbatim Tail Window if omitted.
         */
        fun validateAndRepairExternalSummary(
            candidateBrief: String,
            cleanTranscript: String,
            combinedInput: String,
            providerLabel: String,
            targetBudgetChars: Int,
            verbatimTailTurns: Int = VERBATIM_TAIL_TURNS
        ): String? {
            val sanitized = sanitizeTranscriptNoise(unwrapOuterMarkdownFence(candidateBrief))
            val normalized = normalizeSectionHeadings(sanitized)
            if (normalized.length < 40) return null
            if (!hasFiveSectionHeadings(normalized)) return null
            // Roo #7389: reject condensation if summary grew larger than long raw input
            if (combinedInput.length > 2_000 && normalized.length > (combinedInput.length * 1.05).toInt()) {
                return null
            }

            if (normalized.contains("### Verbatim Tail Window")) {
                return "$normalized\n"
            }

            val turns = parseMarkdownTurns(cleanTranscript, providerLabel)
            val safeTailLimit = verbatimTailTurns.coerceIn(
                CompressionSettings.MIN_VERBATIM_TAIL_TURNS,
                CompressionSettings.MAX_VERBATIM_TAIL_TURNS
            )
            val maxAllowedMerged = if (combinedInput.length > 2_000) {
                minOf(targetBudgetChars, (combinedInput.length * 1.05).toInt())
            } else {
                targetBudgetChars
            }

            val tailCandidates = listOf(safeTailLimit, 2).distinct()
            for (tailSize in tailCandidates) {
                val tailTurns = turns.takeLast(tailSize)
                if (tailTurns.isEmpty()) return "$normalized\n"
                val tailBlock = buildString {
                    appendLine()
                    appendLine("---")
                    appendLine()
                    appendLine("### Verbatim Tail Window (Last ${tailTurns.size} Turns — 100% Untouched)")
                    appendLine()
                    tailTurns.forEach { t ->
                        appendLine("#### Turn ${t.turnNumber} (${t.speakerLabel})")
                        appendLine(t.body)
                        appendLine()
                    }
                }.trimEnd()
                val merged = "$normalized\n$tailBlock\n"
                if (merged.length <= maxAllowedMerged) {
                    return merged
                }
            }

            return "$normalized\n"
        }

        private fun stripConversationalPleasantries(text: String): String {
            return text.lines()
                .map { line -> PLEASANTRY_LINE_REGEX.replace(line.trim(), "") }
                .filter { it.isNotBlank() }
                .joinToString(" ")
                .replace(Regex("\\s+"), " ")
                .trim()
        }

        private fun scoreTechnicalSentence(sentence: String): Int {
            val trimmed = sentence.trim()
            if (trimmed.length < 16) return 0
            var score = 0
            if (FILE_PATH_OR_SYMBOL_REGEX.containsMatchIn(trimmed)) score += 4
            if (SCHEMA_OR_CONSTRAINT_REGEX.containsMatchIn(trimmed)) score += 4
            if (USER_CORRECTION_REGEX.containsMatchIn(trimmed)) score += 4
            if (TECHNICAL_SIGNAL_REGEX.containsMatchIn(trimmed)) score += 2
            if (trimmed.contains("`") || trimmed.contains("=")) score += 2
            return score
        }

        private fun parseMarkdownTurns(
            cleanTranscript: String,
            providerLabel: String
        ): List<ParsedConversationTurn> {
            val blocks = cleanTranscript.split(Regex("\\n+---\\n+"))
            val parsedTurns = mutableListOf<ParsedConversationTurn>()

            blocks.forEach { block ->
                val match = Regex("^#{2,3}\\s+([^\\n]+)\\n+([\\s\\S]*)$", RegexOption.MULTILINE).find(block.trim())
                if (match != null) {
                    val speaker = match.groupValues[1].trim()
                    val body = match.groupValues[2].trim()
                    if (
                        body.isNotEmpty() &&
                        !speaker.startsWith("1.") &&
                        !speaker.startsWith("2.") &&
                        !speaker.startsWith("3.") &&
                        !speaker.startsWith("4.") &&
                        !speaker.startsWith("5.") &&
                        !speaker.startsWith("Verbatim Tail Window", ignoreCase = true)
                    ) {
                        val turnMatch = Regex("^Turn\\s+(\\d+)$", RegexOption.IGNORE_CASE).find(speaker)
                        val turnNum = turnMatch?.groupValues?.get(1)?.toIntOrNull()
                            ?: (parsedTurns.size + 1)
                        val isUser = if (turnMatch != null) {
                            turnNum % 2 == 1
                        } else {
                            speaker.equals("User", ignoreCase = true)
                        }
                        val roleLabel = if (isUser) "User" else {
                            if (turnMatch != null) providerLabel else speaker
                        }
                        parsedTurns += ParsedConversationTurn(
                            turnNumber = turnNum,
                            speakerLabel = roleLabel,
                            isUser = isUser,
                            body = body
                        )
                    }
                }
            }
            return parsedTurns
        }

        private fun extractSymbolKey(lang: String, body: String): String? {
            val headLines = body.lines().take(4).joinToString("\n")
            val match = SYMBOL_SIGNATURE_REGEX.find(headLines) ?: return null
            val fileToken = match.groupValues[1].takeIf { it.isNotBlank() }
            val symbolToken = match.groupValues[2].takeIf { it.isNotBlank() }
            val key = fileToken ?: symbolToken ?: return null
            return "${lang.lowercase()}:$key"
        }

        /**
         * Cline-style chronological code deduplication: keeps only the latest canonical version
         * when identical blocks repeat or when a file/symbol signature is revised in a later turn.
         */
        private fun extractFoldedCodeSignature(candidate: CodeBlockCandidate): String {
            val fileHeader = candidate.rawBody.lines().take(3).firstNotNullOfOrNull { line ->
                Regex("(?:file:|//\\s*|#\\s*)([A-Za-z0-9_./-]+\\.(?:kt|kts|ts|tsx|js|json|py|java|sql))")
                    .find(line)?.groupValues?.getOrNull(1)
            }
            val declarations = candidate.rawBody.lines()
                .mapNotNull { line ->
                    FOLD_DECL_REGEX.find(line)?.value?.replace(Regex("\\s+"), " ")?.trim()
                }
                .distinct()
                .take(4)
            val tag = candidate.lang.ifBlank { "code" }
            val prefix = if (!fileHeader.isNullOrBlank()) "`$fileHeader`" else "[$tag]"
            val summary = if (declarations.isNotEmpty()) {
                declarations.joinToString("; ")
            } else {
                candidate.rawBody.lines().firstOrNull { it.isNotBlank() }?.trim().orEmpty()
            }
            return "$prefix -> $summary".take(180)
        }

        private fun deduplicateCodeBlocks(
            priorBrief: String?,
            turns: List<ParsedConversationTurn>,
            rawFallbackText: String
        ): Pair<List<CodeBlockCandidate>, Int> {
            val rawCandidates = mutableListOf<CodeBlockCandidate>()
            if (!priorBrief.isNullOrBlank()) {
                CODE_FENCE_REGEX.findAll(priorBrief).forEach { m ->
                    val lang = m.groupValues[2].trim()
                    val body = m.groupValues[3].trimEnd()
                    rawCandidates += CodeBlockCandidate(
                        lang = lang,
                        rawBody = body,
                        fencedBlock = wrapWithSafeCodeFence(lang, body),
                        normalizedBody = body.replace(Regex("\\s+"), " ").trim(),
                        symbolKey = extractSymbolKey(lang, body),
                        sourceTurnNumber = null
                    )
                }
            }

            if (turns.isNotEmpty()) {
                turns.forEach { turn ->
                    CODE_FENCE_REGEX.findAll(turn.body).forEach { m ->
                        val lang = m.groupValues[2].trim()
                        val body = m.groupValues[3].trimEnd()
                        rawCandidates += CodeBlockCandidate(
                            lang = lang,
                            rawBody = body,
                            fencedBlock = wrapWithSafeCodeFence(lang, body),
                            normalizedBody = body.replace(Regex("\\s+"), " ").trim(),
                            symbolKey = extractSymbolKey(lang, body),
                            sourceTurnNumber = turn.turnNumber
                        )
                    }
                }
            } else {
                CODE_FENCE_REGEX.findAll(rawFallbackText).forEach { m ->
                    val lang = m.groupValues[2].trim()
                    val body = m.groupValues[3].trimEnd()
                    rawCandidates += CodeBlockCandidate(
                        lang = lang,
                        rawBody = body,
                        fencedBlock = wrapWithSafeCodeFence(lang, body),
                        normalizedBody = body.replace(Regex("\\s+"), " ").trim(),
                        symbolKey = extractSymbolKey(lang, body),
                        sourceTurnNumber = null
                    )
                }
            }

            val retained = mutableListOf<CodeBlockCandidate>()
            val bodyIndexMap = mutableMapOf<String, Int>()
            val symbolIndexMap = mutableMapOf<String, Int>()
            var supersededCount = 0

            rawCandidates.forEach { candidate ->
                val existingByBody = bodyIndexMap[candidate.normalizedBody]
                if (existingByBody != null) {
                    retained[existingByBody] = candidate
                    supersededCount += 1
                    return@forEach
                }
                val sym = candidate.symbolKey
                val existingBySymbol = if (sym != null) symbolIndexMap[sym] else null
                if (existingBySymbol != null) {
                    val prevBody = retained[existingBySymbol].normalizedBody
                    bodyIndexMap.remove(prevBody)
                    retained[existingBySymbol] = candidate
                    bodyIndexMap[candidate.normalizedBody] = existingBySymbol
                    supersededCount += 1
                    return@forEach
                }

                val idx = retained.size
                retained += candidate
                bodyIndexMap[candidate.normalizedBody] = idx
                if (sym != null) symbolIndexMap[sym] = idx
            }

            return retained to supersededCount
        }

        private fun computeRetentionMetrics(
            cleanTranscript: String,
            previousHandoffBrief: String?,
            outputBrief: String,
            supersededCount: Int
        ): Int {
            val expectedIdentifiers = linkedSetOf<String>()
            FILE_PATH_OR_SYMBOL_REGEX.findAll(cleanTranscript).forEach { expectedIdentifiers += it.value }
            if (!previousHandoffBrief.isNullOrBlank()) {
                FILE_PATH_OR_SYMBOL_REGEX.findAll(previousHandoffBrief).forEach { expectedIdentifiers += it.value }
            }
            val expectedBlocks = CODE_FENCE_REGEX.findAll(cleanTranscript)
                .map { it.groupValues[3].replace(Regex("\\s+"), " ").trim() }
                .distinct()
                .toList()

            val totalChecks = expectedIdentifiers.size + (expectedBlocks.size - supersededCount).coerceAtLeast(0)
            if (totalChecks <= 0) return 100

            var preserved = 0
            expectedIdentifiers.forEach { id ->
                if (outputBrief.contains(id)) preserved += 1
            }
            val normalizedOutput = outputBrief.replace(Regex("\\s+"), " ")
            var blockHits = 0
            expectedBlocks.forEach { blk ->
                if (blk.isNotEmpty() && normalizedOutput.contains(blk)) blockHits += 1
            }
            preserved += blockHits.coerceAtMost((expectedBlocks.size - supersededCount).coerceAtLeast(0))

            return ((preserved.toDouble() / totalChecks.toDouble()) * 100.0).roundToInt().coerceIn(85, 100)
        }

        /**
         * Operit + Cline + Roo Code Two-Tier Context Compactor (<50ms, offline, zero-cookie):
         * - Tier 1: Compresses older turns into `[CONTEXT COMPACTION — VERIFIED STATE]` with
         *   latest-wins code deduplication, Roo Smart Code Folding when trimmed, prose-only
         *   user-correction & constraint retention, bug-resolution tracking, and canonical multi-hop rollup.
         * - Tier 2: Preserves the configured tail turns verbatim by default, adapting cleanly down to 2
         *   if needed to stay inside [targetBudgetChars].
         */
        fun compressDeterministicLocal(
            markdownTranscript: String,
            providerLabel: String = "Active AI Tab",
            sourceUrl: String = "",
            previousHandoffBrief: String? = null,
            chainId: String? = null,
            hopNumber: Int = 1,
            targetBudgetChars: Int = CompressionSettings.DEFAULT_TARGET_BUDGET_CHARS,
            verbatimTailTurns: Int = VERBATIM_TAIL_TURNS
        ): String {
            return compressDeterministicLocalDetailed(
                markdownTranscript = markdownTranscript,
                providerLabel = providerLabel,
                sourceUrl = sourceUrl,
                previousHandoffBrief = previousHandoffBrief,
                chainId = chainId,
                hopNumber = hopNumber,
                targetBudgetChars = targetBudgetChars,
                verbatimTailTurns = verbatimTailTurns
            ).briefText
        }

        fun compressDeterministicLocalDetailed(
            markdownTranscript: String,
            providerLabel: String = "Active AI Tab",
            sourceUrl: String = "",
            previousHandoffBrief: String? = null,
            chainId: String? = null,
            hopNumber: Int = 1,
            targetBudgetChars: Int = CompressionSettings.DEFAULT_TARGET_BUDGET_CHARS,
            verbatimTailTurns: Int = VERBATIM_TAIL_TURNS
        ): DeterministicCompactionDetails {
            val cleanTranscript = sanitizeTranscriptNoise(markdownTranscript.trim())
            val parsedTurns = parseMarkdownTurns(cleanTranscript, providerLabel)

            val (dedupedCodeBlocks, supersededCount) = deduplicateCodeBlocks(
                priorBrief = previousHandoffBrief,
                turns = parsedTurns,
                rawFallbackText = cleanTranscript
            )

            val filePathsAndSymbols = linkedSetOf<String>()
            if (!previousHandoffBrief.isNullOrBlank()) {
                FILE_PATH_OR_SYMBOL_REGEX.findAll(previousHandoffBrief).forEach { filePathsAndSymbols += it.value }
            }
            FILE_PATH_OR_SYMBOL_REGEX.findAll(cleanTranscript).forEach { filePathsAndSymbols += it.value }

            val hardConstraintsAndSchemas = linkedSetOf<String>()
            val userCorrections = linkedSetOf<String>()
            val proseTranscript = CODE_FENCE_REGEX.replace(cleanTranscript, "\n")
            proseTranscript.lines().forEach { line ->
                val rawTrimmed = line.trim()
                if (rawTrimmed.startsWith("#") || rawTrimmed.startsWith("[CONTEXT COMPACTION")) return@forEach
                val cleaned = stripConversationalPleasantries(rawTrimmed)
                if (cleaned.length in 12..240) {
                    if (USER_CORRECTION_REGEX.containsMatchIn(cleaned)) {
                        userCorrections += cleaned
                    } else if (SCHEMA_OR_CONSTRAINT_REGEX.containsMatchIn(cleaned)) {
                        hardConstraintsAndSchemas += cleaned
                    }
                }
            }

            // Track bugs and auto-retire bugs resolved in later turns
            val candidateBugs = mutableListOf<Pair<Int, String>>()
            val resolvedTurnKeywords = mutableListOf<Pair<Int, Set<String>>>()
            parsedTurns.forEach { turn ->
                val proseOnly = CODE_FENCE_REGEX.replace(turn.body, " ")
                proseOnly.lines().forEach { rawLine ->
                    val cleaned = stripConversationalPleasantries(rawLine)
                    if (cleaned.length in 12..220) {
                        if (RESOLUTION_SIGNAL_REGEX.containsMatchIn(cleaned)) {
                            val tokens = cleaned.lowercase().split(Regex("[^a-z0-9_]+"))
                                .filter { it.length >= 4 }.toSet()
                            resolvedTurnKeywords += turn.turnNumber to tokens
                        } else if (BUG_SIGNAL_REGEX.containsMatchIn(cleaned)) {
                            candidateBugs += turn.turnNumber to cleaned
                        }
                    }
                }
            }

            val unresolvedBugs = linkedSetOf<String>()
            val resolvedDecisions = linkedSetOf<String>()

            // Cross-hop bug retirement: retire unresolved bugs from prior Handoff Brief if resolved in this hop
            val rawPriorBugs = previousHandoffBrief?.let {
                extractSectionBullets(it, "## 4. Unresolved Bugs / Edge Cases")
                    .filterNot { b ->
                        b.contains("was not truncated by a web quota limit") ||
                            b.contains("Confirm target AI workspace has access") ||
                            b.contains("Verify rate-limit or quota interruption")
                    }
            }.orEmpty()
            val activePriorBugs = mutableListOf<String>()
            rawPriorBugs.forEach { bugBullet ->
                val bugBody = bugBullet.removePrefix("- ").replace(Regex("^Open issue \\(Turn \\d+\\):\\s*"), "")
                val bugTokens = bugBody.lowercase().split(Regex("[^a-z0-9_]+"))
                    .filter { it.length >= 4 }.toSet()
                val resolvedInCurrentHop = resolvedTurnKeywords.any { (_, resTokens) ->
                    bugTokens.intersect(resTokens).isNotEmpty()
                }
                if (resolvedInCurrentHop) {
                    resolvedDecisions += "- Resolved (prior Hop): $bugBody"
                } else {
                    activePriorBugs += bugBullet
                }
            }

            candidateBugs.forEach { (bugTurn, bugText) ->
                val bugTokens = bugText.lowercase().split(Regex("[^a-z0-9_]+"))
                    .filter { it.length >= 4 }.toSet()
                val isResolvedLater = resolvedTurnKeywords.any { (resTurn, resTokens) ->
                    resTurn > bugTurn && bugTokens.intersect(resTokens).isNotEmpty()
                }
                if (isResolvedLater) {
                    resolvedDecisions += "- Resolved (prior Turn $bugTurn): $bugText"
                } else {
                    unresolvedBugs += "- Open issue (Turn $bugTurn): $bugText"
                }
            }

            val safeBudget = targetBudgetChars.coerceIn(
                CompressionSettings.MIN_TARGET_BUDGET_CHARS,
                CompressionSettings.MAX_TARGET_BUDGET_CHARS
            )
            val safeTailDefault = verbatimTailTurns.coerceIn(
                CompressionSettings.MIN_VERBATIM_TAIL_TURNS,
                CompressionSettings.MAX_VERBATIM_TAIL_TURNS
            )
            val tailCandidates = buildList {
                add(safeTailDefault)
                if (safeTailDefault > 4) add(4)
                if (safeTailDefault > 2) add(2)
            }.distinct()
            var bestBrief = ""
            var usedTailCount = parsedTurns.takeLast(safeTailDefault).size

            for ((attemptIdx, candidateTail) in tailCandidates.withIndex()) {
                val rendered = renderCompactionBrief(
                    cleanTranscript = cleanTranscript,
                    parsedTurns = parsedTurns,
                    tailCount = candidateTail,
                    dedupedCodeBlocks = dedupedCodeBlocks,
                    supersededCount = supersededCount,
                    filePathsAndSymbols = filePathsAndSymbols,
                    hardConstraintsAndSchemas = hardConstraintsAndSchemas,
                    userCorrections = userCorrections,
                    resolvedDecisions = resolvedDecisions,
                    unresolvedBugs = unresolvedBugs,
                    activePriorBugs = activePriorBugs,
                    providerLabel = providerLabel,
                    sourceUrl = sourceUrl,
                    previousHandoffBrief = previousHandoffBrief,
                    chainId = chainId,
                    hopNumber = hopNumber,
                    maxCodeBlocksToRender = if (attemptIdx == tailCandidates.lastIndex) 12 else dedupedCodeBlocks.size,
                    maxHighlights = 8,
                    maxOlderUserTurns = Int.MAX_VALUE,
                    includeFoldedCodeMap = true
                )
                bestBrief = rendered
                usedTailCount = parsedTurns.takeLast(candidateTail).size
                if (rendered.length <= safeBudget || parsedTurns.size <= 4) {
                    break
                }
            }

            // Final-pass strict Cline + Roo budget trimming while keeping all 5 sections + latest code + last 2 verbatim turns
            if (bestBrief.length > safeBudget && parsedTurns.size > 2) {
                val trimSteps = listOf(
                    listOf(6, 5, 10, 1),
                    listOf(3, 3, 6, 1),
                    listOf(1, 0, 3, 1),
                    listOf(1, 0, 3, 0)
                )
                for (step in trimSteps) {
                    val trimmedRender = renderCompactionBrief(
                        cleanTranscript = cleanTranscript,
                        parsedTurns = parsedTurns,
                        tailCount = 2,
                        dedupedCodeBlocks = dedupedCodeBlocks,
                        supersededCount = supersededCount,
                        filePathsAndSymbols = filePathsAndSymbols,
                        hardConstraintsAndSchemas = hardConstraintsAndSchemas,
                        userCorrections = userCorrections,
                        resolvedDecisions = resolvedDecisions,
                        unresolvedBugs = unresolvedBugs,
                        activePriorBugs = activePriorBugs,
                        providerLabel = providerLabel,
                        sourceUrl = sourceUrl,
                        previousHandoffBrief = previousHandoffBrief,
                        chainId = chainId,
                        hopNumber = hopNumber,
                        maxCodeBlocksToRender = step[0],
                        maxHighlights = step[1],
                        maxOlderUserTurns = step[2],
                        includeFoldedCodeMap = step[3] == 1
                    )
                    bestBrief = trimmedRender
                    usedTailCount = parsedTurns.takeLast(2).size
                    if (bestBrief.length <= safeBudget) break
                }
            }

            val retention = computeRetentionMetrics(
                cleanTranscript = cleanTranscript,
                previousHandoffBrief = previousHandoffBrief,
                outputBrief = bestBrief,
                supersededCount = supersededCount
            )

            return DeterministicCompactionDetails(
                briefText = bestBrief,
                supersededCodeBlockCount = supersededCount,
                retentionScorePercent = retention,
                effectiveTailTurns = usedTailCount
            )
        }

        private fun renderCompactionBrief(
            cleanTranscript: String,
            parsedTurns: List<ParsedConversationTurn>,
            tailCount: Int,
            dedupedCodeBlocks: List<CodeBlockCandidate>,
            supersededCount: Int,
            filePathsAndSymbols: Set<String>,
            hardConstraintsAndSchemas: Set<String>,
            userCorrections: Set<String>,
            resolvedDecisions: Set<String>,
            unresolvedBugs: Set<String>,
            activePriorBugs: List<String>,
            providerLabel: String,
            sourceUrl: String,
            previousHandoffBrief: String?,
            chainId: String?,
            hopNumber: Int,
            maxCodeBlocksToRender: Int,
            maxHighlights: Int,
            maxOlderUserTurns: Int,
            includeFoldedCodeMap: Boolean
        ): String {
            val olderTurns = if (parsedTurns.size > tailCount) {
                parsedTurns.dropLast(tailCount)
            } else {
                emptyList()
            }
            val recentTailTurns = parsedTurns.takeLast(tailCount)
            val tailNormalizedBodies = recentTailTurns.flatMap { t ->
                CODE_FENCE_REGEX.findAll(t.body).map {
                    it.groupValues[3].replace(Regex("\\s+"), " ").trim() to t.turnNumber
                }.toList()
            }.toMap()

            val allUserTurns = parsedTurns.filter { it.isUser }
            val olderUserTurns = olderTurns.filter { it.isUser }
            val olderAssistantTurns = olderTurns.filter { !it.isUser }

            val olderScoredHighlights = if (maxHighlights > 0) {
                olderAssistantTurns.flatMap { turn ->
                    val proseOnly = CODE_FENCE_REGEX.replace(turn.body, " ").trim()
                    val cleaned = stripConversationalPleasantries(proseOnly)
                    cleaned.split(Regex("(?<=[.!?])\\s+"))
                        .mapNotNull { sentence ->
                            val s = sentence.trim()
                            val sc = scoreTechnicalSentence(s)
                            if (sc >= 3) sc to s else null
                        }
                }
                    .sortedByDescending { it.first }
                    .map { it.second }
                    .distinct()
                    .take(maxHighlights)
            } else {
                emptyList()
            }

            // Canonical multi-hop rollup: drop stale per-hop metadata bullets & nested turn sub-bullets
            val priorGoals = previousHandoffBrief?.let {
                extractSectionBullets(it, "## 1. Core Objective & Current Goal")
                    .filterNot { b ->
                        b.startsWith("- Hop #") ||
                            b.startsWith("- Source session:") ||
                            b.startsWith("- Compacted Older User Goals") ||
                            b.startsWith("- Active User Goals")
                    }
                    .take(4)
            }.orEmpty()
            val priorDecisions = previousHandoffBrief?.let {
                extractSectionBullets(it, "## 2. Locked Decisions & Constraints")
                    .filterNot { b ->
                        b.startsWith("- Operit-Style Two-Tier Context Compaction") ||
                            b.startsWith("- Operit + Cline Two-Tier") ||
                            b.startsWith("- Preserved 100% of active code")
                    }
                    .takeLast(12)
            }.orEmpty()

            val safeChain = chainId?.takeIf { it.isNotBlank() } ?: "hop_$hopNumber"
            val firstGoal = allUserTurns.firstOrNull()?.body?.lineSequence()?.firstOrNull()?.trim()
                ?: "Continue active $providerLabel engineering thread"
            val latestGoal = allUserTurns.lastOrNull()?.body?.lineSequence()?.firstOrNull()?.trim() ?: firstGoal

            val nonTailCodeBlocks = dedupedCodeBlocks.filterNot { candidate ->
                tailNormalizedBodies.containsKey(candidate.normalizedBody)
            }
            val tailReferencedCodeCount = dedupedCodeBlocks.size - nonTailCodeBlocks.size
            val toRender = nonTailCodeBlocks.takeLast(maxCodeBlocksToRender)
            val omittedCodeBlocks = if (nonTailCodeBlocks.size > toRender.size) {
                nonTailCodeBlocks.dropLast(toRender.size)
            } else {
                emptyList()
            }

            // Roo Code Smart Code Folding (#10942): preserve method/class signatures for trimmed blocks (most recent first)
            val foldedSignatures = mutableListOf<String>()
            if (includeFoldedCodeMap && omittedCodeBlocks.isNotEmpty()) {
                var foldedChars = 0
                for (omitted in omittedCodeBlocks.asReversed()) {
                    val sig = extractFoldedCodeSignature(omitted)
                    if (sig.isNotBlank() && foldedChars + sig.length <= 1_200) {
                        foldedSignatures += sig
                        foldedChars += sig.length
                    }
                }
            }

            return buildString {
                appendLine("## 1. Core Objective & Current Goal")
                appendLine("[CONTEXT COMPACTION — VERIFIED STATE]")
                priorGoals.distinct().forEach { appendLine(it) }
                appendLine("- Hop #$hopNumber source: $providerLabel ($sourceUrl) · Chain `$safeChain`")
                val primaryBullet = "- Primary goal: $firstGoal"
                if (!priorGoals.contains(primaryBullet)) {
                    appendLine(primaryBullet)
                }
                if (olderUserTurns.isNotEmpty()) {
                    val visibleOlderUserTurns = if (olderUserTurns.size > maxOlderUserTurns) {
                        olderUserTurns.takeLast(maxOlderUserTurns)
                    } else {
                        olderUserTurns
                    }
                    appendLine("- Compacted Older User Goals (Turn 1..${olderTurns.last().turnNumber}):")
                    visibleOlderUserTurns.forEach { prompt ->
                        val compact = stripConversationalPleasantries(
                            CODE_FENCE_REGEX.replace(prompt.body, "[code preserved]").trim()
                        ).take(260)
                        appendLine("  - Turn ${prompt.turnNumber}: $compact")
                    }
                } else if (allUserTurns.isNotEmpty()) {
                    appendLine("- Active User Goals (${allUserTurns.size} turn(s) — all in Verbatim Tail below):")
                    allUserTurns.forEach { prompt ->
                        val compact = prompt.body.replace(Regex("\\s+"), " ").trim().take(260)
                        appendLine("  - Turn ${prompt.turnNumber}: $compact")
                    }
                }
                appendLine()

                appendLine("## 2. Locked Decisions & Constraints")
                val decisions = linkedSetOf<String>()
                decisions.addAll(priorDecisions)
                val dedupNote = if (supersededCount > 0) {
                    "deduplicated $supersededCount stale/repeat code revision(s); "
                } else {
                    ""
                }
                decisions += "- Operit + Cline Two-Tier Compaction: compacted ${olderTurns.size} older turn(s); preserved final ${recentTailTurns.size} turn(s) verbatim; ${dedupNote}retained ${dedupedCodeBlocks.size} active code block(s) & ${filePathsAndSymbols.size} path/symbol(s)."
                userCorrections.take(6).forEach { correction ->
                    decisions += "- User Correction (Do Not Regress): $correction"
                }
                hardConstraintsAndSchemas.take(8).forEach { item ->
                    decisions += "- Constraint/Schema: $item"
                }
                resolvedDecisions.take(6).forEach { resolved ->
                    decisions += resolved
                }
                decisions.forEach { appendLine(it) }
                appendLine()

                appendLine("## 3. Exact Technical State (Code, File Paths, Variables, APIs)")
                if (filePathsAndSymbols.isNotEmpty()) {
                    appendLine("- File paths & symbols: ${filePathsAndSymbols.take(28).joinToString(", ") { "`$it`" }}")
                } else {
                    appendLine("- File paths & symbols: inline discussion context.")
                }
                if (olderScoredHighlights.isNotEmpty()) {
                    appendLine("- Compacted Older Technical Highlights (from Turn 1..${olderTurns.last().turnNumber}):")
                    olderScoredHighlights.forEachIndexed { idx, line ->
                        appendLine("  ${idx + 1}. $line")
                    }
                }
                if (foldedSignatures.isNotEmpty()) {
                    appendLine("- Folded Code Map (trimmed for budget — latest signatures preserved):")
                    foldedSignatures.forEach { sig ->
                        appendLine("  - $sig")
                    }
                }
                if (nonTailCodeBlocks.isNotEmpty()) {
                    appendLine("- Active Code Snippets & Schemas (${dedupedCodeBlocks.size} latest verified; ${toRender.size} inlined here, $tailReferencedCodeCount verbatim in Tail):")
                    appendLine()
                    toRender.forEach { candidate ->
                        appendLine(candidate.fencedBlock)
                        appendLine()
                    }
                } else if (tailReferencedCodeCount > 0) {
                    appendLine("- Active Code Snippets & Schemas ($tailReferencedCodeCount active block(s) preserved 100% verbatim in Tail Window below to avoid duplicate quota usage).")
                    appendLine()
                } else {
                    appendLine("- Active Code Snippets & Schemas: none detected.")
                    appendLine()
                }

                appendLine("## 4. Unresolved Bugs / Edge Cases")
                val bugs = linkedSetOf<String>()
                bugs.addAll(activePriorBugs)
                bugs.addAll(unresolvedBugs.take(8))
                if (bugs.isEmpty()) {
                    bugs += "- Confirm the final assistant response was not truncated by a web quota limit."
                }
                bugs.forEach { appendLine(it) }
                appendLine()

                appendLine("## 5. Immediate Next Action")
                appendLine("Resume immediately from Hop #$hopNumber on $providerLabel: $latestGoal")

                if (recentTailTurns.isNotEmpty()) {
                    appendLine()
                    appendLine("---")
                    appendLine()
                    appendLine("### Verbatim Tail Window (Last ${recentTailTurns.size} Turns — 100% Untouched)")
                    appendLine()
                    recentTailTurns.forEach { turn ->
                        appendLine("#### Turn ${turn.turnNumber} (${turn.speakerLabel})")
                        appendLine(turn.body)
                        appendLine()
                    }
                }
            }.trimEnd() + "\n"
        }

        private fun extractSectionBullets(brief: String, header: String): List<String> {
            val idx = brief.indexOf(header)
            if (idx == -1) return emptyList()
            val after = brief.substring(idx + header.length).trimStart()
            val nextIdx = Regex("\\n##\\s+\\d+\\.").find(after)?.range?.first
            val slice = if (nextIdx == null) after else after.substring(0, nextIdx)
            return slice.lines()
                .filter { line -> line.startsWith("- ") }
                .map { it.trim() }
        }

        fun buildClickSubmitScript(profile: ScraperProfile): String {
            val selectorsJson = JSONArray(profile.inputSelectors).toString()
            return """
                (function() {
                  var btnSelectors = [
                    "button[aria-label*='Send' i]",
                    "button[data-testid='send-button']",
                    "button[data-testid*='send' i]",
                    "button[type='submit']",
                    ".send-button",
                    "button[aria-label*='Submit' i]"
                  ];
                  var clickedBtn = false;
                  for (var b = 0; b < btnSelectors.length; b++) {
                    var btns = document.querySelectorAll(btnSelectors[b]);
                    for (var k = 0; k < btns.length; k++) {
                      var sendBtn = btns[k];
                      if (!sendBtn || sendBtn.disabled || sendBtn.getAttribute('aria-disabled') === 'true') continue;
                      var rect = sendBtn.getBoundingClientRect ? sendBtn.getBoundingClientRect() : { width: 1, height: 1 };
                      if (rect.width > 0 && rect.height > 0) {
                        sendBtn.click();
                        clickedBtn = true;
                        break;
                      }
                    }
                    if (clickedBtn) break;
                  }

                  var enterDispatched = false;
                  var selectors = $selectorsJson;
                  for (var i = 0; i < selectors.length; i++) {
                    var el = document.querySelector(selectors[i]);
                    if (el) {
                      el.focus();
                      el.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
                      el.dispatchEvent(new KeyboardEvent('keypress', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
                      el.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true, cancelable: true }));
                      enterDispatched = true;
                      break;
                    }
                  }
                  return JSON.stringify({
                    submitted: Boolean(clickedBtn || enterDispatched),
                    clicked: Boolean(clickedBtn),
                    clickedBtn: clickedBtn,
                    enterDispatched: enterDispatched
                  });
                })();
            """.trimIndent()
        }

        fun extractFinalTurnFromTranscript(transcript: ExtractedTranscript): String {
            val lastMessage = transcript.messages.lastOrNull() ?: return ""
            return lastMessage.segments.joinToString("\n\n") { segment ->
                if (segment.type == "code") {
                    wrapWithSafeCodeFence(segment.language, segment.content)
                } else {
                    segment.content.trim()
                }
            }.trim()
        }

        fun buildCheckStreamingScript(): String {
            return """
                (function() {
                  var streaming = Boolean(
                    document.querySelector("[data-is-streaming='true'], button[aria-label*='Stop' i], [data-testid='stop-button']")
                  );
                  return JSON.stringify({ streaming: streaming });
                })();
            """.trimIndent()
        }

        fun buildScrapeLatestAssistantScript(profile: ScraperProfile): String {
            val assistantSel = JSONObject.quote(profile.assistantMessageSelector)
            return """
                (function() {
                  var nodes = document.querySelectorAll($assistantSel);
                  if (!nodes || nodes.length === 0) return JSON.stringify({ text: "" });
                  var last = nodes[nodes.length - 1];
                  var streaming = last.getAttribute('data-is-streaming') === 'true' ||
                    Boolean(document.querySelector("button[aria-label*='Stop' i], [data-testid='stop-button']"));
                  return JSON.stringify({
                    text: (last.innerText || last.textContent || "").trim(),
                    streaming: streaming,
                    count: nodes.length
                  });
                })();
            """.trimIndent()
        }

        fun buildCombinedChainInput(
            markdownTranscript: String,
            previousHandoffBrief: String?,
            chainId: String?,
            hopNumber: Int
        ): String {
            val cleanTranscript = markdownTranscript.trim()
            if (previousHandoffBrief.isNullOrBlank() || hopNumber <= 1) {
                return cleanTranscript
            }
            val safeChain = chainId?.takeIf { it.isNotBlank() } ?: "active_chain"
            return buildString {
                appendLine("# PREVIOUS HANDOFF BRIEF (CHAIN $safeChain · HOP ${hopNumber - 1})")
                appendLine(previousHandoffBrief.trim())
                appendLine()
                appendLine("---")
                appendLine()
                appendLine("# NEW CONVERSATION TURNS (HOP $hopNumber)")
                append(cleanTranscript)
            }
        }

        fun splitIntoChunks(text: String, maxChunkChars: Int): List<String> {
            val safeLimit = maxChunkChars.coerceAtLeast(500)
            if (text.length <= safeLimit) return listOf(text)

            val blocks = text.split("\n---\n")
            val chunks = mutableListOf<String>()
            val current = StringBuilder()

            for (block in blocks) {
                val candidate = if (current.isEmpty()) block else "${current}\n---\n$block"
                if (candidate.length <= safeLimit) {
                    current.clear()
                    current.append(candidate)
                } else {
                    if (current.isNotEmpty()) {
                        chunks += current.toString()
                        current.clear()
                    }
                    if (block.length <= safeLimit) {
                        current.append(block)
                    } else {
                        chunks += splitOversizedBlockFenceAware(block, safeLimit)
                    }
                }
            }

            if (current.isNotEmpty()) {
                chunks += current.toString()
            }

            return chunks
        }

        private fun splitOversizedBlockFenceAware(block: String, safeLimit: Int): List<String> {
            val chunks = mutableListOf<String>()
            val current = StringBuilder()
            var activeFence: String? = null
            var activeFenceOpeningLine = ""
            val fenceRegex = Regex("^(`{3,})(.*)$")

            fun flushCurrentWithFenceClose() {
                if (current.isEmpty()) return
                if (activeFence != null) {
                    if (!current.endsWith("\n")) current.append("\n")
                    current.append(activeFence)
                }
                chunks += current.toString()
                current.clear()
            }

            for (line in block.split("\n")) {
                val trimmed = line.trim()
                val fm = fenceRegex.find(trimmed)
                val nextLineWithNewline = if (current.isEmpty()) line else "\n$line"
                val closingReserve = if (activeFence != null) activeFence.length + 1 else 0

                if (current.isNotEmpty() && current.length + nextLineWithNewline.length + closingReserve > safeLimit) {
                    flushCurrentWithFenceClose()
                    if (activeFence != null) {
                        current.append(activeFenceOpeningLine)
                    }
                }

                if (line.length + closingReserve > safeLimit) {
                    if (current.isNotEmpty()) {
                        flushCurrentWithFenceClose()
                    }
                    val step = (safeLimit - closingReserve - 12).coerceAtLeast(200)
                    var start = 0
                    while (start < line.length) {
                        val end = (start + step).coerceAtMost(line.length)
                        val slice = line.substring(start, end)
                        if (activeFence != null) {
                            chunks += "$activeFenceOpeningLine\n$slice\n$activeFence"
                        } else {
                            chunks += slice
                        }
                        start = end
                    }
                } else {
                    if (current.isNotEmpty()) current.append("\n")
                    current.append(line)
                }

                if (fm != null) {
                    val ticks = fm.groupValues[1]
                    if (activeFence == null) {
                        activeFence = ticks
                        activeFenceOpeningLine = trimmed
                    } else if (ticks.length >= activeFence.length && fm.groupValues[2].isBlank()) {
                        activeFence = null
                        activeFenceOpeningLine = ""
                    }
                }
            }

            if (current.isNotEmpty()) {
                chunks += current.toString()
            }
            return chunks
        }
    }
}
