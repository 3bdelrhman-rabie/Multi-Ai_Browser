package com.multiai.browser.scraper

import org.json.JSONArray
import org.json.JSONObject

data class PromptInjectionResult(
    val injected: Boolean,
    val matchedSelector: String?,
    val reason: String? = null
)

/**
 * Generates framework-aware `evaluateJavascript()` scripts to:
 * 1) Poll whether a target AI web page and its prompt editor are ready.
 * 2) Inject the wrapper instruction + compressed `handoff_brief.txt` into `<textarea>`,
 *    `div[contenteditable="true"]`, or ProseMirror editors using native value setters /
 *    `document.execCommand("insertText")` plus `input`, `change`, and `keyup` events so
 *    React/Vue/Angular enable the Send button WITHOUT auto-submitting.
 */
object HandoffInjector {

    const val RAW_MD_AUTO_SUGGEST_CHAR_LIMIT = 12_000

    /**
     * Defaults to OFF (Brief-Only Mode) when transferring to strict-quota providers like Claude
     * or when the raw transcript is >= 12,000 characters. Only auto-suggests ON if under 12,000
     * characters AND transferring to a non-strict-quota provider.
     */
    fun shouldDefaultAttachRawMd(
        rawTranscriptCharCount: Int,
        isStrictQuotaTarget: Boolean
    ): Boolean {
        if (isStrictQuotaTarget) return false
        return rawTranscriptCharCount in 1 until RAW_MD_AUTO_SUGGEST_CHAR_LIMIT
    }

    private val MARKDOWN_LINK_REGEX = Regex("\\[([^\\]]+)]\\((?:https?|content)://[^)\\s]+\\)")
    private val RAW_EXTERNAL_URL_REGEX = Regex("(?:https?|content)://[^\\s)>\"'`]+")

    fun stripExternalLinks(text: String): String {
        return text
            .replace(MARKDOWN_LINK_REGEX) { match -> match.groupValues[1] }
            .replace(RAW_EXTERNAL_URL_REGEX, "")
            .replace(Regex("\\(\\s*\\)"), "")
            .replace(Regex("[ \\t]{2,}"), " ")
            .replace(Regex(" \\n"), "\n")
            .trim()
    }

    fun buildTransferPrompt(
        handoffBriefContent: String,
        sourceProviderLabel: String,
        rawTranscriptFileName: String,
        attachRawMd: Boolean = false
    ): String {
        val cleanBrief = stripExternalLinks(handoffBriefContent)
        return buildString {
            appendLine("I am continuing an engineering conversation transferred from $sourceProviderLabel because the session hit a usage limit or required cross-model handoff.")
            if (attachRawMd) {
                appendLine("Below is the Self-Sufficient State Snapshot brief alongside the attached raw transcript file `$rawTranscriptFileName`. Review all 5 sections carefully and await my next instruction:")
            } else {
                appendLine("Below is the Self-Sufficient State Snapshot handoff brief (Brief-Only Mode to preserve your quota; raw `.md` omitted because active code, file paths, schemas, and constraints are preserved verbatim). Review all 5 sections and await my next instruction:")
            }
            appendLine()
            append(cleanBrief)
        }.trimEnd()
    }

