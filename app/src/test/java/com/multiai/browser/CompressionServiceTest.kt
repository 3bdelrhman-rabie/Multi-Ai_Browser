package com.multiai.browser

import com.multiai.browser.scraper.CompressionService
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class CompressionServiceTest {

    @Test
    fun zeroInfoLossPromptEnforcesSelfSufficientStateSnapshotAndFiveSections() {
        val prompt = CompressionService.ZERO_INFO_LOSS_SYSTEM_PROMPT
        assertTrue(prompt.contains("Self-Sufficient State Snapshot"))
        assertTrue(prompt.contains("STRIP all conversational pleasantries"))
        assertTrue(prompt.contains("active code snippet"))
        assertTrue(prompt.contains("exact file path"))
        assertTrue(prompt.contains("data schema"))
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
    fun deterministicLocalCompressorPreservesCodeBlocksFilePathsAllUsersAndStripsPleasantries() {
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

        assertTrue(brief.contains("## 1. Core Objective & Current Goal"))
        assertTrue(brief.contains("## 2. Locked Decisions & Constraints"))
        assertTrue(brief.contains("## 3. Exact Technical State (Code, File Paths, Variables, APIs)"))
        assertTrue(brief.contains("## 4. Unresolved Bugs / Edge Cases"))
        assertTrue(brief.contains("## 5. Immediate Next Action"))
        assertTrue(brief.contains("TopicEntity.kt"))
        assertTrue(brief.contains("WebViewPool.kt"))
        assertTrue(brief.contains("CompressionService.kt"))
        assertTrue(brief.contains("BrowserBars.kt"))
        assertTrue(brief.contains("Prompt 1:"))
        assertTrue(brief.contains("Prompt 5:"))
        assertTrue(brief.contains("val MAX_ACTIVE_WEBVIEWS = 2"))
        assertTrue(brief.contains("fun verifyPoolCap() = pool.size <= 2"))
        assertTrue(!brief.contains("Assistant reply 1 (early setup)."))
        assertTrue(!brief.contains("Sure!"))
        assertTrue(!brief.contains("Certainly!"))
        assertTrue(brief.contains("Assistant reply 2."))
        assertTrue(brief.contains("Assistant reply 5."))
    }
}
