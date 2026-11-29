package com.multiai.browser

import com.multiai.browser.scraper.HandoffInjector
import com.multiai.browser.scraper.ScraperProfile
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class HandoffInjectorTest {

    @Test
    fun quotaAwareRawMdDefaultAndTransferPromptWorkCorrectly() {
        // Strict-quota providers like Claude ALWAYS default OFF even below 12,000 chars
        assertFalse(HandoffInjector.shouldDefaultAttachRawMd(4_500, isStrictQuotaTarget = true))
        assertFalse(HandoffInjector.shouldDefaultAttachRawMd(15_000, isStrictQuotaTarget = true))
        // Non-strict providers only auto-suggest ON when under 12,000 chars
        assertTrue(HandoffInjector.shouldDefaultAttachRawMd(4_500, isStrictQuotaTarget = false))
        assertFalse(HandoffInjector.shouldDefaultAttachRawMd(12_000, isStrictQuotaTarget = false))
        assertFalse(HandoffInjector.shouldDefaultAttachRawMd(25_000, isStrictQuotaTarget = false))

        val briefOnlyPrompt = HandoffInjector.buildTransferPrompt(
            handoffBriefContent = "## 1. Core Objective & Current Goal\nBuild Step 5",
            sourceProviderLabel = "ChatGPT",
            rawTranscriptFileName = "chat_transcript_20261124_180000.md",
            attachRawMd = false
        )
        assertTrue(briefOnlyPrompt.contains("Brief-Only Mode"))
        assertTrue(briefOnlyPrompt.contains("## 1. Core Objective & Current Goal"))
        assertFalse(briefOnlyPrompt.contains("chat_transcript_20261124_180000.md"))

        val withRawPrompt = HandoffInjector.buildTransferPrompt(
            handoffBriefContent = "## 1. Core Objective & Current Goal\nBuild Step 5",
            sourceProviderLabel = "ChatGPT",
            rawTranscriptFileName = "chat_transcript_20261124_180000.md",
            attachRawMd = true
        )
        assertTrue(withRawPrompt.contains("transferred from ChatGPT"))
        assertTrue(withRawPrompt.contains("chat_transcript_20261124_180000.md"))
        assertTrue(withRawPrompt.contains("## 1. Core Objective & Current Goal"))
    }

    @Test
    fun injectScriptUsesNativeSetterExecCommandAndEventsWithoutAutoSubmit() {
        val profile = ScraperProfile(
            providerId = "claude",
            displayName = "Claude",
            hostPatterns = listOf("claude.ai"),
            messageTurnSelector = "",
            userMessageSelector = "",
            assistantMessageSelector = "",
            codeBlockSelector = "pre code",
            stripSelectors = emptyList(),
            inputSelectors = listOf("div.ProseMirror[contenteditable='true']", "textarea")
        )

        val script = HandoffInjector.buildInjectPromptScript(profile, "Test handoff brief")
        assertTrue(script.contains("HTMLTextAreaElement.prototype"))
        assertTrue(script.contains("execCommand('insertText'"))
        assertTrue(script.contains("new InputEvent('input'"))
        assertTrue(script.contains("new Event('change'"))
        assertTrue(script.contains("new KeyboardEvent('keyup'"))
        assertTrue(script.contains("div.ProseMirror[contenteditable='true']"))
        assertFalse(script.contains(".submit("))
    }

    @Test
    fun transferPromptStripsExternalHttpLinksCleanly() {
        val cleaned = HandoffInjector.stripExternalLinks(
            "Source: https://chatgpt.com/c/12345 and content://media/1 plus BrowserViewModel.kt"
        )
        assertFalse(cleaned.contains("https://"))
        assertFalse(cleaned.contains("content://"))
        assertTrue(cleaned.contains("BrowserViewModel.kt"))

        val prompt = HandoffInjector.buildTransferPrompt(
            handoffBriefContent = "Source Chat: https://claude.ai/chat/abc\nKeep File: HandoffInjector.kt",
            sourceProviderLabel = "Claude #1",
            rawTranscriptFileName = "chat.md",
            attachRawMd = false
        )
        assertFalse(prompt.contains("https://claude.ai"))
        assertTrue(prompt.contains("HandoffInjector.kt"))
    }

    @Test
    fun scriptsSupportShadowDomBeforeInputPasteFallbackAndDragDropAttachment() {
        val profile = ScraperProfile(
            providerId = "chatgpt",
            displayName = "ChatGPT",
            hostPatterns = listOf("chatgpt.com"),
            messageTurnSelector = "",
            userMessageSelector = "",
            assistantMessageSelector = "",
            codeBlockSelector = "pre code",
            stripSelectors = emptyList(),
            inputSelectors = listOf("#prompt-textarea", "textarea")
        )

        val readyScript = HandoffInjector.buildReadyCheckScript(profile)
        assertTrue(readyScript.contains("shadowRoot"))
        assertTrue(readyScript.contains("isVisibleEditable"))

        val injectScript = HandoffInjector.buildInjectPromptScript(profile, "Line 1\nLine 2")
        assertTrue(injectScript.contains("beforeinput"))
        assertTrue(injectScript.contains("ClipboardEvent"))
        assertTrue(injectScript.contains("_valueTracker"))
        assertTrue(injectScript.contains("collapse(false)"))

        val attachScript = HandoffInjector.buildAttachMarkdownFileScript(profile, "brief.md", "# Test")
        assertTrue(attachScript.contains("HTMLInputElement.prototype"))
        assertTrue(attachScript.contains("dragenter"))
        assertTrue(attachScript.contains("DragEvent"))
    }

    @Test
    fun upgradedScriptsCoverIframeTraversalVisibilityGuardsImeTrustedParagraphsAndMarkdownFileFilter() {
        assertTrue(HandoffInjector.isFileChooserCompatibleWithMarkdown(null))
        assertTrue(HandoffInjector.isFileChooserCompatibleWithMarkdown(emptyArray()))
        assertTrue(HandoffInjector.isFileChooserCompatibleWithMarkdown(arrayOf("*/*", "image/*")))
        assertTrue(HandoffInjector.isFileChooserCompatibleWithMarkdown(arrayOf(".md, text/markdown")))
        assertFalse(HandoffInjector.isFileChooserCompatibleWithMarkdown(arrayOf("image/*", "video/*")))

        val parsed = HandoffInjector.parseAttachmentResult(
            "{\"attached\":true,\"pasted\":true,\"pasteHandled\":false,\"inputMatched\":true,\"matchedInputCount\":1,\"dropped\":false}"
        )
        assertTrue(parsed.attached)
        assertTrue(parsed.pasted)
        assertFalse(parsed.pasteHandled)
        assertTrue(parsed.inputMatched)
        assertTrue(parsed.matchedInputCount == 1)

        val profile = ScraperProfile(
            providerId = "gemini",
            displayName = "Gemini",
            hostPatterns = listOf("gemini.google.com"),
            messageTurnSelector = "",
            userMessageSelector = "",
            assistantMessageSelector = "",
            codeBlockSelector = "pre code",
            stripSelectors = emptyList(),
            inputSelectors = listOf("rich-textarea div.ql-editor[contenteditable='true']")
        )

        val readyScript = HandoffInjector.buildReadyCheckScript(profile)
        assertTrue(readyScript.contains("contentDocument"))
        assertTrue(readyScript.contains("getComputedStyle"))
        assertTrue(readyScript.contains("aria-disabled"))
        assertTrue(readyScript.contains("inert"))

        val injectScript = HandoffInjector.buildInjectPromptScript(profile, "Paragraph 1\n\nParagraph 2")
        assertTrue(injectScript.contains("compositionend"))
        assertTrue(injectScript.contains("didApplyPrompt"))
        assertTrue(injectScript.contains("applyTrustedParagraphDom"))
        assertTrue(injectScript.contains("ql-blank"))
        assertTrue(injectScript.contains("composed: true"))
        assertFalse(injectScript.contains("innerHTML"))
        assertFalse(injectScript.contains(".submit("))

        val attachScript = HandoffInjector.buildAttachMarkdownFileScript(profile, "handoff.md", "# Snapshot")
        assertTrue(attachScript.contains("isCompatibleFileInput"))
        assertTrue(attachScript.contains("pasteHandled"))
        assertTrue(attachScript.contains("!pasteHandled && !inputMatched"))
        assertTrue(attachScript.contains("matchedInputCount"))
    }
}