    fun buildAttachMarkdownFileScript(
        profile: ScraperProfile,
        fileName: String,
        fileContent: String
    ): String {
        val selectorsJson = JSONArray(
            profile.inputSelectors.ifEmpty { ScraperProfile.DEFAULT_INPUT_SELECTORS }
        ).toString()
        val fileSelector = JSONObject.quote(profile.fileInputSelector ?: "input[type='file']")
        val quotedName = JSONObject.quote(fileName)
        val quotedContent = JSONObject.quote(fileContent)

        return """
            (function() {
              try {
                var content = $quotedContent;
                var fileName = $quotedName;
                var file = new File([content], fileName, { type: 'text/markdown' });
                var dt = new DataTransfer();
                dt.items.add(file);

                var selectors = $selectorsJson;
                var target = null;
                for (var i = 0; i < selectors.length; i++) {
                  var el = document.querySelector(selectors[i]);
                  if (el && !el.disabled) {
                    target = el;
                    break;
                  }
                }

                var pasted = false;
                if (target) {
                  target.focus();
                  var pasteEvt;
                  try {
                    pasteEvt = new ClipboardEvent('paste', {
                      bubbles: true,
                      cancelable: true,
                      clipboardData: dt
                    });
                  } catch (_) {
                    pasteEvt = new Event('paste', { bubbles: true, cancelable: true });
                  }
                  try {
                    if (!pasteEvt.clipboardData || !pasteEvt.clipboardData.files || pasteEvt.clipboardData.files.length === 0) {
                      Object.defineProperty(pasteEvt, 'clipboardData', { value: dt });
                    }
                  } catch (_) {}
                  target.dispatchEvent(pasteEvt);
                  pasted = true;
                }

                var inputMatched = false;
                var seenInputs = [];
                var matchedInputs = document.querySelectorAll($fileSelector + ", input[type='file']");
                for (var j = 0; j < matchedInputs.length; j++) {
                  var fileInput = matchedInputs[j];
                  if (!fileInput || seenInputs.indexOf(fileInput) !== -1) continue;
                  seenInputs.push(fileInput);
                  try {
                    fileInput.files = dt.files;
                    fileInput.dispatchEvent(new Event('input', { bubbles: true }));
                    fileInput.dispatchEvent(new Event('change', { bubbles: true }));
                    inputMatched = true;
                  } catch (_) {}
                }

                return JSON.stringify({
                  attached: Boolean(pasted || inputMatched),
                  pasted: pasted,
                  inputMatched: inputMatched
                });
              } catch (e) {
                return JSON.stringify({
                  attached: false,
                  pasted: false,
                  inputMatched: false,
                  reason: String(e && e.message ? e.message : e)
                });
              }
            })();
        """.trimIndent()
    }

    fun buildClickFileInputScript(profile: ScraperProfile): String {
        val fileSelector = JSONObject.quote(profile.fileInputSelector ?: "input[type='file']")
        return """
            (function() {
              try {
                var input = document.querySelector($fileSelector) || document.querySelector("input[type='file']");
                if (input) {
                  input.click();
                  return JSON.stringify({ clicked: true });
                }
                var attachBtn = document.querySelector("button[aria-label*='Attach' i], button[aria-label*='Upload' i], button[data-testid*='attach' i]");
                if (attachBtn) {
                  attachBtn.click();
                  return JSON.stringify({ clicked: true, via: 'button' });
                }
                return JSON.stringify({ clicked: false, reason: 'No file input found on page' });
              } catch (e) {
                return JSON.stringify({ clicked: false, reason: String(e && e.message ? e.message : e) });
              }
            })();
        """.trimIndent()
    }

    fun buildReadyCheckScript(profile: ScraperProfile): String {
        val selectorsJson = JSONArray(
            profile.inputSelectors.ifEmpty { ScraperProfile.DEFAULT_INPUT_SELECTORS }
        ).toString()

        return """
            (function() {
              try {
                if (document.readyState !== 'interactive' && document.readyState !== 'complete') {
                  return JSON.stringify({ ready: false, selector: null });
                }
                const selectors = $selectorsJson;
                for (let i = 0; i < selectors.length; i++) {
                  const el = document.querySelector(selectors[i]);
                  if (el && !el.disabled && el.offsetParent !== null) {
                    return JSON.stringify({ ready: true, selector: selectors[i] });
                  }
                }
                // Fallback if offsetParent is null due to fixed/shadow layout
                for (let i = 0; i < selectors.length; i++) {
                  const el = document.querySelector(selectors[i]);
                  if (el && !el.disabled) {
                    return JSON.stringify({ ready: true, selector: selectors[i] });
                  }
                }
                return JSON.stringify({ ready: false, selector: null });
              } catch (e) {
                return JSON.stringify({ ready: false, selector: null });
              }
            })();
        """.trimIndent()
    }

