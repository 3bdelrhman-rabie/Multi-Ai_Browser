package com.multiai.browser.scraper

import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

data class TranscriptSegment(
    val type: String, // "text" or "code"
    val language: String,
    val content: String
)

data class ExtractedMessage(
    val role: String, // "user" or "assistant"
    val segments: List<TranscriptSegment>
)

data class ExtractedTranscript(
    val providerId: String,
    val providerLabel: String,
    val sourceUrl: String,
    val pageTitle: String,
    val messages: List<ExtractedMessage>,
    val codeBlockCount: Int,
    val markdownContent: String,
    val usedHeuristicFallback: Boolean = false
)

/**
 * Generates DOM extraction JavaScript for [android.webkit.WebView.evaluateJavascript] and
 * formats extracted user messages, AI responses, and `<pre><code>` blocks into triple-backtick
 * Markdown in chronological order. Includes a universal `<main>` heuristic fallback walker
 * whenever configured provider CSS selectors return zero messages.
 */
object TranscriptExtractor {

    fun buildExtractionScript(profile: ScraperProfile): String {
        val configJson = JSONObject().apply {
            put("providerId", profile.providerId)
            put("messageTurnSelector", profile.messageTurnSelector)
            put("userMessageSelector", profile.userMessageSelector)
            put("assistantMessageSelector", profile.assistantMessageSelector)
            put("codeBlockSelector", profile.codeBlockSelector)
            put("stripSelectors", JSONArray(profile.stripSelectors))
        }.toString()

        return """
            (function() {
              try {
                var cfg = $configJson;

                function matchesAny(el, selector) {
                  if (!el || el.nodeType !== 1 || !selector) return false;
                  try { return el.matches(selector); } catch (e) { return false; }
                }

                function querySafe(root, selector) {
                  if (!selector) return [];
                  try { return Array.prototype.slice.call(root.querySelectorAll(selector)); }
                  catch (e) { return []; }
                }

                function detectLanguage(preEl, codeEl) {
                  var targets = [codeEl, preEl].filter(Boolean);
                  for (var i = 0; i < targets.length; i++) {
                    var cls = targets[i].className || '';
                    if (typeof cls === 'string') {
                      var m = cls.match(/(?:language-|lang-)([a-zA-Z0-9_+-]+)/);
                      if (m && m[1]) return m[1].toLowerCase();
                    }
                    var dataLang = targets[i].getAttribute && (targets[i].getAttribute('data-language') || targets[i].getAttribute('data-lang'));
                    if (dataLang) return String(dataLang).toLowerCase();
                  }
                  return '';
                }

                function extractSegments(rootEl) {
                  var clone = rootEl.cloneNode(true);
                  if (cfg.stripSelectors && cfg.stripSelectors.length) {
                    for (var s = 0; s < cfg.stripSelectors.length; s++) {
                      var noise = querySafe(clone, cfg.stripSelectors[s]);
                      noise.forEach(function(n) { n.remove(); });
                    }
                  }

                  var segments = [];
                  var textBuffer = [];

                  function flushText() {
                    var joined = textBuffer.join('').replace(/\n{3,}/g, '\n\n').trim();
                    if (joined) {
                      segments.push({ type: 'text', language: '', content: joined });
                    }
                    textBuffer = [];
                  }

                  function walk(node, listContext) {
                    if (!node) return;
                    if (node.nodeType === 3) {
                      textBuffer.push(node.nodeValue || '');
                      return;
                    }
                    if (node.nodeType !== 1) return;

                    var tag = (node.tagName || '').toLowerCase();
                    if (tag === 'pre') {
                      flushText();
                      var codeEl = node.querySelector('code');
                      var lang = detectLanguage(node, codeEl);
                      var codeText = (codeEl ? codeEl.textContent : node.textContent) || '';
                      codeText = codeText.replace(/^\n+|\n+$/g, '');
                      if (codeText.length > 0) {
                        segments.push({ type: 'code', language: lang, content: codeText });
                      }
                      return;
                    }

                    if (tag === 'code') {
                      var inlineText = (node.textContent || '').trim();
                      if (inlineText) {
                        if (inlineText.indexOf('`') !== -1) {
                          textBuffer.push('`` ' + inlineText + ' ``');
                        } else {
                          textBuffer.push('`' + inlineText + '`');
                        }
                      }
                      return;
                    }

                    if (tag === 'br') {
                      textBuffer.push('\n');
                      return;
                    }

                    var headingMatch = tag.match(/^h([1-6])$/);
                    if (headingMatch) {
                      if (textBuffer.length > 0) textBuffer.push('\n');
                      var hashes = '';
                      var level = parseInt(headingMatch[1], 10);
                      for (var h = 0; h < level; h++) hashes += '#';
                      textBuffer.push(hashes + ' ');
                      for (var hc = 0; hc < node.childNodes.length; hc++) {
                        walk(node.childNodes[hc], listContext);
                      }
                      textBuffer.push('\n\n');
                      return;
                    }

                    if (tag === 'ul' || tag === 'ol') {
                      if (textBuffer.length > 0) textBuffer.push('\n');
                      var childIndex = 0;
                      for (var lc = 0; lc < node.childNodes.length; lc++) {
                        var childNode = node.childNodes[lc];
                        if (childNode.nodeType === 1 && (childNode.tagName || '').toLowerCase() === 'li') {
                          childIndex += 1;
                          walk(childNode, { ordered: tag === 'ol', index: childIndex });
                        } else {
                          walk(childNode, listContext);
                        }
                      }
                      textBuffer.push('\n');
                      return;
                    }

                    if (tag === 'li') {
                      if (textBuffer.length > 0 && textBuffer[textBuffer.length - 1] !== '\n') {
                        textBuffer.push('\n');
                      }
                      var prefix = (listContext && listContext.ordered)
                        ? (listContext.index + '. ')
                        : '- ';
                      textBuffer.push(prefix);
                      for (var ic = 0; ic < node.childNodes.length; ic++) {
                        walk(node.childNodes[ic], listContext);
                      }
                      textBuffer.push('\n');
                      return;
                    }

                    var isBlock = /^(p|div|blockquote|section|article|tr)$/.test(tag);
                    if (isBlock && textBuffer.length > 0) {
                      textBuffer.push('\n');
                    }

                    for (var c = 0; c < node.childNodes.length; c++) {
                      walk(node.childNodes[c], listContext);
                    }

                    if (isBlock) {
                      textBuffer.push('\n');
                    }
                  }

                  walk(clone, null);
                  flushText();
                  return segments;
                }

                function isElementVisible(el) {
                  if (!el || el.nodeType !== 1) return false;
                  if (el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true') return false;
                  if (typeof window.getComputedStyle === 'function') {
                    var style = window.getComputedStyle(el);
                    if (style && (style.display === 'none' || style.visibility === 'hidden')) return false;
                  }
                  return true;
                }

                function isChromeNode(el) {
                  if (!el || el.nodeType !== 1) return true;
                  var tag = (el.tagName || '').toLowerCase();
                  if (/^(nav|header|footer|aside|form|script|style|noscript|textarea|input|select)$/.test(tag)) {
                    return true;
                  }
                  if (el.closest && el.closest("nav, header, footer, aside, form, [role='alert'], [contenteditable='true']")) {
                    return true;
                  }
                  return false;
                }

                function inferHeuristicRole(el, index) {
                  var attrText = [
                    el.getAttribute('data-author') || '',
                    el.getAttribute('data-role') || '',
                    el.getAttribute('data-message-author-role') || '',
                    el.getAttribute('data-testid') || '',
                    typeof el.className === 'string' ? el.className : '',
                    el.getAttribute('aria-label') || ''
                  ].join(' ').toLowerCase();
                  if (/\buser\b|human|prompt|question/.test(attrText)) return 'user';
                  if (/assistant|model|claude|gpt|gemini|deepseek|bot|response/.test(attrText)) return 'assistant';
                  return index % 2 === 0 ? 'user' : 'assistant';
                }

                var userNodes = querySafe(document, cfg.userMessageSelector);
                var assistantNodes = querySafe(document, cfg.assistantMessageSelector);
                var seen = [];
                var items = [];
                var usedHeuristicFallback = false;

                function pushUnique(el, role) {
                  if (seen.indexOf(el) !== -1) return;
                  for (var i = 0; i < seen.length; i++) {
                    if (seen[i].contains(el)) return;
                  }
                  seen.push(el);
                  items.push({ el: el, role: role });
                }

                userNodes.forEach(function(el) { pushUnique(el, 'user'); });
                assistantNodes.forEach(function(el) { pushUnique(el, 'assistant'); });

                // Secondary fallback: combined messageTurnSelector
                if (items.length === 0 && cfg.messageTurnSelector) {
                  querySafe(document, cfg.messageTurnSelector).forEach(function(el) {
                    var role = matchesAny(el, cfg.userMessageSelector) ? 'user' : 'assistant';
                    pushUnique(el, role);
                  });
                }

                // Universal Heuristic Fallback DOM walker over <main> when all selectors return 0 messages
                if (items.length === 0) {
                  usedHeuristicFallback = true;
                  var mainRoot = document.querySelector('main') || document.body;
                  if (mainRoot) {
                    var candidates = querySafe(mainRoot, 'article, section, div, p, pre');
                    var leafTurnBlocks = [];
                    for (var k = 0; k < candidates.length; k++) {
                      var cand = candidates[k];
                      if (!isElementVisible(cand) || isChromeNode(cand)) continue;
                      var hasPre = !!cand.querySelector('pre code, pre');
                      var rawText = (cand.textContent || '').trim();
                      if (!hasPre && rawText.length < 18) continue;

                      // Prefer conversation turn containers over outer thread wrappers
                      var nestedRichChildren = querySafe(cand, 'article, section, div, pre').filter(function(child) {
                        if (child === cand || !isElementVisible(child) || isChromeNode(child)) return false;
                        return ((child.textContent || '').trim().length >= 18) || child.tagName.toLowerCase() === 'pre';
                      });
                      if (nestedRichChildren.length > 3 && cand.tagName.toLowerCase() !== 'article') {
                        continue;
                      }
                      leafTurnBlocks.push(cand);
                    }
                    for (var m = 0; m < leafTurnBlocks.length; m++) {
                      var block = leafTurnBlocks[m];
                      if (seen.some(function(prev) { return prev.contains(block) || block.contains(prev); })) {
                        continue;
                      }
                      pushUnique(block, inferHeuristicRole(block, items.length));
                    }
                  }
                }

                // Sort strictly in chronological DOM order
                items.sort(function(a, b) {
                  if (a.el === b.el) return 0;
                  var pos = a.el.compareDocumentPosition(b.el);
                  if (pos & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
                  if (pos & Node.DOCUMENT_POSITION_PRECEDING) return 1;
                  return 0;
                });

                var messages = [];
                for (var idx = 0; idx < items.length; idx++) {
                  var segs = extractSegments(items[idx].el);
                  if (segs.length > 0) {
                    messages.push({ role: items[idx].role, segments: segs });
                  }
                }

                return JSON.stringify({
                  title: document.title || '',
                  url: window.location.href || '',
                  usedHeuristicFallback: usedHeuristicFallback && messages.length > 0,
                  messages: messages
                });
              } catch (err) {
                return JSON.stringify({
                  title: document.title || '',
                  url: window.location.href || '',
                  usedHeuristicFallback: false,
                  error: String(err),
                  messages: []
                });
              }
            })();
        """.trimIndent()
    }

