package com.multiai.browser.webview

import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import com.multiai.browser.scraper.ScraperProfile
import org.json.JSONArray
import org.json.JSONObject

/**
 * JavaScript-to-Kotlin bridge registered on each WebView instance to receive debounced
 * rate-limit / quota detections and long-chat character-count threshold alerts from the
 * injected MutationObserver.
 */
class QuotaDetectorBridge(
    private val onDetected: (providerId: String, reason: String) -> Unit,
    private val onLongChatThreshold: (providerId: String, charCount: Int) -> Unit = { _, _ -> },
    private val onChatLengthUpdated: (providerId: String, charCount: Int) -> Unit = { _, _ -> }
) {
    private val mainHandler = Handler(Looper.getMainLooper())

    @JavascriptInterface
    fun onQuotaLimitDetected(providerId: String, reason: String) {
        mainHandler.post {
            onDetected(providerId, reason)
        }
    }

    @JavascriptInterface
    fun onLongChatThresholdExceeded(providerId: String, charCount: Int) {
        mainHandler.post {
            onLongChatThreshold(providerId, charCount)
        }
    }

    @JavascriptInterface
    fun onChatLengthUpdated(providerId: String, charCount: Int) {
        mainHandler.post {
            onChatLengthUpdated(providerId, charCount)
        }
    }

    companion object {
        const val BRIDGE_NAME = "AndroidQuotaBridge"

        /**
         * Builds a debounced MutationObserver script injected on `onPageFinished`.
         *
         * 1. Watches non-chat UI elements for quota/rate-limit banners and text patterns
         *    while excluding normal chat turns so discussing quotas never causes false positives.
         * 2. Measures total scraped chat turn character length and fires
         *    `onLongChatThresholdExceeded` once per cooldown window when the conversation exceeds
         *    `longChatThresholdChars` (default 25,000 chars).
         */
        fun buildObserverScript(profile: ScraperProfile): String {
            val cfg = JSONObject().apply {
                put("providerId", profile.providerId)
                put("userMessageSelector", profile.userMessageSelector)
                put("assistantMessageSelector", profile.assistantMessageSelector)
                put("messageTurnSelector", profile.messageTurnSelector)
                put("textPatterns", JSONArray(profile.quotaTriggers.textPatterns))
                put("bannerSelectors", JSONArray(profile.quotaTriggers.bannerSelectors))
                put("cooldownMs", profile.quotaTriggers.cooldownMs)
                put("debounceMs", profile.quotaTriggers.debounceMs)
                put("longChatThresholdChars", profile.quotaTriggers.longChatThresholdChars)
            }.toString()

            return """
                (function() {
                  try {
                    var cfg = $cfg;
                    var stateKey = '__multiAiQuotaObserverState';
                    var prevState = window[stateKey];
                    if (prevState && prevState.observer) {
                      prevState.observer.disconnect();
                    }
                    if (prevState && prevState.timer) {
                      clearTimeout(prevState.timer);
                    }
                    if (prevState && prevState.charTimer) {
                      clearTimeout(prevState.charTimer);
                    }
                    if (prevState && prevState.pollTimer) {
                      clearInterval(prevState.pollTimer);
                    }

                    var lastTriggeredAt = (prevState && prevState.lastTriggeredAt) || 0;
                    var lastCharThresholdAt = (prevState && prevState.lastCharThresholdAt) || 0;
                    var lastAlertedCharCount = (prevState && prevState.lastAlertedCharCount) || 0;
                    var lastReportedLiveChars = -1;
                    var timer = null;
                    var charTimer = null;
                    var pollTimer = null;

                    function isIgnoredChatOrEditorNode(el) {
                      if (!el || el.nodeType !== 1) return false;
                      var tag = (el.tagName || '').toLowerCase();
                      if (tag === 'textarea' || tag === 'input' || tag === 'pre' || tag === 'code') {
                        return true;
                      }
                      try {
                        if (cfg.userMessageSelector && el.closest(cfg.userMessageSelector)) return true;
                        if (cfg.assistantMessageSelector && el.closest(cfg.assistantMessageSelector)) return true;
                      } catch (e) {}
                      return false;
                    }

                    function isVisible(el) {
                      if (!el || el.nodeType !== 1) return false;
                      var style = window.getComputedStyle(el);
                      if (!style || style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') {
                        return false;
                      }
                      var rect = el.getBoundingClientRect();
                      return rect.width > 0 && rect.height > 0;
                    }

                    function matchPattern(text) {
                      if (!text) return null;
                      var normalized = String(text).replace(/\s+/g, ' ').trim();
                      if (!normalized || normalized.length > 500) return null;
                      var lower = normalized.toLowerCase();
                      for (var i = 0; i < cfg.textPatterns.length; i++) {
                        var pat = String(cfg.textPatterns[i] || '').trim();
                        if (pat && lower.indexOf(pat.toLowerCase()) !== -1) {
                          return pat;
                        }
                      }
                      return null;
                    }

                    function scanForQuotaLimit() {
                      var now = Date.now();
                      if (now - lastTriggeredAt < cfg.cooldownMs) return;

                      // 1. Check explicit banner / rate-limit UI selectors outside chat bubbles
                      for (var b = 0; b < cfg.bannerSelectors.length; b++) {
                        var sel = cfg.bannerSelectors[b];
                        if (!sel) continue;
                        var matches = [];
                        try { matches = document.querySelectorAll(sel); } catch (e) { continue; }
                        for (var m = 0; m < matches.length; m++) {
                          var el = matches[m];
                          if (!isVisible(el) || isIgnoredChatOrEditorNode(el)) continue;
                          var text = el.innerText || el.textContent || el.getAttribute('aria-label') || '';
                          var matchedPat = matchPattern(text);
                          if (matchedPat || sel.indexOf('rate-limit') !== -1 || sel.indexOf('quota-banner') !== -1 || sel.indexOf('usage-limit') !== -1) {
                            triggerQuota(matchedPat || text.slice(0, 120) || ('Matched selector: ' + sel));
                            return;
                          }
                        }
                      }

                      // 2. Scan non-chat UI leaf containers (toasts, modals, banners, disabled buttons)
                      var uiCandidates = document.querySelectorAll('div, p, span, button, section, aside');
                      for (var i = 0; i < uiCandidates.length; i++) {
                        var node = uiCandidates[i];
                        if (!isVisible(node) || isIgnoredChatOrEditorNode(node)) continue;
                        // Skip large layout wrappers to inspect targeted UI labels/banners
                        var childBlocks = node.querySelectorAll('div, p, section, article').length;
                        if (childBlocks > 4) continue;
                        var candidateText = node.innerText || node.textContent || '';
                        var pat = matchPattern(candidateText);
                        if (pat) {
                          triggerQuota(pat);
                          return;
                        }
                      }
                    }

                    function measureScrapedChatCharacters() {
                      var seen = [];
                      function addUnique(list) {
                        for (var i = 0; i < list.length; i++) {
                          var node = list[i];
                          var nested = false;
                          for (var s = 0; s < seen.length; s++) {
                            if (seen[s] === node || seen[s].contains(node)) {
                              nested = true;
                              break;
                            }
                          }
                          if (!nested) seen.push(node);
                        }
                      }
                      try {
                        if (cfg.userMessageSelector) addUnique(document.querySelectorAll(cfg.userMessageSelector));
                        if (cfg.assistantMessageSelector) addUnique(document.querySelectorAll(cfg.assistantMessageSelector));
                        if (seen.length === 0 && cfg.messageTurnSelector) addUnique(document.querySelectorAll(cfg.messageTurnSelector));
                      } catch (e) {}

                      var totalChars = 0;
                      for (var k = 0; k < seen.length; k++) {
                        var txt = (seen[k].innerText || seen[k].textContent || '').trim();
                        totalChars += txt.length;
                      }
                      return totalChars;
                    }

                    function reportLiveContextChars(charCount) {
                      if (charCount === lastReportedLiveChars) return;
                      lastReportedLiveChars = charCount;
                      if (window.${BRIDGE_NAME} && typeof window.${BRIDGE_NAME}.onChatLengthUpdated === 'function') {
                        window.${BRIDGE_NAME}.onChatLengthUpdated(cfg.providerId, charCount);
                      }
                    }

                    function checkLongChatThreshold() {
                      var charCount = measureScrapedChatCharacters();
                      reportLiveContextChars(charCount);
                      if (window.__multiAiThresholdSuppressed) return;
                      var threshold = cfg.longChatThresholdChars || 25000;
                      var cooldown = Math.max(cfg.cooldownMs || 30000, 60000);
                      var now = Date.now();
                      if (now - lastCharThresholdAt < cooldown) return;
                      var requiredChars = lastAlertedCharCount > 0 ? (lastAlertedCharCount + 25000) : threshold;
                      if (charCount >= requiredChars) {
                        lastCharThresholdAt = now;
                        lastAlertedCharCount = charCount;
                        if (window[stateKey]) {
                          window[stateKey].lastCharThresholdAt = now;
                          window[stateKey].lastAlertedCharCount = charCount;
                        }
                        if (window.${BRIDGE_NAME} && typeof window.${BRIDGE_NAME}.onLongChatThresholdExceeded === 'function') {
                          window.${BRIDGE_NAME}.onLongChatThresholdExceeded(cfg.providerId, charCount);
                        }
                      }
                    }

                    function triggerQuota(reason) {
                      var now = Date.now();
                      if (now - lastTriggeredAt < cfg.cooldownMs) return;
                      lastTriggeredAt = now;
                      if (window[stateKey]) {
                        window[stateKey].lastTriggeredAt = now;
                      }
                      if (window.${BRIDGE_NAME} && typeof window.${BRIDGE_NAME}.onQuotaLimitDetected === 'function') {
                        window.${BRIDGE_NAME}.onQuotaLimitDetected(cfg.providerId, String(reason));
                      }
                    }

                    function scheduleScan() {
                      if (timer) clearTimeout(timer);
                      timer = setTimeout(function() {
                        timer = null;
                        scanForQuotaLimit();
                      }, cfg.debounceMs);
                      if (window[stateKey]) {
                        window[stateKey].timer = timer;
                      }
                    }

                    function scheduleCharCountScan() {
                      if (charTimer) clearTimeout(charTimer);
                      charTimer = setTimeout(function() {
                        charTimer = null;
                        checkLongChatThreshold();
                      }, Math.max(cfg.debounceMs, 600));
                      if (window[stateKey]) {
                        window[stateKey].charTimer = charTimer;
                      }
                    }

                    var observer = new MutationObserver(function(mutations) {
                      var sawUiMutation = false;
                      for (var i = 0; i < mutations.length; i++) {
                        var target = mutations[i].target;
                        if (!isIgnoredChatOrEditorNode(target)) {
                          sawUiMutation = true;
                          break;
                        }
                      }
                      if (sawUiMutation) {
                        scheduleScan();
                      }
                      scheduleCharCountScan();
                    });

                    var rootTarget = document.body || document.documentElement;
                    if (rootTarget) {
                      observer.observe(rootTarget, {
                        childList: true,
                        subtree: true,
                        characterData: true,
                        attributes: true,
                        attributeFilter: ['disabled', 'aria-disabled', 'class', 'style', 'hidden']
                      });
                    }

                    pollTimer = setInterval(function() {
                      reportLiveContextChars(measureScrapedChatCharacters());
                    }, 2500);

                    window[stateKey] = {
                      observer: observer,
                      timer: timer,
                      charTimer: charTimer,
                      pollTimer: pollTimer,
                      lastTriggeredAt: lastTriggeredAt,
                      lastCharThresholdAt: lastCharThresholdAt,
                      lastAlertedCharCount: lastAlertedCharCount
                    };

                    // Initial debounced pass on page load
                    scheduleScan();
                    scheduleCharCountScan();
                  } catch (err) {}
                })();
            """.trimIndent()
        }
    }
}