    fun buildInjectPromptScript(
        profile: ScraperProfile,
        promptText: String
    ): String {
        val selectorsJson = JSONArray(
            profile.inputSelectors.ifEmpty { ScraperProfile.DEFAULT_INPUT_SELECTORS }
        ).toString()
        val quotedPrompt = JSONObject.quote(promptText)

        return """
            (function() {
              try {
                const selectors = $selectorsJson;
                const prompt = $quotedPrompt;
                let target = null;
                let matchedSelector = null;

                for (let i = 0; i < selectors.length; i++) {
                  const candidate = document.querySelector(selectors[i]);
                  if (candidate && !candidate.disabled) {
                    target = candidate;
                    matchedSelector = selectors[i];
                    break;
                  }
                }

                if (!target) {
                  return JSON.stringify({
                    injected: false,
                    matchedSelector: null,
                    reason: 'No matching prompt input element found'
                  });
                }

                target.focus();
                const tag = (target.tagName || '').toLowerCase();

                if (tag === 'textarea' || tag === 'input') {
                  const proto = tag === 'textarea'
                    ? window.HTMLTextAreaElement.prototype
                    : window.HTMLInputElement.prototype;
                  const descriptor = Object.getOwnPropertyDescriptor(proto, 'value');
                  if (descriptor && typeof descriptor.set === 'function') {
                    descriptor.set.call(target, prompt);
                  } else {
                    target.value = prompt;
                  }
                } else {
                  // ContentEditable / ProseMirror / rich-textarea handling
                  const selection = window.getSelection();
                  if (selection) {
                    const range = document.createRange();
                    range.selectNodeContents(target);
                    selection.removeAllRanges();
                    selection.addRange(range);
                  }
                  let inserted = false;
                  try {
                    inserted = document.execCommand('insertText', false, prompt);
                  } catch (_) {
                    inserted = false;
                  }
                  if (!inserted || !target.textContent || target.textContent.trim().length === 0) {
                    target.textContent = prompt;
                  }
                }

                try {
                  target.dispatchEvent(new InputEvent('input', {
                    bubbles: true,
                    cancelable: true,
                    inputType: 'insertText',
                    data: prompt
                  }));
                } catch (_) {
                  target.dispatchEvent(new Event('input', { bubbles: true }));
                }
                target.dispatchEvent(new Event('change', { bubbles: true }));
                target.dispatchEvent(new KeyboardEvent('keyup', {
                  bubbles: true,
                  key: ' ',
                  code: 'Space'
                }));

                return JSON.stringify({
                  injected: true,
                  matchedSelector: matchedSelector,
                  reason: null
                });
              } catch (err) {
                return JSON.stringify({
                  injected: false,
                  matchedSelector: null,
                  reason: String(err && err.message ? err.message : err)
                });
              }
            })();
        """.trimIndent()
    }

    fun parseReadyCheckResult(rawEvalResult: String?): Boolean {
        val unwrapped = unwrapEvaluateJavascriptJson(rawEvalResult) ?: return false
        return try {
            JSONObject(unwrapped).optBoolean("ready", false)
        } catch (_: Exception) {
            false
        }
    }

    fun parseInjectionResult(rawEvalResult: String?): PromptInjectionResult {
        val unwrapped = unwrapEvaluateJavascriptJson(rawEvalResult)
            ?: return PromptInjectionResult(
                injected = false,
                matchedSelector = null,
                reason = "Empty WebView evaluation result"
            )
        return try {
            val obj = JSONObject(unwrapped)
            PromptInjectionResult(
                injected = obj.optBoolean("injected", false),
                matchedSelector = obj.optString("matchedSelector").takeIf { it.isNotBlank() },
                reason = obj.optString("reason").takeIf { it.isNotBlank() && it != "null" }
            )
        } catch (e: Exception) {
            PromptInjectionResult(
                injected = false,
                matchedSelector = null,
                reason = e.localizedMessage
            )
        }
    }

    private fun unwrapEvaluateJavascriptJson(raw: String?): String? {
        val trimmed = raw?.trim().orEmpty()
        if (trimmed.isEmpty() || trimmed == "null") return null
        return if (trimmed.startsWith("\"") && trimmed.endsWith("\"")) {
            org.json.JSONTokener(trimmed).nextValue()?.toString()
        } else {
            trimmed
        }
    }
}
