package com.multiai.browser

import com.multiai.browser.data.settings.CompressionSettings
import com.multiai.browser.data.settings.SummarizationMode
import com.multiai.browser.scraper.CompressionService
import com.multiai.browser.scraper.ExtractedMessage
import com.multiai.browser.scraper.ExtractedTranscript
import com.multiai.browser.scraper.ScraperProfile
import com.multiai.browser.scraper.TranscriptSegment
import com.multiai.browser.scraper.WebTabSummarizerDelegate
import kotlinx.coroutines.runBlocking
import okhttp3.CookieJar
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class CompressionServiceTest {

    @Test
    fun zeroInfoLossPromptEnforcesOperitTwoTierCompactionAndFiveSections() {
        val prompt = CompressionService.ZERO_INFO_LOSS_SYSTEM_PROMPT
        assertTrue(prompt.contains("High-Density Lossless State Transfer"))
        assertTrue(prompt.contains(">90%"))
        assertTrue(prompt.contains("[CONTEXT COMPACTION — VERIFIED STATE]"))
        assertTrue(prompt.contains("last 6 turns"))
        assertTrue(prompt.contains("STRIP ONLY conversational pleasantries"))
        assertTrue(prompt.contains("100% of active code blocks"))
        assertTrue(prompt.contains("exact file paths"))
        assertTrue(prompt.contains("data schemas"))
        assertTrue(prompt.contains("## 1. Core Objective & Current Goal"))
        assertTrue(prompt.contains("## 2. Locked Decisions & Constraints"))
        assertTrue(prompt.contains("## 3. Exact Technical State (Code, File Paths, Variables, APIs)"))
        assertTrue(prompt.contains("## 4. Unresolved Bugs / Edge Cases"))
        assertTrue(prompt.contains("## 5. Immediate Next Action"))
    }

    @Test
    fun splitIntoChunksSplitsLongTranscriptAlongTurnBoundaries() {
        val turnA = "## User\n" + "A".repeat(400)
        val turnB = "## Claude\n" + "B".repeat(400)
        val turnC = "## User\n" + "C".repeat(400)
        val transcript = listOf(turnA, turnB, turnC).joinToString("\n---\n")

        val chunks = CompressionService.splitIntoChunks(transcript, maxChunkChars = 900)
        assertEquals(2, chunks.size)
        assertTrue(chunks[0].contains(turnA))
        assertTrue(chunks[0].contains(turnB))
        assertTrue(chunks[1].contains(turnC))
    }

    @Test
    fun buildCombinedChainInputMergesPreviousHandoffBriefOnMultiHop() {
        val prevBrief = "## 1. Core Objective & Current Goal\nBuild persistent multi-account AI browser."
        val newTranscript = "## User\nAdd desktop UA toggle and download listener."

        val hop1 = CompressionService.buildCombinedChainInput(
            markdownTranscript = newTranscript,
            previousHandoffBrief = prevBrief,
            chainId = "chain_99",
            hopNumber = 1
        )
        assertEquals(newTranscript, hop1)

        val hop2 = CompressionService.buildCombinedChainInput(
            markdownTranscript = newTranscript,
            previousHandoffBrief = prevBrief,
            chainId = "chain_99",
            hopNumber = 2
        )
        assertTrue(hop2.contains("PREVIOUS HANDOFF BRIEF (CHAIN chain_99 · HOP 1)"))
        assertTrue(hop2.contains("Build persistent multi-account AI browser."))
        assertTrue(hop2.contains("NEW CONVERSATION TURNS (HOP 2)"))
        assertTrue(hop2.contains("Add desktop UA toggle"))
    }

    @Test
    fun compressionSettingsExposesSixQuickPresetsAndDefaultsToWebTabAiWithZeroCookies() {
        val defaults = CompressionSettings()
        assertEquals(SummarizationMode.WEB_TAB_SUMMARIZER, defaults.summarizationMode)
        assertEquals("deepseek-1", defaults.summarizerTabId)
        assertTrue(defaults.autoContinueSameProvider)

        val presets = CompressionSettings.PRESETS
        assertEquals(6, presets.size)
        assertEquals(listOf("kilo", "gemini-free", "groq", "openrouter", "nvidia", "web-tab"), presets.map { it.id })

        val service = CompressionService()
        val clientField = CompressionService::class.java.getDeclaredField("httpClient")
        clientField.isAccessible = true
        val okHttp = clientField.get(service) as okhttp3.OkHttpClient
        assertEquals(CookieJar.NO_COOKIES, okHttp.cookieJar)
    }

    @Test
    fun webTabSummarizerDelegatesStrictlyAndRejectsBlankOrMalformedResponses() = runBlocking {
        var capturedTabId = ""
        var capturedPrompt = ""
        val validDelegate = WebTabSummarizerDelegate { tabId, promptText, _ ->
            capturedTabId = tabId
            capturedPrompt = promptText
            """
                ## 1. Core Objective & Current Goal
                Fix SessionIsolationManager.kt cookie sync.
                ## 2. Locked Decisions & Constraints
                Keep Google OAuth isolated.
                ## 3. Exact Technical State (Code, File Paths, Variables, APIs)
                SessionIsolationManager.kt
                ## 4. Unresolved Bugs / Edge Cases
                None.
                ## 5. Immediate Next Action
                Verify WebView reload.
            """.trimIndent()
        }

        val service = CompressionService()
        val result = service.compressTranscript(
            markdownTranscript = "### Turn 1\n\nFix Gemini session in SessionIsolationManager.kt.\n\n---\n\n### Turn 2\n\nUpdated CookieJar.",
            settings = CompressionSettings(
                summarizationMode = SummarizationMode.WEB_TAB_SUMMARIZER,
                summarizerTabId = "deepseek-1"
            ),
            webTabDelegate = validDelegate
        )

        assertEquals("deepseek-1", capturedTabId)
        assertTrue(capturedPrompt.contains("Fix Gemini session in SessionIsolationManager.kt."))
        assertEquals("web-tab-summarizer", result.compressionModeLabel)
        assertTrue(CompressionService.hasFiveSectionHeadings(result.handoffBriefText))
        assertTrue(result.estimatedInputTokens > 0)
        assertTrue(result.estimatedOutputTokens > 0)

        var emptyFailed = false
        try {
            service.compressTranscript(
                markdownTranscript = "### Turn 1\n\nTest empty response.",
                settings = CompressionSettings(summarizationMode = SummarizationMode.WEB_TAB_SUMMARIZER),
                webTabDelegate = WebTabSummarizerDelegate { _, _, _ -> "   " }
            )
        } catch (e: IllegalStateException) {
            emptyFailed = e.message?.contains("empty response") == true
        }
        assertTrue(emptyFailed)
    }

    @Test
    fun externalApiRequiresApiKeyForRemoteHostsAndSurfacesExplicitError() = runBlocking {
        val service = CompressionService()
        val remoteMissingKey = CompressionSettings(
            summarizationMode = SummarizationMode.EXTERNAL_API,
            baseUrl = "https://api.kilo.ai/api/gateway",
            apiKey = "",
            modelName = "kilo/auto"
        )

        val testProbe = service.testConnection(remoteMissingKey)
        assertFalse(testProbe.ok)
        assertTrue(testProbe.message.contains("API key is required"))

        var caughtMissingKey = false
        try {
            service.compressTranscript(
                markdownTranscript = "## User\n\nAnalyze CompressionService.kt",
                settings = remoteMissingKey
            )
        } catch (e: IllegalStateException) {
            caughtMissingKey = e.message?.contains("Missing API key") == true
        }
        assertTrue(caughtMissingKey)

        assertTrue(CompressionService.isLoopbackHost("http://127.0.0.1:8080/v1"))
        assertTrue(CompressionService.isLoopbackHost("http://localhost:11434/v1"))
        assertTrue(CompressionService.isLoopbackHost("http://10.0.2.2:8080/v1"))
        assertFalse(CompressionService.isLoopbackHost("https://api.kilo.ai/api/gateway"))

        var unreachableFailed = false
        try {
            service.compressTranscript(
                markdownTranscript = "## User\n\nAnalyze CompressionService.kt",
                settings = CompressionSettings(
                    summarizationMode = SummarizationMode.EXTERNAL_API,
                    baseUrl = "http://127.0.0.1:1/v1",
                    apiKey = "",
                    modelName = "local-model"
                )
            )
        } catch (_: Exception) {
            unreachableFailed = true
        }
        assertTrue(unreachableFailed)
    }

    @Test
    fun normalizeConversationChainKeySeparatesFreshHomesFromSpecificThreads() {
        assertEquals("chatgpt.com:/__fresh__", CompressionService.normalizeConversationChainKey("https://chatgpt.com/"))
        assertEquals("chatgpt.com:/__fresh__", CompressionService.normalizeConversationChainKey("https://www.chatgpt.com/new?utm=1"))
        assertEquals("gemini.google.com:/__fresh__", CompressionService.normalizeConversationChainKey("https://gemini.google.com/app#hash"))
        assertEquals("claude.ai:/__fresh__", CompressionService.normalizeConversationChainKey("https://claude.ai/chat/new"))
        assertEquals("chat.deepseek.com:/__fresh__", CompressionService.normalizeConversationChainKey("https://chat.deepseek.com/a/chat/new"))
        assertEquals("chatgpt.com:/c/abc-123", CompressionService.normalizeConversationChainKey("https://chatgpt.com/c/abc-123/"))
        assertEquals("claude.ai:/chat/xyz-999", CompressionService.normalizeConversationChainKey("https://claude.ai/chat/xyz-999?view=1"))
    }

    @Test
    fun rooStyleNoiseScrubbingPreservesCodeAndStripsThinkingAndBase64() {
        val noisy = """
            ## User

            Inspect Screenshot data:image/png;base64,${"A".repeat(120)}

            ---

            ## DeepSeek #1

            <think>Internal reasoning scratchpad that wastes tokens.</think>

            [Thinking Process]
            Step 1: analyze internal thoughts.

            ---

            ## User

            Keep this code:
            ```kotlin
            fun keepMe() = "<think>literal inside code</think>"
            ```
        """.trimIndent()

        val scrubbed = CompressionService.sanitizeTranscriptNoise(noisy)
        assertFalse(scrubbed.contains("Internal reasoning scratchpad"))
        assertFalse(scrubbed.contains("Step 1: analyze internal thoughts."))
        assertTrue(scrubbed.contains("[base64 data omitted]"))
        assertTrue(scrubbed.contains("fun keepMe() = \"<think>literal inside code</think>\""))
        assertTrue(CompressionService.estimateTokenCount(scrubbed) > 5)
    }

    @Test
    fun scrubsDetailsThinkingUnwrapsOuterMarkdownFenceAndValidatesFiveSections() {
        val withDetails = """
            ## User

            Check SessionIsolationManager.kt

            ---

            ## Claude #1

            <details><summary>Thought process</summary>Scratchpad reasoning</details>
            Verified cookies flush properly.
        """.trimIndent()
        val scrubbed = CompressionService.sanitizeTranscriptNoise(withDetails)
        assertFalse(scrubbed.contains("Scratchpad reasoning"))
        assertTrue(scrubbed.contains("Verified cookies flush properly."))

        val wrappedSummary = """
            ```markdown
            ### 1. Core Objective
            Fix Handoff
            ### 2. Locked Decisions
            Keep CookieManager untouched
            ### 3. Exact Technical State
            SessionIsolationManager.kt
            ### 4. Unresolved Bugs
            None
            ### 5. Immediate Next Action
            Resume testing
            ```
        """.trimIndent()
        val repaired = CompressionService.validateAndRepairExternalSummary(
            candidateBrief = wrappedSummary,
            cleanTranscript = withDetails,
            combinedInput = withDetails,
            providerLabel = "Claude #1",
            targetBudgetChars = 8_000,
            verbatimTailTurns = 2
        )!!
        assertFalse(repaired.startsWith("```markdown"))
        assertTrue(CompressionService.hasFiveSectionHeadings(repaired))
        assertTrue(repaired.contains("### Verbatim Tail Window (Last 2 Turns — 100% Untouched)"))

        val submitScript = CompressionService.buildClickSubmitScript(
            ScraperProfile(
                providerId = "chatgpt",
                displayName = "ChatGPT",
                hostPatterns = listOf("chatgpt.com"),
                messageTurnSelector = "article",
                userMessageSelector = "[data-message-author-role='user']",
                assistantMessageSelector = "[data-message-author-role='assistant']",
                codeBlockSelector = "pre code",
                stripSelectors = listOf("button")
            )
        )
        assertTrue(submitScript.contains("clicked: Boolean(clickedBtn)"))
    }

    @Test
    fun fenceAwareChunkingClosesAndReopensLargeCodeBlocksAndSelectsDynamicFences() {
        val codeLines = (1..35).joinToString("\n") { idx ->
            "fun generatedHelper$idx(value: String): String = \"item_${idx}_\${value.trim()}\""
        }
        val oversizedTurn = "## ChatGPT\n\nHere is the full file:\n\n```kotlin\n$codeLines\n```"
        val chunks = CompressionService.splitIntoChunks(oversizedTurn, maxChunkChars = 700)

        assertTrue(chunks.size >= 2)
        assertTrue(chunks[0].trimEnd().endsWith("```"))
        assertTrue(chunks[1].startsWith("```kotlin"))

        val dynamicFence = CompressionService.wrapWithSafeCodeFence(
            lang = "markdown",
            body = "```json\n{\"ok\":true}\n```"
        )
        assertTrue(dynamicFence.startsWith("````markdown"))
        assertTrue(dynamicFence.endsWith("\n````"))
    }

    @Test
    fun webTabResponseCompletionDetectsStopButtonGoneAnd2500msStabilityAndPrefersAssistantTurn() {
        val sampleReply = """
            ## 1. Core Objective & Current Goal
            Fix Web-Tab AI polling timeout.
            ## 2. Locked Decisions & Constraints
            Keep summarizer tab active.
            ## 3. Exact Technical State (Code, File Paths, Variables, APIs)
            `WebViewPool.kt`, `BrowserViewModel.kt`, `CompressionService.kt`
            ## 4. Unresolved Bugs / Edge Cases
            None remaining.
            ## 5. Immediate Next Action
            Verify on Android device.
        """.trimIndent()

        // Does not complete before new assistant turn appears or when <= 120 chars
        val sameTurn = CompressionService.evaluateWebTabResponseCompletion(
            initialTurnCount = 1,
            currentTurnCount = 1,
            latestAssistantText = sampleReply,
            isStreaming = false,
            lastObservedLength = -1,
            lastLengthChangedAtMs = 1_000L,
            nowMs = 2_000L
        )
        assertFalse(sameTurn.shouldReturnNow)

        val tooShort = CompressionService.evaluateWebTabResponseCompletion(
            initialTurnCount = 1,
            currentTurnCount = 2,
            latestAssistantText = "Thinking...",
            isStreaming = false,
            lastObservedLength = -1,
            lastLengthChangedAtMs = 1_000L,
            nowMs = 2_000L
        )
        assertFalse(tooShort.shouldReturnNow)

        // While streaming, does not return until length stays identical for 2,500ms
        val streamingGrowing = CompressionService.evaluateWebTabResponseCompletion(
            initialTurnCount = 1,
            currentTurnCount = 2,
            latestAssistantText = sampleReply,
            isStreaming = true,
            lastObservedLength = -1,
            lastLengthChangedAtMs = 1_000L,
            nowMs = 2_000L
        )
        assertFalse(streamingGrowing.shouldReturnNow)

        val streamingStableAt1500ms = CompressionService.evaluateWebTabResponseCompletion(
            initialTurnCount = 1,
            currentTurnCount = 2,
            latestAssistantText = sampleReply,
            isStreaming = true,
            lastObservedLength = streamingGrowing.nextLastLength,
            lastLengthChangedAtMs = streamingGrowing.nextLastChangedAtMs,
            nowMs = 3_500L
        )
        assertFalse(streamingStableAt1500ms.shouldReturnNow)

        val streamingStableAt2500ms = CompressionService.evaluateWebTabResponseCompletion(
            initialTurnCount = 1,
            currentTurnCount = 2,
            latestAssistantText = sampleReply,
            isStreaming = true,
            lastObservedLength = streamingStableAt1500ms.nextLastLength,
            lastLengthChangedAtMs = streamingStableAt1500ms.nextLastChangedAtMs,
            nowMs = 4_500L
        )
        assertTrue(streamingStableAt2500ms.shouldReturnNow)
        assertEquals(sampleReply, streamingStableAt2500ms.extractedReply)

        // Immediately returns when stop-streaming button is gone
        val stopped = CompressionService.evaluateWebTabResponseCompletion(
            initialTurnCount = 1,
            currentTurnCount = 2,
            latestAssistantText = sampleReply,
            isStreaming = false,
            lastObservedLength = -1,
            lastLengthChangedAtMs = 5_000L,
            nowMs = 6_000L
        )
        assertTrue(stopped.shouldReturnNow)
        assertEquals(sampleReply, stopped.extractedReply)

        // extractFinalTurnFromTranscript prefers last assistant turn over trailing user prompt
        val transcript = ExtractedTranscript(
            providerId = "chatgpt",
            providerLabel = "ChatGPT #1",
            sourceUrl = "https://chatgpt.com/c/abc",
            pageTitle = "Summary",
            messages = listOf(
                ExtractedMessage("user", listOf(TranscriptSegment("text", "", "Summarize this"))),
                ExtractedMessage("assistant", listOf(TranscriptSegment("text", "", sampleReply))),
                ExtractedMessage("user", listOf(TranscriptSegment("text", "", "Pending follow-up")))
            ),
            codeBlockCount = 0,
            markdownContent = sampleReply
        )
        assertEquals(sampleReply, CompressionService.extractFinalTurnFromTranscript(transcript))

        val streamScript = CompressionService.buildCheckStreamingScript()
        assertTrue(streamScript.contains("stop-button"))
        assertTrue(streamScript.contains("data-is-streaming"))
        assertTrue(streamScript.contains("result-streaming"))
        assertTrue(streamScript.contains("send-button.stop"))
    }

    @Test
    fun webTabResponseCompletionRejectsEchoedPromptRecoversAfterNavigationResetAndFormatsDiagnostics() {
        val sampleTranscript = "## User\nFix WebView visibility\n\n---\n\n## Assistant\nKeep it visible."
        val sentPrompt = CompressionService.buildWebTabSummarizerPrompt(
            combinedInput = sampleTranscript,
            previousHandoffBrief = null,
            chainId = null,
            hopNumber = 1,
            targetBudgetChars = 18_000
        )

        // Even though sentPrompt is >100 chars and contains all 5 section headings, it must be rejected
        val echoed = CompressionService.evaluateWebTabResponseCompletion(
            initialTurnCount = 0,
            currentTurnCount = 1,
            latestAssistantText = sentPrompt,
            isStreaming = false,
            lastObservedLength = -1,
            lastLengthChangedAtMs = 0L,
            nowMs = 1_000L,
            initialLastAssistantText = "",
            sentPromptText = sentPrompt
        )
        assertFalse(echoed.shouldReturnNow)
        assertTrue(echoed.matchesSentPrompt)

        val reply = """
            ## 1. Core Objective & Current Goal
            Keep background summarizer WebViews attached and visible across all providers.

            ## 2. Locked Decisions & Constraints
            Never set View.GONE on an active Web-Tab AI summarizer.

            ## 3. Exact Technical State (Code, File Paths, Variables, APIs)
            `PersistentWebViewHost.kt`, `BrowserViewModel.kt`, `CompressionService.kt`

            ## 4. Unresolved Bugs / Edge Cases
            Baseline turn count shifted after fresh-chat navigation.

            ## 5. Immediate Next Action
            Verify compilation and unit tests across Android and TypeScript suites.
        """.trimIndent()

        // If baseline was captured before navigation/DOM recycling (initialTurnCount = 3 > currentTurnCount = 1),
        // valid reply (>100 chars, differing from sentPrompt) is still captured!
        val recoveredAfterNav = CompressionService.evaluateWebTabResponseCompletion(
            initialTurnCount = 3,
            currentTurnCount = 1,
            latestAssistantText = reply,
            isStreaming = false,
            lastObservedLength = -1,
            lastLengthChangedAtMs = 1_000L,
            nowMs = 2_000L,
            initialLastAssistantText = "Previous stale reply",
            sentPromptText = sentPrompt
        )
        assertTrue(recoveredAfterNav.shouldReturnNow)
        assertFalse(recoveredAfterNav.matchesSentPrompt)
        assertEquals(reply, recoveredAfterNav.extractedReply)

        // Heuristic fallback mislabeling both turns still resolves non-prompt reply
        val heuristicTranscript = ExtractedTranscript(
            providerId = "deepseek",
            providerLabel = "DeepSeek #1",
            sourceUrl = "https://chat.deepseek.com",
            pageTitle = "Summary",
            messages = listOf(
                ExtractedMessage("user", listOf(TranscriptSegment("text", "", sentPrompt))),
                ExtractedMessage("user", listOf(TranscriptSegment("text", "", reply)))
            ),
            codeBlockCount = 0,
            markdownContent = reply,
            usedHeuristicFallback = true
        )
        assertEquals(
            reply,
            CompressionService.extractFinalTurnFromTranscript(heuristicTranscript, sentPrompt)
        )

        val boldHeadings = CompressionService.normalizeSectionHeadings(
            "**1. Core Objective & Current Goal**\nA\n**2. Locked Decisions & Constraints**\nB\n**3. Exact Technical State**\nC\n**4. Unresolved Bugs**\nD\n**5. Immediate Next Action**\nE"
        )
        assertTrue(CompressionService.hasFiveSectionHeadings(boldHeadings))

        val diag = CompressionService.formatWebTabDiagnosticSummary(
            targetTabLabel = "Gemini #1",
            initialTurns = 2,
            detectedTurns = 2,
            lastTurnChars = 0,
            streamingActive = false,
            matchesSentPrompt = true
        )
        assertEquals(
            "Target tab: Gemini #1 | Initial turns: 2 | Detected turns: 2 | Last turn chars: 0 | Streaming active: false | Matches sent prompt: true",
            diag
        )
    }
}
