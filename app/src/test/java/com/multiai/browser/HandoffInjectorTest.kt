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
}
