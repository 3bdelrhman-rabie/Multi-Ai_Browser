package com.multiai.browser

import com.multiai.browser.scraper.ExtractedMessage
import com.multiai.browser.scraper.ScraperProfile
import com.multiai.browser.scraper.TranscriptExtractor
import com.multiai.browser.scraper.TranscriptSegment
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class TranscriptExtractorTest {

    @Test
    fun formatsChronologicalMessagesAndTripleBacktickCodeBlocks() {
        val messages = listOf(
            ExtractedMessage(
                role = "user",
                segments = listOf(
                    TranscriptSegment(type = "text", language = "", content = "Write a Kotlin data class.")
                )
            ),
            ExtractedMessage(
                role = "assistant",
                segments = listOf(
                    TranscriptSegment(type = "text", language = "", content = "Here is a concise example:"),
                    TranscriptSegment(
                        type = "code",
                        language = "kotlin",
                        content = "data class Tab(val id: String, val url: String)"
                    )
                )
            )
        )

        val markdown = TranscriptExtractor.formatTranscriptMarkdown(
            providerLabel = "Claude",
            sourceUrl = "https://claude.ai/chat/123",
            pageTitle = "Kotlin Data Class",
            messages = messages,
            timestampMs = 1764004484000L
        )

        assertTrue(markdown.contains("## User"))
        assertTrue(markdown.contains("## Claude"))
        assertTrue(markdown.contains("```kotlin\ndata class Tab(val id: String, val url: String)\n```"))
        assertTrue(markdown.indexOf("## User") < markdown.indexOf("## Claude"))
    }

    @Test
    fun extractionScriptIncludesMainHeuristicFallbackAndParsesFlag() {
        val profile = ScraperProfile(
            providerId = "claude",
            displayName = "Claude",
            hostPatterns = listOf("claude.ai"),
            messageTurnSelector = "[data-testid='turn']",
            userMessageSelector = "[data-testid='user-msg']",
            assistantMessageSelector = "[data-testid='assistant-msg']",
            codeBlockSelector = "pre code, pre",
            stripSelectors = listOf("button")
        )
        val script = TranscriptExtractor.buildExtractionScript(profile)
        assertTrue(script.contains("document.querySelector('main')"))
        assertTrue(script.contains("usedHeuristicFallback"))

        val fallbackJson = """
            {
              "title": "Fallback Session",
              "url": "https://claude.ai/chat/fallback",
              "usedHeuristicFallback": true,
              "messages": [
                { "role": "user", "segments": [{ "type": "text", "language": "", "content": "Recover broken DOM" }] }
              ]
            }
        """.trimIndent()
        val parsed = TranscriptExtractor.parseEvaluateJavascriptResult(
            rawEvalResult = fallbackJson,
            providerId = "claude",
            providerLabel = "Claude #1",
            fallbackUrl = "https://claude.ai",
            fallbackTitle = "Claude"
        )
        assertTrue(parsed.usedHeuristicFallback)
        assertFalse(parsed.messages.isEmpty())
    }
}
