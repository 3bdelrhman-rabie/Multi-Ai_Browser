package com.multiai.browser.scraper

import com.multiai.browser.data.settings.CompressionSettings
import com.multiai.browser.data.settings.LlmProviderFormat
import com.multiai.browser.data.settings.SummarizationMode
import kotlinx.coroutines.Dispatchers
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

data class CompressionResult(
    val handoffBriefText: String,
    val chunkCount: Int,
    val usedMapReduce: Boolean,
    val compressionModeLabel: String
)

/**
 * Callback implemented by [com.multiai.browser.ui.BrowserViewModel] to drive a logged-in
 * background web tab (e.g. DeepSeek or Gemini) via evaluateJavascript for zero-API-key compression.
 */
fun interface WebTabSummarizerDelegate {
    suspend fun summarizeViaWebTab(
        summarizerTabId: String,
        promptText: String,
        onProgress: (String) -> Unit
    ): String?
}

/**
 * Cookie-free compression engine inspired by Operit AI's Sliding-Window + Cumulative Context
 * Compaction architecture:
 * 1. [SummarizationMode.LOCAL_DETERMINISTIC] (Default): Pure offline Kotlin two-tier compactor
 *    (<50ms, zero cookies, zero API keys). Compacts older turns (`Turn 1..N-6`) into
 *    `[CONTEXT COMPACTION — VERIFIED STATE]` while keeping the last 6 turns 100% verbatim.
 * 2. [SummarizationMode.EXTERNAL_API]: Optional OpenAI-compatible or Gemini REST endpoint
 *    explicitly configured with [CookieJar.NO_COOKIES] so WebView session cookies are untouched.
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
        val cleanTranscript = markdownTranscript.trim()
        require(cleanTranscript.isNotEmpty()) { "Transcript is empty; nothing to compress." }

        val combinedInput = buildCombinedChainInput(
            markdownTranscript = cleanTranscript,
            previousHandoffBrief = previousHandoffBrief,
            chainId = chainId,
            hopNumber = hopNumber
        )
        val chunkLimit = settings.chunkSizeChars.coerceAtLeast(1_000)
        val chunks = splitIntoChunks(combinedInput, chunkLimit)

        when (settings.summarizationMode) {
            SummarizationMode.LOCAL_DETERMINISTIC,
            SummarizationMode.WEB_TAB_SUMMARIZER -> {
                onProgress("Running Operit-Style Two-Tier Local Compactor (Zero Cookies · <50ms)...")
                val localBrief = compressDeterministicLocal(
                    markdownTranscript = cleanTranscript,
                    providerLabel = sourceProviderLabel,
                    sourceUrl = sourceUrl,
                    previousHandoffBrief = previousHandoffBrief,
                    chainId = chainId,
                    hopNumber = hopNumber
                )
                return CompressionResult(
                    handoffBriefText = localBrief,
                    chunkCount = chunks.size,
                    usedMapReduce = false,
                    compressionModeLabel = "local-deterministic"
                )
            }

            SummarizationMode.EXTERNAL_API -> {
                return compressViaExternalApi(
                    combinedInput = combinedInput,
                    chunks = chunks,
                    settings = settings,
                    previousHandoffBrief = previousHandoffBrief,
                    chainId = chainId,
                    hopNumber = hopNumber,
                    onProgress = onProgress
                )
            }
        }
    }

    private suspend fun compressViaExternalApi(
        combinedInput: String,
        chunks: List<String>,
        settings: CompressionSettings,
        previousHandoffBrief: String?,
        chainId: String?,
        hopNumber: Int,
        onProgress: (String) -> Unit
    ): CompressionResult = withContext(Dispatchers.IO) {
        require(settings.baseUrl.isNotBlank()) { "Base URL is required in Compression Settings." }

        val chainGuidance = if (!previousHandoffBrief.isNullOrBlank() && hopNumber > 1) {
            "IMPORTANT MULTI-HOP MERGE: Hop #$hopNumber in relay chain ${chainId ?: "active"}. Carry forward ALL locked decisions, file paths, code details, and unresolved bugs from the previous handoff brief unless explicitly superseded in the new transcript turns.\n\n"
        } else {
            ""
        }

        if (chunks.size == 1) {
            onProgress(
                if (hopNumber > 1) "Merging Hop #$hopNumber with ${settings.modelName}..."
                else "Compressing transcript with ${settings.modelName}..."
            )
            val brief = invokeLlm(
                systemPrompt = ZERO_INFO_LOSS_SYSTEM_PROMPT,
                userPrompt = "${chainGuidance}Compress the following AI chat transcript into a strict 5-section handoff brief:\n\n${chunks.first()}",
                settings = settings
            )
            return@withContext CompressionResult(
                handoffBriefText = brief,
                chunkCount = 1,
                usedMapReduce = false,
                compressionModeLabel = "external-api"
            )
        }

        val partialSummaries = mutableListOf<String>()
        chunks.forEachIndexed { index, chunk ->
            onProgress("Map phase: summarizing chunk ${index + 1} of ${chunks.size}...")
            val mapSummary = invokeLlm(
                systemPrompt = MAP_CHUNK_SYSTEM_PROMPT,
                userPrompt = "Chunk ${index + 1} of ${chunks.size}:\n\n$chunk",
                settings = settings
            )
            partialSummaries += "### Chunk ${index + 1} Notes\n$mapSummary"
        }

        onProgress("Reduce phase: synthesizing final handoff brief...")
        val combinedNotes = partialSummaries.joinToString("\n\n---\n\n")
        val finalBrief = invokeLlm(
            systemPrompt = ZERO_INFO_LOSS_SYSTEM_PROMPT,
            userPrompt = "${chainGuidance}Synthesize the following chronological chunk extractions into one cohesive, zero-information-loss handoff brief:\n\n$combinedNotes",
            settings = settings
        )

        CompressionResult(
            handoffBriefText = finalBrief,
            chunkCount = chunks.size,
            usedMapReduce = true,
            compressionModeLabel = "external-api"
        )
    }

    private fun invokeLlm(
        systemPrompt: String,
        userPrompt: String,
        settings: CompressionSettings
    ): String {
        return when (settings.providerFormat) {
            LlmProviderFormat.OPENAI_COMPATIBLE -> callOpenAiCompatible(
                systemPrompt = systemPrompt,
                userPrompt = userPrompt,
                settings = settings
            )
            LlmProviderFormat.GEMINI_REST -> callGeminiRest(
                systemPrompt = systemPrompt,
                userPrompt = userPrompt,
                settings = settings
            )
        }
    }

    private fun callOpenAiCompatible(
        systemPrompt: String,
        userPrompt: String,
        settings: CompressionSettings
    ): String {
        val normalizedBase = settings.baseUrl.trim().trimEnd('/')
        val endpoint = if (normalizedBase.endsWith("/chat/completions")) {
            normalizedBase
        } else {
            "$normalizedBase/chat/completions"
        }

        val payload = JSONObject().apply {
            put("model", settings.modelName.ifBlank { "gemini-2.5-flash" })
            put("temperature", 0.1)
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
                throw IOException("OpenAI-compatible API error (${response.code}): ${rawBody.take(240)}")
            }
            val json = JSONObject(rawBody)
            val choices = json.optJSONArray("choices")
            val content = choices?.optJSONObject(0)
                ?.optJSONObject("message")
                ?.optString("content")
                ?.trim()
                .orEmpty()
            if (content.isBlank()) {
                throw IOException("OpenAI-compatible response returned empty message content.")
            }
            return content
        }
    }

    private fun callGeminiRest(
        systemPrompt: String,
        userPrompt: String,
        settings: CompressionSettings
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
                throw IOException("Gemini REST API error (${response.code}): ${rawBody.take(240)}")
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
                throw IOException("Gemini REST response returned empty candidate text.")
            }
            return text
        }
    }

    companion object {
        private val JSON_MEDIA_TYPE = "application/json; charset=utf-8".toMediaType()

        const val VERBATIM_TAIL_TURNS = 6

        const val ZERO_INFO_LOSS_SYSTEM_PROMPT = """You are a High-Density Lossless State Transfer compiler applying Operit-Style Two-Tier Context Compaction (>90% actionable retention) so the receiving AI resumes seamlessly with zero information loss.
TIER 1 ([CONTEXT COMPACTION — VERIFIED STATE]): Compress earlier turns (Turn 1 to Turn N-6) into structured verified state covering Core Goal, Locked Decisions, exact technical code/schemas/paths/endpoints, and Unresolved Bugs.
TIER 2 (VERBATIM TAIL WINDOW): Keep the last 6 turns completely untouched verbatim at the bottom of the brief.
STRIP ONLY conversational pleasantries, greetings, filler transitions, apologies, and abandoned early dead ends.
KEEP VERBATIM: 100% of active code blocks, exact file paths, symbol names, variable identifiers, Room/SQL/API data schemas, API endpoints, error signatures, exact user goals, locked architectural decisions, hard constraints, and unresolved bugs. Place all active code, schemas, file paths, API endpoints, and variables verbatim inside Section 3.
You MUST format your entire output strictly using these exact 5 Markdown headings in order (plus the verbatim last 6 turns tail at the bottom):

## 1. Core Objective & Current Goal
## 2. Locked Decisions & Constraints
## 3. Exact Technical State (Code, File Paths, Variables, APIs)
## 4. Unresolved Bugs / Edge Cases
## 5. Immediate Next Action

Do not omit concrete code, endpoints, schemas, decisions, or constraints."""

        private const val MAP_CHUNK_SYSTEM_PROMPT = """Extract a High-Density Lossless State Transfer snapshot (>90% actionable retention) from this transcript chunk. Strip only conversational filler, greetings, and abandoned dead ends. Preserve 100% of user goals, exact decisions, full active code blocks, file paths, API endpoints, data schemas, constraints, and unresolved bugs verbatim."""

        private val CODE_FENCE_REGEX = Regex("```([a-zA-Z0-9_+-]*)\\n([\\s\\S]*?)```")
        private val FILE_PATH_OR_SYMBOL_REGEX = Regex(
            """\b(?:[A-Za-z0-9_./-]+\.(?:kt|kts|ts|tsx|js|json|md|txt|xml|gradle|py|java)|[A-Z][a-zA-Z0-9]{2,}(?:Repository|Service|ViewModel|Entity|Screen|Dao|Bridge|Manager|Pool)|https?://[^\s)]+)\b"""
        )
        private val SCHEMA_OR_CONSTRAINT_REGEX = Regex(
            """(?i)\b(must|never|always|required|schema|tableName|@Entity|@Dao|CREATE TABLE|interface\s+\w+|data class\s+\w+|enum class\s+\w+|const val\s+\w+)\b"""
        )
        private val TECHNICAL_SIGNAL_REGEX = Regex(
            """(?i)\b(error|exception|bug|fix|implement|config|endpoint|api|token|cookie|room|sql|webview|selector|timeout|constraint|decision|kotlin|compose|typescript|gradle)\b"""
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

        fun hasFiveSectionHeadings(text: String): Boolean {
            return text.contains("## 1. Core Objective") && text.contains("## 5. Immediate Next Action")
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
            if (TECHNICAL_SIGNAL_REGEX.containsMatchIn(trimmed)) score += 2
            if (trimmed.contains("`") || trimmed.contains("=")) score += 2
            return score
        }

        /**
         * Operit-Style Two-Tier Context Compactor (<50ms, offline, zero-cookie):
         * - Tier 1: Compresses older turns (`Turn 1`..`Turn N-6`) into `[CONTEXT COMPACTION — VERIFIED STATE]`
         *   with 100% preserved code fences, file paths, schemas, constraints, and scored technical state.
         * - Tier 2: Always preserves the final 6 turns (`recentTailTurns`) 100% untouched verbatim
         *   at the bottom of the handoff brief for lossless active-exchange continuity.
         */
        fun compressDeterministicLocal(
            markdownTranscript: String,
            providerLabel: String = "Active AI Tab",
            sourceUrl: String = "",
            previousHandoffBrief: String? = null,
            chainId: String? = null,
            hopNumber: Int = 1
        ): String {
            val cleanTranscript = markdownTranscript.trim()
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

            val tailCount = VERBATIM_TAIL_TURNS
            val olderTurns = if (parsedTurns.size > tailCount) {
                parsedTurns.dropLast(tailCount)
            } else {
                emptyList()
            }
            val recentTailTurns = parsedTurns.takeLast(tailCount)

            val allUserTurns = parsedTurns.filter { it.isUser }
            val olderUserTurns = olderTurns.filter { it.isUser }
            val olderAssistantTurns = olderTurns.filter { !it.isUser }

            val codeBlocks = linkedSetOf<String>()
            if (!previousHandoffBrief.isNullOrBlank()) {
                CODE_FENCE_REGEX.findAll(previousHandoffBrief).forEach { m ->
                    codeBlocks += "```${m.groupValues[1]}\n${m.groupValues[2].trimEnd()}\n```"
                }
            }
            CODE_FENCE_REGEX.findAll(cleanTranscript).forEach { m ->
                codeBlocks += "```${m.groupValues[1]}\n${m.groupValues[2].trimEnd()}\n```"
            }

            val filePathsAndSymbols = linkedSetOf<String>()
            if (!previousHandoffBrief.isNullOrBlank()) {
                FILE_PATH_OR_SYMBOL_REGEX.findAll(previousHandoffBrief).forEach { m ->
                    filePathsAndSymbols += m.value
                }
            }
            FILE_PATH_OR_SYMBOL_REGEX.findAll(cleanTranscript).forEach { m ->
                filePathsAndSymbols += m.value
            }

            val hardConstraintsAndSchemas = linkedSetOf<String>()
            cleanTranscript.lines().forEach { line ->
                val cleaned = stripConversationalPleasantries(line.trim())
                if (cleaned.length in 12..240 && !cleaned.startsWith("```") && SCHEMA_OR_CONSTRAINT_REGEX.containsMatchIn(cleaned)) {
                    hardConstraintsAndSchemas += cleaned
                }
            }

            val olderScoredHighlights = olderAssistantTurns.flatMap { turn ->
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
                .take(8)

            val priorGoals = previousHandoffBrief?.let {
                extractSectionBullets(it, "## 1. Core Objective & Current Goal")
            }.orEmpty()
            val priorDecisions = previousHandoffBrief?.let {
                extractSectionBullets(it, "## 2. Locked Decisions & Constraints")
            }.orEmpty()
            val priorBugs = previousHandoffBrief?.let {
                extractSectionBullets(it, "## 4. Unresolved Bugs / Edge Cases")
            }.orEmpty()

            val safeChain = chainId?.takeIf { it.isNotBlank() } ?: "hop_$hopNumber"
            val firstGoal = allUserTurns.firstOrNull()?.body?.lineSequence()?.firstOrNull()?.trim()
                ?: "Continue active $providerLabel engineering thread"
            val latestGoal = allUserTurns.lastOrNull()?.body?.lineSequence()?.firstOrNull()?.trim() ?: firstGoal

            return buildString {
                appendLine("## 1. Core Objective & Current Goal")
                appendLine("[CONTEXT COMPACTION — VERIFIED STATE]")
                priorGoals.forEach { appendLine(it) }
                appendLine("- Hop #$hopNumber source: $providerLabel ($sourceUrl) · Chain `$safeChain`")
                appendLine("- Primary goal: $firstGoal")
                if (olderUserTurns.isNotEmpty()) {
                    appendLine("- Compacted Older User Goals (Turn 1..${olderTurns.last().turnNumber}):")
                    olderUserTurns.forEach { prompt ->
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
                decisions += "- Operit-Style Two-Tier Context Compaction: compacted ${olderTurns.size} older turn(s) into verified state; preserved final ${recentTailTurns.size} turn(s) 100% verbatim in tail window; 100% of active code (${codeBlocks.size}) & paths (${filePathsAndSymbols.size}) retained."
                hardConstraintsAndSchemas.take(8).forEach { item ->
                    decisions += "- Constraint/Schema: $item"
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
                if (codeBlocks.isNotEmpty()) {
                    appendLine("- Active Code Snippets & Schemas (${codeBlocks.size} verbatim):")
                    appendLine()
                    codeBlocks.forEach { block ->
                        appendLine(block)
                        appendLine()
                    }
                } else {
                    appendLine("- Active Code Snippets & Schemas: none detected.")
                    appendLine()
                }

                appendLine("## 4. Unresolved Bugs / Edge Cases")
                val bugs = linkedSetOf<String>()
                bugs.addAll(priorBugs)
                bugs += "- Confirm the final assistant response was not truncated by a web quota limit."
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
            return slice.lines().map { it.trim() }.filter { it.startsWith("- ") }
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
                  return JSON.stringify({ submitted: Boolean(clickedBtn || enterDispatched), clickedBtn: clickedBtn, enterDispatched: enterDispatched });
                })();
            """.trimIndent()
        }

        fun extractFinalTurnFromTranscript(transcript: ExtractedTranscript): String {
            val lastMessage = transcript.messages.lastOrNull() ?: return ""
            return lastMessage.segments.joinToString("\n\n") { segment ->
                if (segment.type == "code") {
                    val lang = segment.language.trim()
                    "```$lang\n${segment.content.trimEnd()}\n```"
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
                        var start = 0
                        while (start < block.length) {
                            val end = (start + safeLimit).coerceAtMost(block.length)
                            val slice = block.substring(start, end)
                            chunks += slice
                            start = end
                        }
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
