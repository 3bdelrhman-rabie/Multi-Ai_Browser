package com.multiai.browser

import com.multiai.browser.data.settings.CompressionSettings
import com.multiai.browser.data.settings.SummarizationMode
import com.multiai.browser.scraper.CompressionService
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
    fun operitTwoTierCompactorCompactsOlderTurnsAndKeepsLastSixTurnsVerbatim() {
        val transcript = listOf(
            "## User\n\nPrompt 1: Setup TopicEntity.kt in room database.",
            "## Claude #1\n\nAssistant reply 1 (early setup).",
            "## User\n\nPrompt 2: Add WebViewPool.kt LRU eviction.",
            "## Claude #1\n\nSure! Happy to help! Assistant reply 2.\n\n```kotlin\nval MAX_ACTIVE_WEBVIEWS = 2\n```",
            "## User\n\nPrompt 3: Add CompressionService.kt deterministic parser.",
            "## Claude #1\n\nAssistant reply 3 with CookieManager details.",
            "## User\n\nPrompt 4: Wire TopicSwitcherBar in BrowserBars.kt.",
            "## Claude #1\n\nAssistant reply 4.",
            "## User\n\nPrompt 5: Final verification check.",
            "## Claude #1\n\nCertainly! Assistant reply 5.\n\n```kotlin\nfun verifyPoolCap() = pool.size <= 2\n```"
        ).joinToString("\n---\n")

        val brief = CompressionService.compressDeterministicLocal(
            markdownTranscript = transcript,
            providerLabel = "Claude #1",
            sourceUrl = "https://claude.ai/chat/topic-a",
            chainId = "chain_local",
            hopNumber = 1
        )

        assertTrue(brief.contains("[CONTEXT COMPACTION — VERIFIED STATE]"))
        assertTrue(brief.contains("## 1. Core Objective & Current Goal"))
        assertTrue(brief.contains("## 2. Locked Decisions & Constraints"))
        assertTrue(brief.contains("## 3. Exact Technical State (Code, File Paths, Variables, APIs)"))
        assertTrue(brief.contains("## 4. Unresolved Bugs / Edge Cases"))
        assertTrue(brief.contains("## 5. Immediate Next Action"))
        assertTrue(brief.contains("### Verbatim Tail Window (Last 6 Turns — 100% Untouched)"))
        assertTrue(brief.contains("TopicEntity.kt"))
        assertTrue(brief.contains("WebViewPool.kt"))
        assertTrue(brief.contains("CompressionService.kt"))
        assertTrue(brief.contains("BrowserBars.kt"))
        assertTrue(brief.contains("Prompt 1:"))
        assertTrue(brief.contains("Prompt 5:"))
        assertTrue(brief.contains("val MAX_ACTIVE_WEBVIEWS = 2"))
        assertTrue(brief.contains("fun verifyPoolCap() = pool.size <= 2"))
        // Older Turn 2 early filler is compacted away, while last 6 turns (Turn 5..Turn 10) stay verbatim
        assertFalse(brief.contains("Assistant reply 1 (early setup)."))
        assertTrue(brief.contains("Assistant reply 3 with CookieManager details."))
        assertTrue(brief.contains("Assistant reply 4."))
        assertTrue(brief.contains("Assistant reply 5."))
    }

    @Test
    fun compressionDefaultsToCookieFreeLocalCompactorAndNeverCallsWebTabDelegate() = runBlocking {
        val defaults = CompressionSettings()
        assertEquals(SummarizationMode.LOCAL_DETERMINISTIC, defaults.summarizationMode)
        assertTrue(defaults.autoContinueSameProvider)

        var delegateInvoked = false
        val delegate = WebTabSummarizerDelegate { _, _, _ ->
            delegateInvoked = true
            "SHOULD NOT BE CALLED"
        }

        val service = CompressionService()
        val clientField = CompressionService::class.java.getDeclaredField("httpClient")
        clientField.isAccessible = true
        val okHttp = clientField.get(service) as okhttp3.OkHttpClient
        assertEquals(CookieJar.NO_COOKIES, okHttp.cookieJar)

        val legacyResult = service.compressTranscript(
            markdownTranscript = "### Turn 1\n\nFix Gemini session.\n\n---\n\n### Turn 2\n\nUpdated CookieJar.",
            settings = CompressionSettings(summarizationMode = SummarizationMode.WEB_TAB_SUMMARIZER),
            webTabDelegate = delegate
        )

        assertFalse(delegateInvoked)
        assertEquals("local-deterministic", legacyResult.compressionModeLabel)
        assertTrue(legacyResult.handoffBriefText.contains("[CONTEXT COMPACTION — VERIFIED STATE]"))
        assertTrue(legacyResult.estimatedInputTokens > 0)
        assertTrue(legacyResult.estimatedOutputTokens > 0)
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
    fun clineStyleDeduplicationSupersedesStaleCodeAndAvoidsTailDuplication() {
        val transcript = listOf(
            "## User\n\nWrite WebViewPool.kt selectTab.",
            "## Claude #1\n\nInitial draft:\n\n```kotlin\nfun selectTab(id: String) {\n    println(\"old_buggy_version\")\n}\n```",
            "## User\n\nStep 2 check.",
            "## Claude #1\n\nRepeat note.",
            "## User\n\nStep 3 check.",
            "## Claude #1\n\nStep 3 reply.",
            "## User\n\nStep 4 check.",
            "## Claude #1\n\nStep 4 reply.",
            "## User\n\nFix selectTab now.",
            "## Claude #1\n\nUpdated implementation:\n\n```kotlin\nfun selectTab(id: String) {\n    println(\"latest_verified_version\")\n}\n```"
        ).joinToString("\n---\n")

        val detailed = CompressionService.compressDeterministicLocalDetailed(
            markdownTranscript = transcript,
            providerLabel = "Claude #1",
            sourceUrl = "https://claude.ai/chat/1"
        )

        assertTrue(detailed.supersededCodeBlockCount >= 1)
        assertFalse(detailed.briefText.contains("old_buggy_version"))
        assertTrue(detailed.briefText.contains("latest_verified_version"))
        assertTrue(detailed.briefText.contains("deduplicated"))
        // Latest block lives in the Verbatim Tail Window so it shouldn't appear twice
        val occurrences = Regex("latest_verified_version").findAll(detailed.briefText).count()
        assertEquals(1, occurrences)
        assertTrue(detailed.retentionScorePercent >= 90)
    }

    @Test
    fun tracksUserCorrectionsAndRetiresResolvedBugs() {
        val transcript = listOf(
            "## User\n\nError: CookieJar drops Google cookies on reload.",
            "## ChatGPT\n\nInvestigating CookieManager.",
            "## User\n\nDon't use pauseTimers globally; instead use per-instance onPause.",
            "## ChatGPT\n\nFixed CookieJar drops Google cookies by flushing synchronously.",
            "## User\n\nError: Blob download filename stays generic.",
            "## ChatGPT\n\nStill reproducing the blob download filename issue."
        ).joinToString("\n---\n")

        val brief = CompressionService.compressDeterministicLocal(
            markdownTranscript = transcript,
            providerLabel = "ChatGPT",
            sourceUrl = "https://chatgpt.com/c/1"
        )

        assertTrue(brief.contains("User Correction (Do Not Regress)"))
        assertTrue(brief.contains("Don't use pauseTimers globally"))
        assertTrue(brief.contains("Resolved (prior Turn 1)"))
        assertTrue(brief.contains("Open issue (Turn 5)"))
    }

    @Test
    fun externalApiUnreachableFallsBackGracefullyToLocalFallbackAndEnforcesBudget() = runBlocking {
        val longTurns = (1..10).joinToString("\n---\n") { i ->
            "## User\n\nTask $i: update CompressionService.kt\n\n---\n\n## ChatGPT\n\n" +
                "Detailed analysis paragraph $i. ".repeat(35)
        }
        val settings = CompressionSettings(
            summarizationMode = SummarizationMode.EXTERNAL_API,
            baseUrl = "http://127.0.0.1:1/v1",
            apiKey = "test-key",
            modelName = "gpt-4o-mini",
            targetBudgetChars = 4_500
        )

        val result = CompressionService().compressTranscript(
            markdownTranscript = longTurns,
            settings = settings,
            sourceProviderLabel = "ChatGPT",
            sourceUrl = "https://chatgpt.com/c/budget"
        )

        assertEquals("local-fallback", result.compressionModeLabel)
        assertTrue(CompressionService.hasFiveSectionHeadings(result.handoffBriefText))
        assertTrue(result.handoffBriefText.contains("CompressionService.kt"))
        assertTrue(result.handoffBriefText.length <= 6_000)
        assertTrue(result.retentionScorePercent >= 90)
    }

    @Test
    fun scrubsDetailsThinkingUnwrapsOuterMarkdownFenceAndRetiresPriorHopBugs() {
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
            ## 1. Core Objective & Current Goal
            Fix Handoff
            ## 2. Locked Decisions & Constraints
            Keep CookieManager untouched
            ## 3. Exact Technical State (Code, File Paths, Variables, APIs)
            SessionIsolationManager.kt
            ## 4. Unresolved Bugs / Edge Cases
            None
            ## 5. Immediate Next Action
            Resume testing
            ```
        """.trimIndent()
        val repaired = CompressionService.validateAndRepairExternalSummary(
            candidateBrief = wrappedSummary,
            cleanTranscript = withDetails,
            combinedInput = withDetails,
            providerLabel = "Claude #1",
            targetBudgetChars = 8_000
        )!!
        assertFalse(repaired.startsWith("```markdown"))
        assertTrue(CompressionService.hasFiveSectionHeadings(repaired))

        val priorHopBrief = """
            ## 1. Core Objective & Current Goal
            - Primary goal: Stabilize downloads

            ## 2. Locked Decisions & Constraints
            - Use MediaStore

            ## 3. Exact Technical State (Code, File Paths, Variables, APIs)
            TranscriptExtractor.kt

            ## 4. Unresolved Bugs / Edge Cases
            - Open issue (Turn 5): Blob download filename stays generic.

            ## 5. Immediate Next Action
            Fix filename
        """.trimIndent()
        val hop2Transcript = """
            ## User

            Fix the blob download filename parser.

            ---

            ## ChatGPT

            Fixed the blob download filename parser using Content-Disposition fallback.
        """.trimIndent()
        val hop2Brief = CompressionService.compressDeterministicLocal(
            markdownTranscript = hop2Transcript,
            providerLabel = "ChatGPT",
            sourceUrl = "https://chatgpt.com/c/2",
            previousHandoffBrief = priorHopBrief,
            hopNumber = 2
        )
        assertTrue(hop2Brief.contains("Resolved (prior Hop)"))
        assertFalse(hop2Brief.contains("Open issue (Turn 5): Blob download filename stays generic."))

        val submitScript = CompressionService.buildClickSubmitScript(
            com.multiai.browser.scraper.ScraperProfile(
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
    fun fenceAwareChunkingClosesAndReopensLargeCodeBlocksWithoutBreakingMarkdown() {
        val codeLines = (1..35).joinToString("\n") { idx ->
            "fun generatedHelper$idx(value: String): String = \"item_${idx}_\${value.trim()}\""
        }
        val oversizedTurn = "## ChatGPT\n\nHere is the full file:\n\n```kotlin\n$codeLines\n```"
        val chunks = CompressionService.splitIntoChunks(oversizedTurn, maxChunkChars = 700)

        assertTrue(chunks.size >= 2)
        // First chunk closes the open kotlin fence cleanly; second chunk re-opens it
        assertTrue(chunks[0].trimEnd().endsWith("```"))
        assertTrue(chunks[1].startsWith("```kotlin"))
    }

    @Test
    fun smartCodeFoldingProseConstraintsAndDynamicFenceSelectionStayClean() {
        val logSpam = (1..75).joinToString("\n") { i -> "DEBUG worker line $i processing frame" }
        val turns = mutableListOf<String>()
        turns += "## User\n\nBuild AuthPool.kt. Must keep CookieManager partitioned.\n\n$logSpam"
        for (i in 1..4) {
            turns += "## ChatGPT\n\nModule $i:\n\n```kotlin\n// file: Module$i.kt\nclass Module$i {\n    interface InnerConstraint$i {\n        fun execute$i(): Boolean = true\n    }\n}\n```"
            turns += "## User\n\nAdvance to step ${i + 1}."
        }
        turns += "## ChatGPT\n\nMarkdown example with nested triple ticks:\n\n````markdown\n```json\n{\"ok\":true}\n```\n````"
        val transcript = turns.joinToString("\n---\n")

        val brief = CompressionService.compressDeterministicLocal(
            markdownTranscript = transcript,
            providerLabel = "ChatGPT",
            sourceUrl = "https://chatgpt.com/c/folding",
            targetBudgetChars = 4_000,
            verbatimTailTurns = 2
        )

        assertTrue(brief.contains("verbose log lines omitted"))
        // Code inside fenced blocks does NOT leak as a Section 2 bullet
        assertFalse(brief.contains("- Constraint/Schema: interface InnerConstraint1"))
        assertTrue(brief.contains("Must keep CookieManager partitioned."))
        // Dynamic 4-backtick fence wraps inner triple backticks safely
        assertTrue(brief.contains("````markdown"))
        // Roo Smart Code Folding preserves signatures when tight budget trims older code blocks
        assertTrue(brief.contains("Folded Code Map") || brief.contains("Module1.kt"))
    }

    @Test
    fun multiHopHeadingNormalizationThinkScrubbingAndTailWindowSettingsWorkCleanly() {
        val settings = CompressionSettings(verbatimTailTurns = 99)
        assertEquals(12, CompressionSettings.MAX_VERBATIM_TAIL_TURNS)

        val transcript = listOf(
            "## User\n\nGoal A: Build CookieManager partition.",
            "## Claude\n\nDone A.",
            "## User\n\nGoal B: Build Downloader.",
            "## Claude\n\nDone B.",
            "## User\n\nGoal C: Wire SAF export.",
            "## Claude\n\nDone C."
        ).joinToString("\n---\n")

        val customTailBrief = CompressionService.compressDeterministicLocal(
            markdownTranscript = transcript,
            providerLabel = "Claude",
            sourceUrl = "https://claude.ai/c/tail",
            verbatimTailTurns = 2
        )
        assertTrue(customTailBrief.contains("### Verbatim Tail Window (Last 2 Turns — 100% Untouched)"))

        val hop2 = CompressionService.compressDeterministicLocal(
            markdownTranscript = "## User\n\nGoal D: Final audit.",
            providerLabel = "Claude",
            sourceUrl = "https://claude.ai/c/tail2",
            previousHandoffBrief = customTailBrief,
            hopNumber = 2
        )
        val hop3 = CompressionService.compressDeterministicLocal(
            markdownTranscript = "## User\n\nGoal E: Ship.",
            providerLabel = "Claude",
            sourceUrl = "https://claude.ai/c/tail3",
            previousHandoffBrief = hop2,
            hopNumber = 3
        )
        // Nested turn sub-bullets stay indented and are not promoted to top-level bullets across hops
        assertFalse(hop3.contains("\n- Turn 1:"))
        assertFalse(hop3.contains("Hop #1 source:"))
        assertFalse(hop3.contains("Hop #2 source:"))
        assertTrue(hop3.contains("Hop #3 source:"))

        val variantLlmOutput = """
            <think>Hidden chain of thought</think>
            ### 1. Core Objective
            Build multi-account AI browser.
            ### 2. Locked Decisions
            Keep CookieManager untouched.
            ### 3. Exact Technical State
            CompressionService.kt updated.
            ### 4. Unresolved Bugs
            None.
            ### 5. Immediate Next Action
            Run unit tests.
        """.trimIndent()
        val repaired = CompressionService.validateAndRepairExternalSummary(
            candidateBrief = variantLlmOutput,
            cleanTranscript = transcript,
            combinedInput = transcript,
            providerLabel = "Claude",
            targetBudgetChars = 12_000,
            verbatimTailTurns = 2
        )!!
        assertFalse(repaired.contains("Hidden chain of thought"))
        assertTrue(CompressionService.hasFiveSectionHeadings(repaired))
        assertTrue(repaired.contains("### Verbatim Tail Window (Last 2 Turns — 100% Untouched)"))
        assertEquals(99, settings.verbatimTailTurns)
    }
}


