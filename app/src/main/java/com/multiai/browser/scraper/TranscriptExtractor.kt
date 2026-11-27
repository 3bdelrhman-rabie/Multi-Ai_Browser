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

    fun buildScrollUpHydrationScript(maxDurationMs: Long = 18_000L): String {
        val safeMaxMs = maxDurationMs.coerceIn(1_000L, 20_000L)
        return """
            (function() {
              try {
                if (window.__multiAiHydrationState) {
                  if (window.__multiAiHydrationState.timer) {
                    clearTimeout(window.__multiAiHydrationState.timer);
                  }
                  if (window.__multiAiHydrationState.observer) {
                    try { window.__multiAiHydrationState.observer.disconnect(); } catch (_) {}
                  }
                }
                var TURN_SELECTOR = 'user-query, model-response, article[data-testid^="conversation-turn-"], [data-message-author-role], [data-testid="user-message"], .font-claude-message, .font-claude-response, .ds-markdown';
                var SPINNER_SELECTOR = '[role="progressbar"], mat-spinner, .loading';

                function countRenderedTurns() {
                  try { return document.querySelectorAll(TURN_SELECTOR).length; }
                  catch (_) { return 0; }
                }

                function hasVisibleSpinner() {
                  try {
                    var nodes = document.querySelectorAll(SPINNER_SELECTOR);
                    for (var i = 0; i < nodes.length; i++) {
                      var el = nodes[i];
                      if (!el) continue;
                      var rect = el.getBoundingClientRect ? el.getBoundingClientRect() : { width: 0, height: 0 };
                      var style = window.getComputedStyle ? window.getComputedStyle(el) : null;
                      var hidden = style && (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0');
                      if (!hidden && (rect.width > 0 || rect.height > 0)) return true;
                    }
                  } catch (_) {}
                  return false;
                }

                function findScrollContainer() {
                  var candidates = [];
                  var turn = document.querySelector(TURN_SELECTOR);
                  var cur = turn ? turn.parentElement : null;
                  while (cur && cur !== document.body && cur !== document.documentElement) {
                    if ((cur.scrollHeight || 0) > (cur.clientHeight || 0) + 20) {
                      candidates.push(cur);
                    }
                    cur = cur.parentElement;
                  }
                  var explicit = document.querySelectorAll('main, infinite-scroller, [data-testid*="scroll"], [class*="overflow-y-auto"], [class*="overflow-auto"]');
                  for (var i = 0; i < explicit.length; i++) candidates.push(explicit[i]);
                  var best = document.scrollingElement || document.documentElement || document.body;
                  var bestRange = best ? ((best.scrollHeight || 0) - (best.clientHeight || 0)) : 0;
                  for (var j = 0; j < candidates.length; j++) {
                    var el = candidates[j];
                    if (!el) continue;
                    var range = (el.scrollHeight || 0) - (el.clientHeight || 0);
                    if (range > bestRange) {
                      best = el;
                      bestRange = range;
                    }
                  }
                  return best;
                }

                var scroller = findScrollContainer();
                var currentTop = scroller ? (scroller.scrollTop || 0) : 0;
                var renderedTurns = countRenderedTurns();
                var spinnerVisible = hasVisibleSpinner();
                if (!scroller || (scroller.scrollHeight - scroller.clientHeight) <= 40 || (currentTop <= 5 && renderedTurns < 6 && !spinnerVisible)) {
                  window.__multiAiHydrationState = { done: true, fastExit: true, iteration: 0, iterations: 0, turns: renderedTurns };
                  return JSON.stringify({ started: true, immediate: true, fastExit: true });
                }

                var state = {
                  done: false,
                  startedAt: Date.now(),
                  iteration: 0,
                  maxIterations: 25,
                  consecutiveStableCycles: 0,
                  prevTurnCount: countRenderedTurns(),
                  prevScrollHeight: scroller.scrollHeight || 0,
                  lastMutationAt: Date.now(),
                  timer: null,
                  observer: null
                };
                window.__multiAiHydrationState = state;

                if (typeof MutationObserver !== 'undefined') {
                  state.observer = new MutationObserver(function() {
                    state.lastMutationAt = Date.now();
                  });
                  try {
                    state.observer.observe(scroller, { childList: true, subtree: true });
                  } catch (_) {}
                }

                function finishHydration() {
                  if (state.observer) {
                    try { state.observer.disconnect(); } catch (_) {}
                    state.observer = null;
                  }
                  try {
                    if (scroller.scrollTo) {
                      scroller.scrollTo({ top: scroller.scrollHeight, behavior: 'smooth' });
                    }
                    scroller.scrollTop = scroller.scrollHeight;
                  } catch (_) {}
                  state.done = true;
                }

                function triggerScrollTop() {
                  try {
                    scroller.scrollTop = 0;
                    scroller.dispatchEvent(new Event('scroll', { bubbles: true }));
                    scroller.dispatchEvent(new WheelEvent('wheel', { deltaY: -800, bubbles: true, cancelable: true }));
                  } catch (_) {}
                }

                function runCycle() {
                  var elapsed = Date.now() - state.startedAt;
                  if (elapsed >= $safeMaxMs || state.iteration >= state.maxIterations) {
                    finishHydration();
                    return;
                  }
                  state.iteration += 1;
                  state.prevTurnCount = countRenderedTurns();
                  state.prevScrollHeight = scroller.scrollHeight || 0;
                  triggerScrollTop();

                  var waitStart = Date.now();
                  function checkSettle() {
                    var totalElapsed = Date.now() - state.startedAt;
                    if (totalElapsed >= $safeMaxMs) {
                      finishHydration();
                      return;
                    }
                    var waitedMs = Date.now() - waitStart;
                    var spinnerActive = hasVisibleSpinner();
                    if (waitedMs < 1800 || (spinnerActive && waitedMs < 3500)) {
                      state.timer = setTimeout(checkSettle, 250);
                      return;
                    }
                    var curTurnCount = countRenderedTurns();
                    var curHeight = scroller.scrollHeight || 0;
                    var grew = curTurnCount > state.prevTurnCount || curHeight > state.prevScrollHeight + 16;
                    if (grew) {
                      state.consecutiveStableCycles = 0;
                      state.prevTurnCount = curTurnCount;
                      state.prevScrollHeight = curHeight;
                    } else {
                      state.consecutiveStableCycles += 1;
                    }
                    if (state.consecutiveStableCycles >= 3 || state.iteration >= state.maxIterations) {
                      finishHydration();
                      return;
                    }
                    state.timer = setTimeout(runCycle, 120);
                  }
                  state.timer = setTimeout(checkSettle, 1800);
                }

                runCycle();
                return JSON.stringify({ started: true, immediate: false });
              } catch (e) {
                window.__multiAiHydrationState = { done: true, iterations: 0, turns: 0 };
                return JSON.stringify({ started: false, immediate: true });
              }
            })();
        """.trimIndent()
    }

    fun buildHydrationStatusScript(): String {
        return """
            (function() {
              var s = window.__multiAiHydrationState;
              return JSON.stringify({
                done: Boolean(!s || s.done),
                iterations: s ? (s.iteration || 0) : 0
              });
            })();
        """.trimIndent()
    }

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
                  if (!root || !selector) return [];
                  try { return Array.prototype.slice.call(root.querySelectorAll(selector)); }
                  catch (e) { return []; }
                }

                function isRootContainer(el) {
                  if (!el || el.nodeType !== 1) return true;
                  var tag = (el.tagName || '').toLowerCase();
                  return tag === 'main' || tag === 'body' || tag === 'html';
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

                function isBoilerplateString(text) {
                  var normalized = String(text || '').replace(/\s+/g, ' ').trim();
                  if (!normalized) return true;
                  if (/^[#\s]+$/.test(normalized)) return true;
                  var lower = normalized.toLowerCase();
                  if (normalized.length <= 320 && (
                    lower.indexOf('chatgpt is ai and can make mistakes') !== -1 ||
                    lower.indexOf('chatgpt can make mistakes') !== -1 ||
                    lower.indexOf('get better writing help') !== -1 ||
                    lower.indexOf('log in for more personalized help') !== -1 ||
                    lower.indexOf("you'll get smarter responses") !== -1 ||
                    lower.indexOf('you\u2019ll get smarter responses') !== -1 ||
                    lower.indexOf('sign up for free') !== -1 ||
                    lower.indexOf('log in or sign up') !== -1 ||
                    lower.indexOf('by messaging chatgpt, you agree') !== -1 ||
                    lower.indexOf('check important info') !== -1 ||
                    lower.indexOf('claude can make mistakes') !== -1 ||
                    lower.indexOf('gemini may display inaccurate info') !== -1 ||
                    lower.indexOf('ai-generated, for reference only') !== -1
                  )) {
                    return true;
                  }
                  if (normalized.length <= 80 && /^(writing|copy|edit|copy code|log\s*in|sign\s*up|sign\s*in)(\s+(or|for)\s+(sign\s*up|free|continue))?[.!]?$/i.test(normalized)) {
                    return true;
                  }
                  return false;
                }

                function extractSegments(rootEls) {
                  var nodesList = Array.isArray(rootEls) ? rootEls : [rootEls];
                  var segments = [];
                  var textBuffer = [];

                  function flushText() {
                    var joined = textBuffer.join('').replace(/\n{3,}/g, '\n\n').trim();
                    if (joined && !isBoilerplateString(joined)) {
                      segments.push({ type: 'text', language: '', content: joined });
                    }
                    textBuffer = [];
                  }

                  var baseNoiseSelectors = [
                    'footer',
                    'nav',
                    'header',
                    'aside',
                    'form',
                    'button',
                    '.sr-only',
                    "[aria-hidden='true']",
                    "[data-testid='copy-turn-action-button']",
                    "[data-testid='copy-code-button']",
                    '.code-header-actions',
                    "[role='contentinfo']",
                    "[role='alert']"
                  ];
                  var allStripSelectors = baseNoiseSelectors.concat(cfg.stripSelectors || []);

                  function stripBoilerplateLeafBlocks(rootClone) {
                    var blocks = querySafe(rootClone, 'div, p, span, section, h1, h2, h3, h4, h5, h6');
                    for (var b = 0; b < blocks.length; b++) {
                      var candidate = blocks[b];
                      if (!candidate || !candidate.parentNode) continue;
                      if (candidate.querySelector && candidate.querySelector('pre, article')) continue;
                      var childContainerCount = querySafe(candidate, 'p, div, ul, ol').length;
                      if (childContainerCount >= 2) continue;
                      var txt = (candidate.textContent || '').replace(/\s+/g, ' ').trim();
                      if (!txt || isBoilerplateString(txt)) {
                        if (candidate.remove) candidate.remove();
                      }
                    }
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
                      var startIdx = textBuffer.length;
                      for (var hc = 0; hc < node.childNodes.length; hc++) {
                        walk(node.childNodes[hc], listContext);
                      }
                      var headingBody = textBuffer.slice(startIdx).join('').replace(/\s+/g, ' ').trim();
                      if (!headingBody) {
                        textBuffer.length = startIdx;
                        return;
                      }
                      var hashes = '';
                      var level = parseInt(headingMatch[1], 10);
                      for (var h = 0; h < level; h++) hashes += '#';
                      textBuffer.splice(startIdx, textBuffer.length - startIdx, (startIdx > 0 ? '\n' : '') + hashes + ' ' + headingBody + '\n\n');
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
                      var liStartIdx = textBuffer.length;
                      for (var ic = 0; ic < node.childNodes.length; ic++) {
                        walk(node.childNodes[ic], listContext);
                      }
                      var liBody = textBuffer.slice(liStartIdx).join('').replace(/^\n+|\n+$/g, '').trim();
                      if (!liBody || /^[#\s]+$/.test(liBody)) {
                        textBuffer.length = liStartIdx;
                        return;
                      }
                      var prefix = (listContext && listContext.ordered)
                        ? (listContext.index + '. ')
                        : '- ';
                      var needsLeadingNewline = liStartIdx > 0 && textBuffer[liStartIdx - 1] !== '\n';
                      textBuffer.splice(liStartIdx, textBuffer.length - liStartIdx, (needsLeadingNewline ? '\n' : '') + prefix + liBody + '\n');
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

                  for (var r = 0; r < nodesList.length; r++) {
                    if (!nodesList[r]) continue;
                    var clone = nodesList[r].cloneNode(true);
                    for (var s = 0; s < allStripSelectors.length; s++) {
                      var noise = querySafe(clone, allStripSelectors[s]);
                      noise.forEach(function(n) { if (n && n.remove) n.remove(); });
                    }
                    stripBoilerplateLeafBlocks(clone);
                    if (r > 0 && textBuffer.length > 0) {
                      textBuffer.push('\n\n');
                    }
                    walk(clone, null);
                  }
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
                  if (el.closest && el.closest("nav, header, footer, aside, form, [role='contentinfo'], [role='alert'], [contenteditable='true']")) {
                    return true;
                  }
                  return false;
                }

                function isBoilerplateText(el, hasExplicitRole) {
                  if (isRootContainer(el)) return true;
                  var raw = ((el && el.textContent) || '').replace(/\s+/g, ' ').trim();
                  if (!raw) return true;
                  if (/^[#\s]+$/.test(raw)) return true;
                  if (el.querySelector && el.querySelector('pre, article, section, ul, ol, .markdown, .prose, .user-message-bubble-color, .whitespace-pre-wrap')) {
                    return false;
                  }
                  if (!hasExplicitRole && querySafe(el, 'p, div').length >= 2) {
                    return false;
                  }
                  var lower = raw.toLowerCase();
                  if (raw.length <= 320 && (
                    lower.indexOf('chatgpt is ai and can make mistakes') !== -1 ||
                    lower.indexOf('chatgpt can make mistakes') !== -1 ||
                    lower.indexOf('get better writing help') !== -1 ||
                    lower.indexOf('log in for more personalized help') !== -1 ||
                    lower.indexOf("you'll get smarter responses") !== -1 ||
                    lower.indexOf('you\u2019ll get smarter responses') !== -1 ||
                    lower.indexOf('sign up for free') !== -1 ||
                    lower.indexOf('log in or sign up') !== -1 ||
                    lower.indexOf('by messaging chatgpt, you agree') !== -1 ||
                    lower.indexOf('check important info') !== -1 ||
                    lower.indexOf('claude can make mistakes') !== -1 ||
                    lower.indexOf('gemini may display inaccurate info') !== -1 ||
                    lower.indexOf('ai-generated, for reference only') !== -1
                  )) {
                    if (!hasExplicitRole || raw.length <= 200) return true;
                  }
                  if (!hasExplicitRole && raw.length <= 80 && /^(log\s*in|sign\s*up|sign\s*in)(\s+(or|for)\s+(sign\s*up|free|continue))?[.!]?$/i.test(raw)) {
                    return true;
                  }
                  return false;
                }

                function inferTurnRole(el, index) {
                  var explicit = (el.getAttribute && (
                    el.getAttribute('data-message-author-role') ||
                    el.getAttribute('data-turn') ||
                    el.getAttribute('data-author') ||
                    el.getAttribute('data-role')
                  )) || '';
                  var explicitLower = explicit.trim().toLowerCase();
                  if (explicitLower === 'user' || explicitLower === 'human') return 'user';
                  if (explicitLower === 'assistant' || explicitLower === 'model') return 'assistant';

                  var innerRoleEl = el.querySelector && el.querySelector('[data-message-author-role], [data-turn], [data-author]');
                  if (innerRoleEl) {
                    var innerExplicit = (
                      innerRoleEl.getAttribute('data-message-author-role') ||
                      innerRoleEl.getAttribute('data-turn') ||
                      innerRoleEl.getAttribute('data-author') ||
                      ''
                    ).trim().toLowerCase();
                    if (innerExplicit === 'user' || innerExplicit === 'human') return 'user';
                    if (innerExplicit === 'assistant' || innerExplicit === 'model') return 'assistant';
                  }

                  var hasUserBubble = !!(
                    matchesAny(el, '.user-message-bubble-color, [class*="user-message"]') ||
                    (el.querySelector && el.querySelector('.user-message-bubble-color, [class*="user-message"]'))
                  );
                  var hasAssistantContent = !!(
                    matchesAny(el, ".markdown, .prose, [data-testid='copy-turn-action-button']") ||
                    (el.querySelector && el.querySelector(".markdown, .prose, [data-testid='copy-turn-action-button']"))
                  );
                  if (hasUserBubble && !hasAssistantContent) return 'user';
                  if (hasAssistantContent && !hasUserBubble) return 'assistant';

                  if (matchesAny(el, cfg.userMessageSelector)) return 'user';
                  if (matchesAny(el, cfg.assistantMessageSelector)) return 'assistant';

                  var testId = (el.getAttribute && el.getAttribute('data-testid')) || '';
                  var turnMatch = testId.match(/^conversation-turn-(\d+)$/);
                  if (turnMatch) {
                    var turnNum = parseInt(turnMatch[1], 10);
                    return (turnNum % 2 === 1) ? 'user' : 'assistant';
                  }

                  var attrText = [
                    explicit,
                    testId,
                    typeof el.className === 'string' ? el.className : '',
                    (el.getAttribute && el.getAttribute('aria-label')) || ''
                  ].join(' ').toLowerCase();
                  if (/\buser\b|human|prompt|question|fbb737a4/.test(attrText)) return 'user';
                  if (/assistant|model|claude|gpt|gemini|deepseek|ds-markdown|bot|response/.test(attrText)) return 'assistant';
                  return index % 2 === 0 ? 'user' : 'assistant';
                }

                function filterOutermostNodes(nodes) {
                  return nodes.filter(function(el) {
                    return !nodes.some(function(other) {
                      return other !== el && other.contains(el);
                    });
                  });
                }

                var INDIVIDUAL_TURN_SELECTOR = [
                  'article[data-testid^="conversation-turn-"]',
                  '[data-message-author-role]',
                  '[data-testid="user-message"]',
                  '.font-claude-message',
                  '.font-claude-response',
                  'user-query',
                  'model-response',
                  '.fbb737a4',
                  '.ds-markdown',
                  '.ds-message--user',
                  '.ds-message--assistant'
                ].join(', ');

                function hasMultipleDescendantTurns(el) {
                  if (!el || !el.querySelectorAll) return false;
                  var nested = querySafe(el, INDIVIDUAL_TURN_SELECTOR).filter(function(node) {
                    return node !== el;
                  });
                  if (nested.length < 2) return false;
                  return filterOutermostNodes(nested).length >= 2;
                }

                function filterIndividualTurnNodes(nodes) {
                  var cleaned = nodes.filter(function(el) {
                    return !hasMultipleDescendantTurns(el);
                  });
                  return filterOutermostNodes(cleaned);
                }

                function resolveContentRootsForTurn(el, role, isChatGptTurn) {
                  if (!isChatGptTurn) return [el];
                  if (role === 'user') {
                    var userWrap = querySafe(el, '.whitespace-pre-wrap');
                    if (userWrap.length > 0) return filterOutermostNodes(userWrap);
                    var userBubble = querySafe(el, '.user-message-bubble-color, [class*="user-message"]');
                    if (userBubble.length > 0) return filterOutermostNodes(userBubble);
                    return [el];
                  }
                  var mdRoots = querySafe(el, '.markdown, .prose').filter(function(node) {
                    return !isBoilerplateText(node, false);
                  });
                  if (mdRoots.length > 0) return filterOutermostNodes(mdRoots);
                  return [el];
                }

                var seen = [];
                var items = [];
                var usedHeuristicFallback = false;

                function pushUnique(el, role, hasExplicitRole, contentRoots) {
                  if (!el || isRootContainer(el) || !isElementVisible(el) || isChromeNode(el)) return;
                  if (hasMultipleDescendantTurns(el)) return;
                  if (isBoilerplateText(el, !!hasExplicitRole)) return;
                  if (seen.indexOf(el) !== -1) return;
                  for (var i = 0; i < seen.length; i++) {
                    if (seen[i].contains(el) || el.contains(seen[i])) return;
                  }
                  seen.push(el);
                  items.push({ els: (contentRoots && contentRoots.length > 0) ? contentRoots : [el], sortAnchor: el, role: role });
                }

                // Priority 1A: Exact individual ChatGPT turn bubbles (never match multi-turn wrappers)
                var chatGptArticles = filterIndividualTurnNodes(
                  querySafe(document, 'article[data-testid^="conversation-turn-"]')
                );
                if (chatGptArticles.length > 0) {
                  chatGptArticles.forEach(function(el) {
                    var resolvedRole = inferTurnRole(el, items.length);
                    var contentRoots = resolveContentRootsForTurn(el, resolvedRole, true);
                    pushUnique(el, resolvedRole, true, contentRoots);
                  });
                } else {
                  var roleNodes = filterIndividualTurnNodes(
                    querySafe(document, '[data-message-author-role]')
                  );
                  roleNodes.forEach(function(el) {
                    var resolvedRole = inferTurnRole(el, items.length);
                    var contentRoots = resolveContentRootsForTurn(el, resolvedRole, true);
                    pushUnique(el, resolvedRole, true, contentRoots);
                  });
                }

                // Priority 1B: Provider explicit individual turn selectors (Claude, Gemini, DeepSeek, etc.)
                if (items.length === 0) {
                  filterIndividualTurnNodes(querySafe(document, cfg.userMessageSelector)).forEach(function(el) {
                    pushUnique(el, 'user', true);
                  });
                  filterIndividualTurnNodes(querySafe(document, cfg.assistantMessageSelector)).forEach(function(el) {
                    pushUnique(el, 'assistant', true);
                  });
                }

                // Priority 2: Combined messageTurnSelector (individual turn bubbles only)
                if (items.length === 0 && cfg.messageTurnSelector) {
                  var turnNodes = querySafe(document, cfg.messageTurnSelector).filter(function(el) {
                    return !isRootContainer(el) && !hasMultipleDescendantTurns(el) && isElementVisible(el) && !isChromeNode(el) && !isBoilerplateText(el, false);
                  });
                  filterIndividualTurnNodes(turnNodes).forEach(function(el) {
                    pushUnique(el, inferTurnRole(el, items.length), false);
                  });
                }

                // Priority 3: Smart Grouped Semantic Fallback over <main> (never treat <main> as one bubble)
                if (items.length === 0) {
                  usedHeuristicFallback = true;
                  var mainRoot = document.querySelector('main') || document.body;
                  if (mainRoot) {
                    var topArticles = querySafe(mainRoot, 'article').filter(function(el) {
                      return !isRootContainer(el) && isElementVisible(el) && !isChromeNode(el) && !isBoilerplateText(el, false);
                    });
                    topArticles = filterOutermostNodes(topArticles);

                    if (topArticles.length > 0) {
                      topArticles.forEach(function(el) {
                        var role = inferTurnRole(el, items.length);
                        var isGptLike = /^conversation-turn-/.test(el.getAttribute('data-testid') || '') || cfg.providerId === 'chatgpt';
                        pushUnique(el, role, false, resolveContentRootsForTurn(el, role, isGptLike));
                      });
                    } else {
                      function getMeaningfulChildren(node) {
                        return Array.prototype.slice.call(node.children || []).filter(function(child) {
                          if (!child || child.nodeType !== 1 || isRootContainer(child)) return false;
                          if (!isElementVisible(child) || isChromeNode(child) || isBoilerplateText(child, false)) return false;
                          var textLen = (child.textContent || '').replace(/\s+/g, ' ').trim().length;
                          return textLen > 0 || !!child.querySelector('pre');
                        });
                      }

                      function hasDirectProse(node) {
                        return Array.prototype.slice.call(node.children || []).some(function(child) {
                          return child.nodeType === 1 && /^(p|ul|ol|pre|blockquote|h[1-6])$/.test((child.tagName || '').toLowerCase());
                        });
                      }

                      var cursor = mainRoot;
                      for (var depth = 0; depth < 8; depth++) {
                        var children = getMeaningfulChildren(cursor);
                        if (children.length !== 1) break;
                        var only = children[0];
                        var onlyTag = (only.tagName || '').toLowerCase();
                        if (!/^(div|section)$/.test(onlyTag) || hasDirectProse(only)) break;
                        cursor = only;
                      }

                      var branchChildren = getMeaningfulChildren(cursor);
                      var hasContainerTurns = branchChildren.some(function(child) {
                        var cTag = (child.tagName || '').toLowerCase();
                        return /^(article|section|div)$/.test(cTag);
                      });

                      if (hasContainerTurns) {
                        for (var m = 0; m < branchChildren.length; m++) {
                          var block = branchChildren[m];
                          var bTag = (block.tagName || '').toLowerCase();
                          if (/^(article|section|div)$/.test(bTag)) {
                            pushUnique(block, inferTurnRole(block, items.length), false);
                          } else if (items.length > 0 && /^(ul|ol|pre|blockquote)$/.test(bTag)) {
                            items[items.length - 1].els.push(block);
                          } else {
                            pushUnique(block, inferTurnRole(block, items.length), false);
                          }
                        }
                      } else if (branchChildren.length > 0) {
                        var currentGroup = [];
                        for (var db = 0; db < branchChildren.length; db++) {
                          var node = branchChildren[db];
                          var nTag = (node.tagName || '').toLowerCase();
                          if (/^(ul|ol|pre|blockquote)$/.test(nTag) && currentGroup.length > 0) {
                            currentGroup.push(node);
                          } else {
                            if (currentGroup.length > 0) {
                              items.push({ els: currentGroup, sortAnchor: currentGroup[0], role: inferTurnRole(currentGroup[0], items.length) });
                            }
                            currentGroup = [node];
                          }
                        }
                        if (currentGroup.length > 0) {
                          items.push({ els: currentGroup, sortAnchor: currentGroup[0], role: inferTurnRole(currentGroup[0], items.length) });
                        }
                      }
                    }
                  }
                }

                // Sort strictly in chronological DOM order
                items.sort(function(a, b) {
                  var elA = a.sortAnchor || a.els[0];
                  var elB = b.sortAnchor || b.els[0];
                  if (elA === elB) return 0;
                  var pos = elA.compareDocumentPosition(elB);
                  if (pos & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
                  if (pos & Node.DOCUMENT_POSITION_PRECEDING) return 1;
                  return 0;
                });

                var messages = [];
                for (var idx = 0; idx < items.length; idx++) {
                  var segs = extractSegments(items[idx].els);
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
            appendLine("> **Note:** Messages are listed in chronological order starting with the user's opening prompt (Turn 1 = User, Turn 2 = AI, etc., unless consecutive messages were sent).")
            appendLine()
            appendLine("---")
            appendLine()

            if (messages.isEmpty()) {
                appendLine("_No chat messages matched the configured CSS selectors on this page._")
            } else {
                messages.forEachIndexed { index, msg ->
                    appendLine("### Turn ${index + 1}")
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
