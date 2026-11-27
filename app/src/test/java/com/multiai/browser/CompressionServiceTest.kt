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
    }
}

