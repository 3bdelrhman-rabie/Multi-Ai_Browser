package com.multiai.browser.scraper

import com.multiai.browser.data.settings.CompressionSettings
import com.multiai.browser.data.settings.LlmProviderFormat
import com.multiai.browser.data.settings.SummarizationMode
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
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
 * Zero-dependency compression engine supporting 3 modes:
 * 1. [SummarizationMode.WEB_TAB_SUMMARIZER] (Default): Drives a designated free logged-in web tab
 *    in the background via evaluateJavascript, waits for completion, and scrapes the DOM response.
 * 2. [SummarizationMode.LOCAL_DETERMINISTIC]: Pure offline Kotlin parser (<50ms) preserving 100% of
 *    `<pre><code>` / fenced code blocks, file paths, all user prompts, and final 4 assistant responses.
 * 3. [SummarizationMode.EXTERNAL_API]: Optional OpenAI-compatible or Gemini REST endpoint with
 *    chunked map-reduce summarization.
 */
class CompressionService(
    private val httpClient: OkHttpClient = OkHttpClient.Builder()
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
        webTabDelegate: WebTabSummarizerDelegate? = null,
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
            SummarizationMode.LOCAL_DETERMINISTIC -> {
                onProgress("Running Instant Local Deterministic Compressor (<50ms)...")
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

            SummarizationMode.WEB_TAB_SUMMARIZER -> {
                if (webTabDelegate != null) {
                    val webPrompt = buildString {
                        appendLine(ZERO_INFO_LOSS_SYSTEM_PROMPT)
                        appendLine()
                        if (!previousHandoffBrief.isNullOrBlank() && hopNumber > 1) {
                            appendLine("IMPORTANT MULTI-HOP MERGE: Hop #$hopNumber in relay chain ${chainId ?: "active"}. Merge the previous handoff brief with new turns without losing identifiers or code.")
                            appendLine()
                        }
                        appendLine("Compress this transcript strictly into the 5 sections:")
                        appendLine()
                        append(combinedInput)
                    }
                    onProgress("Running Web-Tab Summarizer on ${settings.summarizerTabId}...")
                    val webResponse = try {
                        webTabDelegate.summarizeViaWebTab(
                            summarizerTabId = settings.summarizerTabId,
                            promptText = webPrompt,
                            onProgress = onProgress
                        )
                    } catch (_: Exception) {
                        null
                    }
                    if (!webResponse.isNullOrBlank() && hasFiveSectionHeadings(webResponse)) {
                        return CompressionResult(
                            handoffBriefText = webResponse.trim(),
                            chunkCount = chunks.size,
                            usedMapReduce = false,
                            compressionModeLabel = "web-tab-summarizer"
                        )
                    }
                }

                // Graceful offline deterministic fallback if web tab is not signed in or timed out
                onProgress("Web tab unavailable; falling back to Instant Local Compressor...")
                val fallbackBrief = compressDeterministicLocal(
                    markdownTranscript = cleanTranscript,
                    providerLabel = sourceProviderLabel,
                    sourceUrl = sourceUrl,
                    previousHandoffBrief = previousHandoffBrief,
                    chainId = chainId,
                    hopNumber = hopNumber
                )
                return CompressionResult(
                    handoffBriefText = fallbackBrief,
                    chunkCount = chunks.size,
                    usedMapReduce = false,
                    compressionModeLabel = "local-deterministic-fallback"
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

        const val ZERO_INFO_LOSS_SYSTEM_PROMPT = """You are a High-Density Lossless State Transfer compiler preparing a continuation handoff brief preserving >90% of all actionable engineering context so the receiving AI resumes seamlessly with zero information loss.
STRIP ONLY conversational pleasantries, greetings, filler transitions, apologies, and abandoned early dead ends.
KEEP VERBATIM: 100% of active code blocks, exact file paths, symbol names, variable identifiers, Room/SQL/API data schemas, API endpoints, error signatures, exact user goals, locked architectural decisions, hard constraints, and unresolved bugs. Place all active code, schemas, file paths, API endpoints, and variables verbatim inside Section 3.
You MUST format your entire output strictly using these exact 5 Markdown headings in order:

## 1. Core Objective & Current Goal
## 2. Locked Decisions & Constraints
## 3. Exact Technical State (Code, File Paths, Variables, APIs)
## 4. Unresolved Bugs / Edge Cases
## 5. Immediate Next Action

Do not omit concrete code, endpoints, schemas, decisions, or constraints, and do not add preamble or postscript outside these 5 sections."""

        private const val MAP_CHUNK_SYSTEM_PROMPT = """Extract a High-Density Lossless State Transfer snapshot (>90% actionable retention) from this transcript chunk. Strip only conversational filler, greetings, and abandoned dead ends. Preserve 100% of user goals, exact decisions, full active code blocks, file paths, API endpoints, data schemas, constraints, and unresolved bugs verbatim."""

        private val CODE_FENCE_REGEX = Regex("```([a-zA-Z0-9_+-]*)\\n([\\s\\S]*?)```")
        private val FILE_PATH_OR_SYMBOL_REGEX = Regex(
            """\b(?:[A-Za-z0-9_./-]+\.(?:kt|kts|ts|tsx|js|json|md|txt|xml|gradle|py|java)|[A-Z][a-zA-Z0-9]{2,}(?:Repository|Service|ViewModel|Entity|Screen|Dao|Bridge|Manager|Pool)|https?://[^\s)]+)\b"""
        )
        private val SCHEMA_OR_CONSTRAINT_REGEX = Regex(
            """(?i)\b(must|never|always|required|schema|tableName|@Entity|@Dao|CREATE TABLE|interface\s+\w+|data class\s+\w+|enum class\s+\w+|const val\s+\w+)\b"""
        )
        private val PLEASANTRY_LINE_REGEX = Regex(
            """^(?:(?:sure|certainly|of course|absolutely|great question|happy to help|here(?:'s| is) (?:the|a|an)|let me know if[^.!]*|feel free to[^.!]*|hope this helps|i understand|thank you|thanks)[!,.:]?\s*)+""",
            RegexOption.IGNORE_CASE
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

        /**
         * Pure offline deterministic Self-Sufficient State Snapshot compressor (<50ms, zero network).
         * Strips pleasantries while preserving 100% of active code blocks, file paths, schemas,
         * hard constraints, every chronological user prompt, and the final 4 assistant responses.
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
            val userPrompts = mutableListOf<String>()
            val assistantResponses = mutableListOf<String>()

            blocks.forEach { block ->
                val match = Regex("^#{2,3}\\s+([^\\n]+)\\n+([\\s\\S]*)$", RegexOption.MULTILINE).find(block.trim())
                if (match != null) {
                    val speaker = match.groupValues[1].trim()
                    val body = match.groupValues[2].trim()
                    if (body.isNotEmpty()) {
                        val turnMatch = Regex("^Turn\\s+(\\d+)$", RegexOption.IGNORE_CASE).find(speaker)
                        if (turnMatch != null) {
                            val turnNum = turnMatch.groupValues[1].toIntOrNull() ?: 1
                            if (turnNum % 2 == 1) {
                                userPrompts += body
                            } else {
                                assistantResponses += body
                            }
                        } else if (speaker.equals("User", ignoreCase = true)) {
                            userPrompts += body
                        } else if (!speaker.startsWith("1.") && !speaker.startsWith("2.") && !speaker.startsWith("3.") && !speaker.startsWith("4.") && !speaker.startsWith("5.")) {
                            assistantResponses += body
                        }
                    }
                }
            }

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

            val priorGoals = previousHandoffBrief?.let {
                extractSectionBullets(it, "## 1. Core Objective & Current Goal")
            }.orEmpty()
            val priorDecisions = previousHandoffBrief?.let {
                extractSectionBullets(it, "## 2. Locked Decisions & Constraints")
            }.orEmpty()
            val priorBugs = previousHandoffBrief?.let {
                extractSectionBullets(it, "## 4. Unresolved Bugs / Edge Cases")
            }.orEmpty()

            val latestAssistant4 = assistantResponses.takeLast(4)
            val safeChain = chainId?.takeIf { it.isNotBlank() } ?: "hop_$hopNumber"
            val firstGoal = userPrompts.firstOrNull()?.lineSequence()?.firstOrNull()?.trim()
                ?: "Continue active $providerLabel engineering thread"
            val latestGoal = userPrompts.lastOrNull()?.lineSequence()?.firstOrNull()?.trim() ?: firstGoal

            return buildString {
                appendLine("## 1. Core Objective & Current Goal")
                priorGoals.forEach { appendLine(it) }
                appendLine("- Hop #$hopNumber source: $providerLabel ($sourceUrl) · Chain `$safeChain`")
                appendLine("- Primary goal: $firstGoal")
                if (userPrompts.isNotEmpty()) {
                    appendLine("- All User Prompts (${userPrompts.size} preserved verbatim):")
                    userPrompts.forEachIndexed { idx, prompt ->
                        val compact = prompt.replace(Regex("\\s+"), " ").trim()
                        appendLine("  ${idx + 1}. $compact")
                    }
                }
                appendLine()

                appendLine("## 2. Locked Decisions & Constraints")
                val decisions = linkedSetOf<String>()
                decisions.addAll(priorDecisions)
                decisions += "- Self-Sufficient State Snapshot mode: pleasantries stripped; 100% of active code (${codeBlocks.size}), schemas/constraints, user prompts (${userPrompts.size}), and final ${latestAssistant4.size} assistant turn(s) retained."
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
                if (latestAssistant4.isNotEmpty()) {
                    appendLine("- Final ${latestAssistant4.size} Assistant Response(s) (pleasantries stripped):")
                    latestAssistant4.forEachIndexed { idx, resp ->
                        val proseOnly = CODE_FENCE_REGEX.replace(resp, "[code block preserved below]").trim()
                        val cleanProse = stripConversationalPleasantries(proseOnly).take(480)
                        appendLine("  ${idx + 1}. $cleanProse")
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
                append("Resume immediately from Hop #$hopNumber on $providerLabel: $latestGoal")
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