    fun parseEvaluateJavascriptResult(
        rawEvalResult: String?,
        providerId: String,
        providerLabel: String,
        fallbackUrl: String,
        fallbackTitle: String,
        timestampMs: Long = System.currentTimeMillis()
    ): ExtractedTranscript {
        val unwrappedJson = unwrapJsString(rawEvalResult)
        val root = if (unwrappedJson.isNotBlank()) JSONObject(unwrappedJson) else JSONObject()
        val pageTitle = root.optString("title").ifBlank { fallbackTitle }
        val sourceUrl = root.optString("url").ifBlank { fallbackUrl }
        val usedHeuristicFallback = root.optBoolean("usedHeuristicFallback", false)

        val messagesJson = root.optJSONArray("messages") ?: JSONArray()
        var codeBlockCount = 0
        val messages = buildList {
            for (i in 0 until messagesJson.length()) {
                val msgObj = messagesJson.optJSONObject(i) ?: continue
                val role = if (msgObj.optString("role") == "user") "user" else "assistant"
                val segsArray = msgObj.optJSONArray("segments") ?: JSONArray()
                val segments = buildList {
                    for (j in 0 until segsArray.length()) {
                        val segObj = segsArray.optJSONObject(j) ?: continue
                        val type = segObj.optString("type", "text")
                        val language = segObj.optString("language", "")
                        val content = segObj.optString("content", "")
                        if (content.isNotBlank()) {
                            if (type == "code") codeBlockCount++
                            add(TranscriptSegment(type = type, language = language, content = content))
                        }
                    }
                }
                if (segments.isNotEmpty()) {
                    add(ExtractedMessage(role = role, segments = segments))
                }
            }
        }

        val markdown = formatTranscriptMarkdown(
            providerLabel = providerLabel,
            sourceUrl = sourceUrl,
            pageTitle = pageTitle,
            messages = messages,
            timestampMs = timestampMs
        )

        return ExtractedTranscript(
            providerId = providerId,
            providerLabel = providerLabel,
            sourceUrl = sourceUrl,
            pageTitle = pageTitle,
            messages = messages,
            codeBlockCount = codeBlockCount,
            markdownContent = markdown,
            usedHeuristicFallback = usedHeuristicFallback
        )
    }

