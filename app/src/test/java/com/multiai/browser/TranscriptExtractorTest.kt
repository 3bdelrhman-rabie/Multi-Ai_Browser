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
        assertTrue(hydrator.contains("promoteLazyResources"))
        assertTrue(hydrator.contains("characterData: true"))
    }

    @Test
    fun tier1SessionApiParsersWalkChatGptTreeClaudeMessagesAndDeepSeekHistoryCleanly() {
        val chatGptJson = """
            {
              "title": "Kotlin Coroutines Audit",
              "current_node": "n4",
              "mapping": {
                "root": { "id": "root", "parent": null, "message": null },
                "n1": {
                  "id": "n1",
                  "parent": "root",
                  "message": {
                    "author": { "role": "user" },
                    "content": { "content_type": "text", "parts": ["Explain structured concurrency"] }
                  }
                },
                "n2_abandoned": {
                  "id": "n2_abandoned",
                  "parent": "n1",
                  "message": {
                    "author": { "role": "assistant" },
                    "content": { "content_type": "text", "parts": ["Old abandoned branch"] }
                  }
                },
                "n3": {
                  "id": "n3",
                  "parent": "n1",
                  "message": {
                    "author": { "role": "assistant" },
                    "content": { "content_type": "text", "parts": ["Use `coroutineScope`:\n```kotlin\nsuspend fun load() = coroutineScope { }\n```"] }
                  }
                },
                "n4": {
                  "id": "n4",
                  "parent": "n3",
                  "message": {
                    "author": { "role": "user" },
                    "content": { "content_type": "text", "parts": ["Thanks!"] }
                  }
                }
              }
            }
        """.trimIndent()

        val chatGptParsed = TranscriptExtractor.parseChatGptConversationJson(chatGptJson)!!
        assertTrue(chatGptParsed.extractionTier == "session_api")
        assertTrue(chatGptParsed.messages.size == 3)
        assertTrue(chatGptParsed.codeBlockCount == 1)
        assertFalse(chatGptParsed.markdownContent.contains("Old abandoned branch"))
        assertTrue(chatGptParsed.markdownContent.contains("```kotlin\nsuspend fun load() = coroutineScope { }\n```"))

        val claudeJson = """
            {
              "name": "Room Migration",
              "current_leaf_message_uuid": "m2",
              "chat_messages": [
                {
                  "uuid": "m1",
                  "sender": "human",
                  "parent_message_uuid": "00000000-0000-4000-8000-000000000000",
                  "content": [{ "type": "text", "text": "How do I migrate Room v3 to v4?" }]
                },
                {
                  "uuid": "m2",
                  "sender": "assistant",
                  "parent_message_uuid": "m1",
                  "content": [{ "type": "text", "text": "Define `MIGRATION_3_4` cleanly." }]
                }
              ]
            }
        """.trimIndent()

        val claudeParsed = TranscriptExtractor.parseClaudeConversationJson(claudeJson)!!
        assertTrue(claudeParsed.extractionTier == "session_api")
        assertTrue(claudeParsed.messages.size == 2)
        assertTrue(claudeParsed.messages[0].role == "user")
        assertTrue(claudeParsed.messages[1].role == "assistant")

        val deepSeekJson = """
            {
              "data": {
                "biz_data": {
                  "chat_session": { "title": "WebView Cookie Jar" },
                  "chat_messages": [
                    { "role": "USER", "fragments": [{ "type": "REQUEST", "content": "Check CookieManager" }] },
                    { "role": "ASSISTANT", "fragments": [{ "type": "THINK", "content": "internal reasoning" }, { "type": "RESPONSE", "content": "Call flush()." }] }
                  ]
                }
              }
            }
        """.trimIndent()

        val dsParsed = TranscriptExtractor.parseDeepSeekHistoryJson(deepSeekJson)!!
        assertTrue(dsParsed.extractionTier == "session_api")
        assertTrue(dsParsed.messages.size == 2)
        assertFalse(dsParsed.markdownContent.contains("internal reasoning"))
        assertTrue(dsParsed.markdownContent.contains("Call flush()."))
    }

    @Test
    fun tier1FetchScriptAndTier2AstMarkdownSupportTablesBlockquotesAndSilentFallback() {
        val fetchScript = TranscriptExtractor.buildSessionApiFetchScript("chatgpt")
        assertTrue(fetchScript.contains("/api/auth/session"))
        assertTrue(fetchScript.contains("/backend-api/conversation/"))
        assertTrue(fetchScript.contains("/api/organizations"))
        assertTrue(fetchScript.contains("/api/v0/chat/history_messages"))
        assertTrue(fetchScript.contains("credentials: 'include'"))
        assertTrue(fetchScript.contains("finishFail"))

        val statusScript = TranscriptExtractor.buildSessionApiStatusScript()
        assertTrue(statusScript.contains("__multiAiSessionFetchState"))

        val profile = ScraperProfile(
            providerId = "chatgpt",
            displayName = "ChatGPT",
            hostPatterns = listOf("chatgpt.com"),
            messageTurnSelector = "article[data-testid^='conversation-turn-']",
            userMessageSelector = "[data-message-author-role='user']",
            assistantMessageSelector = "[data-message-author-role='assistant']",
            codeBlockSelector = "pre code, pre",
            stripSelectors = listOf("button")
        )
        val extractScript = TranscriptExtractor.buildExtractionScript(profile)
        assertTrue(extractScript.contains("walkTable"))
        assertTrue(extractScript.contains("tag === 'blockquote'"))
        assertTrue(extractScript.contains("tag === 'strong'"))
        assertTrue(extractScript.contains("tag === 'a'"))
        assertTrue(extractScript.contains("listContext.depth"))
    }

    @Test
    fun chatGptTier1HandlesCanvasReplayCitationsDilFallbackAndContinuations() {
        val complexJson = """
            {
              "title": "Canvas & Citations Audit",
              "current_node": "n_assist_cont",
              "mapping": {
                "root": { "id": "root", "parent": null, "message": null },
                "n_sys": {
                  "id": "n_sys",
                  "parent": "root",
                  "message": {
                    "author": { "role": "system" },
                    "content": { "content_type": "text", "parts": ["Hidden system prompt"] }
                  }
                },
                "n_user": {
                  "id": "n_user",
                  "parent": "n_sys",
                  "message": {
                    "author": { "role": "user" },
                    "metadata": { "attachments": [{ "name": "spec.md", "mime_type": "text/markdown" }] },
                    "content": { "content_type": "text", "parts": ["Build Canvas doc with citations"] }
                  }
                },
                "n_preamble": {
                  "id": "n_preamble",
                  "parent": "n_user",
                  "message": {
                    "author": { "role": "assistant" },
                    "content": { "content_type": "text", "parts": ["Thinking preamble to drop"] }
                  }
                },
                "n_thoughts": {
                  "id": "n_thoughts",
                  "parent": "n_preamble",
                  "message": {
                    "author": { "role": "assistant" },
                    "content": { "content_type": "thoughts", "thoughts": [] }
                  }
                },
                "n_canvas_create_call": {
                  "id": "n_canvas_create_call",
                  "parent": "n_thoughts",
                  "message": {
                    "author": { "role": "assistant" },
                    "recipient": "canmore.create_textdoc",
                    "content": {
                      "content_type": "code",
                      "text": "{\"name\":\"app.ts\",\"type\":\"code/typescript\",\"content\":\"const v = 1;\\nexport default v;\"}"
                    }
                  }
                },
                "n_canvas_create_res": {
                  "id": "n_canvas_create_res",
                  "parent": "n_canvas_create_call",
                  "message": {
                    "author": { "role": "tool", "name": "canmore.create_textdoc" },
                    "metadata": {
                      "canvas": {
                        "textdoc_id": "doc_1",
                        "textdoc_type": "code/typescript",
                        "title": "app.ts",
                        "version": 1
                      }
                    },
                    "content": { "content_type": "text", "parts": ["Created"] }
                  }
                },
                "n_canvas_update_call": {
                  "id": "n_canvas_update_call",
                  "parent": "n_canvas_create_res",
                  "message": {
                    "author": { "role": "assistant" },
                    "recipient": "canmore.update_textdoc",
                    "content": {
                      "content_type": "code",
                      "text": "{\"updates\":[{\"pattern\":\"const v = 1;\",\"replacement\":\"const v = 2;\",\"multiple\":false}]}"
                    }
                  }
                },
                "n_canvas_update_res": {
                  "id": "n_canvas_update_res",
                  "parent": "n_canvas_update_call",
                  "message": {
                    "author": { "role": "tool", "name": "canmore.update_textdoc" },
                    "metadata": {
                      "canvas": {
                        "textdoc_id": "doc_1",
                        "textdoc_type": "code/typescript",
                        "title": "app.ts",
                        "from_version": 1,
                        "version": 2
                      }
                    },
                    "content": { "content_type": "text", "parts": ["Updated"] }
                  }
                },
                "n_assist_main": {
                  "id": "n_assist_main",
                  "parent": "n_canvas_update_res",
                  "message": {
                    "author": { "role": "assistant" },
                    "recipient": "all",
                    "metadata": {
                      "model_dil_v2": {
                        "fallbackMarkdown": "Confirmed <escape>**bold**</escape> via [cite1] \uE200url\uE202Guide\uE202https://example.com/guide\uE201 and \uE200entity\uE202[\"library\",\"Kotlin\"]\uE201."
                      },
                      "content_references": [
                        {
                          "matched_text": "[cite1]",
                          "type": "webpage",
                          "items": [{ "title": "Kotlin Docs", "url": "https://kotlinlang.org", "attribution": "Kotlin" }]
                        },
                        {
                          "type": "sources_footnote",
                          "sources": [{ "title": "Official Spec", "url": "https://example.com/spec" }]
                        }
                      ]
                    },
                    "content": { "content_type": "text", "parts": ["Fallback unused text"] }
                  }
                },
                "n_assist_cont": {
                  "id": "n_assist_cont",
                  "parent": "n_assist_main",
                  "message": {
                    "author": { "role": "assistant" },
                    "recipient": "all",
                    "content": { "content_type": "text", "parts": [" Continuation sentence."] }
                  }
                }
              }
            }
        """.trimIndent()

        val parsed = TranscriptExtractor.parseChatGptConversationJson(complexJson)!!
        assertFalse(parsed.markdownContent.contains("Hidden system prompt"))
        assertFalse(parsed.markdownContent.contains("Thinking preamble to drop"))
        assertTrue(parsed.markdownContent.contains("- Attachment: spec.md"))
        assertTrue(parsed.markdownContent.contains("**Canvas Created: app.ts**"))
        assertTrue(parsed.markdownContent.contains("**Canvas Updated: app.ts**"))
        assertTrue(parsed.markdownContent.contains("const v = 2;"))
        assertTrue(parsed.markdownContent.contains("Confirmed **bold**"))
        assertTrue(parsed.markdownContent.contains("[Kotlin](<https://kotlinlang.org>)"))
        assertTrue(parsed.markdownContent.contains("[Guide](<https://example.com/guide>)"))
        assertTrue(parsed.markdownContent.contains("and Kotlin."))
        assertTrue(parsed.markdownContent.contains("Continuation sentence."))
        assertTrue(parsed.markdownContent.contains("**Sources:**"))
        assertTrue(parsed.markdownContent.contains("[Official Spec](<https://example.com/spec>)"))
        assertFalse(parsed.markdownContent.contains("\uE200"))
    }

    @Test
    fun tier1FetchScriptSupportsGptGizmosShareWorkspacesAndDeepSeekBranches() {
        val script = TranscriptExtractor.buildSessionApiFetchScript("chatgpt")
        assertTrue(script.contains("__reactRouterContext"))
        assertTrue(script.contains("/backend-api/share/"))
        assertTrue(script.contains("X-Authorization"))
        assertTrue(script.contains("/api/accounts/check/v4-2023-04-27"))
        assertTrue(script.contains("Chatgpt-Account-Id"))
        assertTrue(script.contains("<antml:thinking"))
        assertTrue(script.contains("current_message_id"))
        assertTrue(script.contains("ft !== 'SEARCH'"))
    }

    @Test
    fun tier2ScriptsAndDynamicFencesHandleReversedScrollersVirtualizedTurnsAndKatex() {
        val hydrator = TranscriptExtractor.buildScrollUpHydrationScript()
        assertTrue(hydrator.contains("createScrollPosition"))
        assertTrue(hydrator.contains("[data-app-action-timeline-scroll]"))
        assertTrue(hydrator.contains("overflowAnchor"))
        assertTrue(hydrator.contains("__multiAiHydratedTurnSnapshots"))

        val profile = ScraperProfile(
            providerId = "chatgpt",
            displayName = "ChatGPT",
            hostPatterns = listOf("chatgpt.com"),
            messageTurnSelector = "article[data-testid^='conversation-turn-'], [data-turn-key]",
            userMessageSelector = "[data-message-author-role='user'], .bg-user-message",
            assistantMessageSelector = "[data-message-author-role='assistant']",
            codeBlockSelector = "pre code, pre",
            stripSelectors = listOf("button")
        )
        val extractScript = TranscriptExtractor.buildExtractionScript(profile)
        assertTrue(extractScript.contains("extractKatexTex"))
        assertTrue(extractScript.contains("data-turn-key"))
        assertTrue(extractScript.contains(".bg-user-message"))
        assertTrue(extractScript.contains("__multiAiHydratedTurnSnapshots"))

        val nestedFenceMarkdown = TranscriptExtractor.formatTranscriptMarkdown(
            providerLabel = "ChatGPT",
            sourceUrl = "https://chatgpt.com/c/1",
            pageTitle = "Fence Test",
            messages = listOf(
                ExtractedMessage(
                    role = "assistant",
                    segments = listOf(
                        TranscriptSegment(
                            type = "code",
                            language = "markdown",
                            content = "Example:\n```kotlin\nprintln(1)\n```"
                        )
                    )
                )
            ),
            timestampMs = 1764004484000L
        )
        assertTrue(nestedFenceMarkdown.contains("````markdown"))
        assertTrue(nestedFenceMarkdown.contains("\n````"))
        val reparsed = TranscriptExtractor.splitMarkdownIntoSegments(
            "````markdown\nExample:\n```kotlin\nprintln(1)\n```\n````"
        )
        assertTrue(reparsed.size == 1 && reparsed[0].type == "code" && reparsed[0].language == "markdown")
    }

    @Test
    fun tier2ExtractionScriptAppliesTurndownWhitespaceFlankingInlineCodeListsImagesAndTables() {
        val profile = ScraperProfile(
            providerId = "claude",
            displayName = "Claude",
            hostPatterns = listOf("claude.ai"),
            messageTurnSelector = ".font-claude-response",
            userMessageSelector = "[data-testid='user-message']",
            assistantMessageSelector = ".font-claude-response",
            codeBlockSelector = "pre code, pre",
            stripSelectors = listOf("button")
        )
        val script = TranscriptExtractor.buildExtractionScript(profile)

        assertTrue(script.contains("formatTurndownInlineCode"))
        assertTrue(script.contains("escapeTurndownLinkDest"))
        assertTrue(script.contains("escapeTurndownLinkTitle"))
        assertTrue(script.contains("escapeTurndownImageAlt"))
        assertTrue(script.contains("wrapInlineDelimiter"))
        assertTrue(script.contains("joinMarkdownStrings"))
        assertTrue(script.contains("extractCellInlineMarkdown"))
        assertTrue(script.contains("tag === 'img'"))
        assertTrue(script.contains("getAttribute('start')"))
        assertTrue(script.contains("isPreWrapElement"))
    }

    @Test
    fun deepSeekTier1HandlesEnvelopeValidationBranchesFilesThinkTagsAndSearchCitations() {
        val errorEnvelope = """
            {
              "code": 0,
              "data": { "biz_code": 40003, "biz_msg": "Token expired", "biz_data": null }
            }
        """.trimIndent()
        assertTrue(TranscriptExtractor.parseDeepSeekHistoryJson(errorEnvelope) == null)

        val richPayload = """
            {
              "code": 0,
              "msg": "",
              "data": {
                "biz_code": 0,
                "biz_data": {
                  "chat_session": { "title": "DeepSeek Citations & Files", "current_message_id": 4 },
                  "chat_messages": [
                    {
                      "message_id": 1,
                      "parent_id": null,
                      "role": "USER",
                      "fragments": [{ "type": "FILE", "file_name": "schema.sql" }]
                    },
                    {
                      "message_id": 2,
                      "parent_id": 1,
                      "role": "ASSISTANT",
                      "fragments": [{ "type": "RESPONSE", "content": "ABANDONED_BRANCH" }]
                    },
                    {
                      "message_id": 3,
                      "parent_id": 1,
                      "role": "USER",
                      "content": "Check Kotlin 2.1 release <think>user scratch</think>"
                    },
                    {
                      "message_id": 4,
                      "parent_id": 3,
                      "role": "ASSISTANT",
                      "fragments": [
                        {
                          "type": "SEARCH",
                          "content": "Found 2 web pages",
                          "results": [
                            { "cite_index": 1, "title": "Kotlin 2.1 Docs", "site_name": "Kotlin", "url": "https://kotlinlang.org/docs/whatsnew21.html" }
                          ]
                        },
                        { "type": "THINK", "content": "hidden chain of thought" },
                        { "type": "RESPONSE", "content": "<think>inline tag</think>Kotlin 2.1 ships guard conditions [citation:1]." }
                      ]
                    }
                  ]
                }
              }
            }
        """.trimIndent()

        val parsed = TranscriptExtractor.parseDeepSeekHistoryJson(richPayload)!!
        assertTrue(parsed.messages.size == 3)
        assertTrue(parsed.markdownContent.contains("- Attachment: schema.sql"))
        assertFalse(parsed.markdownContent.contains("ABANDONED_BRANCH"))
        assertFalse(parsed.markdownContent.contains("Found 2 web pages"))
        assertFalse(parsed.markdownContent.contains("hidden chain of thought"))
        assertFalse(parsed.markdownContent.contains("inline tag"))
        assertFalse(parsed.markdownContent.contains("[citation:1]"))
        assertTrue(parsed.markdownContent.contains("([Kotlin](<https://kotlinlang.org/docs/whatsnew21.html>))"))
        assertTrue(parsed.markdownContent.contains("**Sources:**"))

        val fetchScript = TranscriptExtractor.buildSessionApiFetchScript("deepseek")
        assertTrue(fetchScript.contains("cache_version=0"))
        assertTrue(fetchScript.contains("Accept"))
        assertTrue(fetchScript.contains("biz_code !== 0"))
        assertTrue(fetchScript.contains("<think>"))
        assertTrue(fetchScript.contains("dsSearchSources"))
        assertTrue(fetchScript.contains("Thought\\s+for"))
    }

    @Test
    fun singleFileIntersectionHookGeminiHeadingsAndEscapedShareRouteStaySynced() {
        val hookScript = TranscriptExtractor.INTERSECTION_HOOK_SCRIPT
        assertTrue(hookScript.contains("window.IntersectionObserver"))
        assertTrue(hookScript.contains("__multiAiTriggerAllIntersections"))
        assertTrue(hookScript.contains("isIntersecting: true"))

        val hydrator = TranscriptExtractor.buildScrollUpHydrationScript(18_000L)
        assertTrue(hydrator.contains("__multiAiTriggerAllIntersections"))
        assertTrue(hydrator.contains("single-file-lazy-loaded"))
        assertTrue(hydrator.contains("attributes: true"))
        assertTrue(hydrator.contains("data-srcset"))

        val profile = ScraperProfile(
            providerId = "gemini",
            displayName = "Gemini",
            hostPatterns = listOf("gemini.google.com"),
            messageTurnSelector = "user-query, model-response",
            userMessageSelector = "user-query",
            assistantMessageSelector = "model-response",
            codeBlockSelector = "pre code",
            stripSelectors = listOf(".cdk-visually-hidden", ".query-label"),
            inputSelectors = listOf("rich-textarea div[contenteditable='true']"),
            fileInputSelector = "input[type='file']",
            quotaTriggers = QuotaTriggerConfig()
        )
        val extractionScript = TranscriptExtractor.buildExtractionScript(profile)
        assertTrue(extractionScript.contains("gemini said"))
        assertTrue(extractionScript.contains("أنت قلت"))
        assertTrue(extractionScript.contains("قال"))
        assertTrue(extractionScript.contains(".cdk-visually-hidden"))

        val chatGptFetchScript = TranscriptExtractor.buildSessionApiFetchScript("chatgpt")
        assertTrue(chatGptFetchScript.contains("routes/share.${'$'}shareId.(${'$'}action)"))
    }
}

