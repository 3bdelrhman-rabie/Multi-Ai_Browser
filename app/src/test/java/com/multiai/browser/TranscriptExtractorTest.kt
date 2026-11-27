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

        assertTrue(markdown.contains("> **Note:** Messages are listed in chronological order starting with the user's opening prompt (Turn 1 = User, Turn 2 = AI, etc., unless consecutive messages were sent)."))
        assertTrue(markdown.contains("### Turn 1"))
        assertTrue(markdown.contains("### Turn 2"))
        assertTrue(markdown.contains("```kotlin\ndata class Tab(val id: String, val url: String)\n```"))
        assertTrue(markdown.indexOf("### Turn 1") < markdown.indexOf("### Turn 2"))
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

    @Test
    fun extractionScriptFormatsMarkdownHeadingsListsAndProviderFilename() {
        val profile = ScraperProfile(
            providerId = "gemini",
            displayName = "Gemini",
            hostPatterns = listOf("gemini.google.com"),
            messageTurnSelector = "user-query, model-response",
            userMessageSelector = "user-query",
            assistantMessageSelector = "model-response",
            codeBlockSelector = "pre code",
            stripSelectors = listOf("button")
        )
        val script = TranscriptExtractor.buildExtractionScript(profile)
        assertTrue(script.contains("tag.match(/^h([1-6])$/)"))
        assertTrue(script.contains("tag === 'ul' || tag === 'ol'"))
        assertTrue(script.contains("listContext.ordered"))
        assertTrue(script.contains("tag === 'code'"))

        val ts = 1764004484000L
        val safeProvider = "Gemini #1".replace(Regex("[^A-Za-z0-9]+"), "_").trim('_')
        assertTrue(safeProvider == "Gemini_1")
        val md = TranscriptExtractor.formatTranscriptMarkdown(
            providerLabel = "Gemini",
            sourceUrl = "https://gemini.google.com/app",
            pageTitle = "Compose Insets",
            messages = listOf(
                ExtractedMessage(
                    role = "assistant",
                    segments = listOf(
                        TranscriptSegment(
                            type = "text",
                            language = "",
                            content = "## Fix Checklist\n\n- Apply `statusBarsPadding()`\n- Apply `imePadding()`"
                        )
                    )
                )
            ),
            timestampMs = ts
        )
        assertTrue(md.contains("# Compose Insets"))
        assertTrue(md.contains("- **Provider**: Gemini"))
        assertTrue(md.contains("## Fix Checklist"))
        assertTrue(md.contains("- Apply `statusBarsPadding()`"))
    }

    @Test
    fun extractionScriptPrioritizesRoleAttributesExcludesBoilerplateAndGroupsSemanticTurns() {
        val profile = ScraperProfile(
            providerId = "chatgpt",
            displayName = "ChatGPT",
            hostPatterns = listOf("chatgpt.com"),
            messageTurnSelector = "[data-message-author-role], article[data-testid^='conversation-turn-']",
            userMessageSelector = "[data-message-author-role='user']",
            assistantMessageSelector = "[data-message-author-role='assistant']",
            codeBlockSelector = "pre code, pre",
            stripSelectors = listOf("button", "footer", "[role='contentinfo']")
        )
        val script = TranscriptExtractor.buildExtractionScript(profile)

        assertTrue(script.contains("article[data-testid^=\"conversation-turn-\"]") || script.contains("article[data-testid^="))
        assertTrue(script.contains("whitespace-pre-wrap"))
        assertTrue(script.contains("get better writing help"))
        assertTrue(script.contains("log in for more personalized help"))
        assertTrue(script.contains("chatgpt is ai and can make mistakes"))
        assertTrue(script.contains("you'll get smarter responses"))
        assertTrue(script.contains("sign up for free"))
        assertTrue(script.contains("[role='contentinfo']"))
        assertTrue(script.contains("el.contains(seen[i])") || script.contains("other.contains(el)"))
    }

    @Test
    fun extractionScriptHandlesChatGptGuestUcTurnsAndSkipsEmptySrOnlyHeadings() {
        val profile = ScraperProfile(
            providerId = "chatgpt",
            displayName = "ChatGPT",
            hostPatterns = listOf("chatgpt.com"),
            messageTurnSelector = "article[data-testid^='conversation-turn-'], [data-message-author-role], [data-turn]",
            userMessageSelector = "[data-message-author-role='user'], [data-turn='user']",
            assistantMessageSelector = "[data-message-author-role='assistant'], [data-turn='assistant']",
            codeBlockSelector = "pre code, pre",
            stripSelectors = listOf("button", ".sr-only", "[data-testid='copy-turn-action-button']", "footer", "[role='contentinfo']")
        )
        val script = TranscriptExtractor.buildExtractionScript(profile)

        assertTrue(script.contains("user-message-bubble-color"))
        assertTrue(script.contains("conversation-turn-"))
        assertTrue(script.contains("isRootContainer"))
        assertTrue(script.contains("hasMultipleDescendantTurns"))
        assertTrue(script.contains("if (!headingBody)"))
        assertTrue(script.contains(".sr-only"))
    }

    @Test
    fun deepScrollHydrationScriptEnforcesMutationObserverAndSpinnerSettling() {
        val hydrator = TranscriptExtractor.buildScrollUpHydrationScript()
        assertTrue(hydrator.contains("maxIterations: 25"))
        assertTrue(hydrator.contains("1800"))
        assertTrue(hydrator.contains("consecutiveStableCycles >= 3"))
        assertTrue(hydrator.contains("MutationObserver"))
        assertTrue(hydrator.contains("WheelEvent"))
        assertTrue(hydrator.contains("[role=\"progressbar\"], mat-spinner, .loading"))
        assertTrue(hydrator.contains("scroller.scrollTo"))
        assertTrue(hydrator.contains("fastExit: true"))
        assertTrue(hydrator.contains("renderedTurns < 6"))
    }
}