    fun formatTranscriptMarkdown(
        providerLabel: String,
        sourceUrl: String,
        pageTitle: String,
        messages: List<ExtractedMessage>,
        timestampMs: Long = System.currentTimeMillis()
    ): String {
        val formattedTime = DateTimeFormatter.ISO_OFFSET_DATE_TIME
            .withZone(ZoneId.systemDefault())
            .format(Instant.ofEpochMilli(timestampMs))

        return buildString {
            appendLine("# $pageTitle")
            appendLine()
            appendLine("- **Provider**: $providerLabel")
            appendLine("- **Source URL**: $sourceUrl")
            appendLine("- **Extracted**: $formattedTime")
            appendLine("- **Messages**: ${messages.size}")
            appendLine()
            appendLine("---")
            appendLine()

            if (messages.isEmpty()) {
                appendLine("_No chat messages matched the configured CSS selectors on this page._")
            } else {
                messages.forEachIndexed { index, msg ->
                    val heading = if (msg.role == "user") "## User" else "## $providerLabel"
                    appendLine(heading)
                    appendLine()
                    msg.segments.forEach { segment ->
                        if (segment.type == "code") {
                            val fenceLang = segment.language.trim()
                            appendLine("```$fenceLang")
                            appendLine(segment.content.trimEnd())
                            appendLine("```")
                            appendLine()
                        } else {
                            appendLine(segment.content.trim())
                            appendLine()
                        }
                    }
                    if (index < messages.lastIndex) {
                        appendLine("---")
                        appendLine()
                    }
                }
            }
        }.trimEnd() + "\n"
    }

    private fun unwrapJsString(raw: String?): String {
        if (raw.isNullOrBlank() || raw == "null") return ""
        val trimmed = raw.trim()
        return if (trimmed.startsWith("\"")) {
            (JSONTokener(trimmed).nextValue() as? String).orEmpty()
        } else {
            trimmed
        }
    }
}
