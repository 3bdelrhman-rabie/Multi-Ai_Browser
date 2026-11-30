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
    val usedHeuristicFallback: Boolean = false,
    val extractionTier: String = "dom_hydrated" // "session_api" or "dom_hydrated"
)

/**
 * Two-tier conversation extractor modeled after `pionxzh/chatgpt-exporter` and
 * lazy-load DOM hydration best practices:
 * - Tier 1: Read-only same-origin session-API fetch (`credentials: 'include'`) for
 *   ChatGPT (`/c/<id>`, `/g/<gizmo>/c/<id>`, `/share/<id>`, workspace `Chatgpt-Account-Id`,
 *   `mapping`/`current_node` branch traversal, `recipient`/preamble/memory/tool filtering,
 *   continuation node merging, `model_dil_v2.fallbackMarkdown`, Canvas replay, and
 *   `content_references` + Unicode marker cleaning), Claude (`chat_conversations` tree),
 *   and DeepSeek (`history_messages`). Falls back silently on guest/non-200.
 * - Tier 2: Reversed-scroller-aware (`createScrollPosition`) lazy-load hydration with
 *   spinner bounce, `overflowAnchor = 'none'`, virtualized turn snapshot capture
 *   (`[data-turn-key]`, `[data-turn-id-container]`), KaTeX annotation math extraction,
 *   GFM tables/blockquotes/nested lists, dynamic code fences, and `<main>` heuristic fallback.
 */
object TranscriptExtractor {

    const val INTERSECTION_HOOK_SCRIPT = """
        (function() {
          try {
            if (window.__multiAiIntersectionHookInstalled) return;
            window.__multiAiIntersectionHookInstalled = true;
            var NativeIO = window.IntersectionObserver;
            var registry = window.__multiAiIntersectionObservers = window.__multiAiIntersectionObservers || [];
            if (typeof NativeIO === 'function') {
              window.IntersectionObserver = function(callback, options) {
                var instance = new NativeIO(callback, options);
                var targets = [];
                var origObserve = instance.observe.bind(instance);
                var origUnobserve = instance.unobserve.bind(instance);
                var origDisconnect = instance.disconnect.bind(instance);
                instance.observe = function(target) {
                  if (target && targets.indexOf(target) === -1) targets.push(target);
                  return origObserve(target);
                };
                instance.unobserve = function(target) {
                  var idx = targets.indexOf(target);
                  if (idx !== -1) targets.splice(idx, 1);
                  return origUnobserve(target);
                };
                instance.disconnect = function() {
                  targets.length = 0;
                  return origDisconnect();
                };
                registry.push({ instance: instance, callback: callback, targets: targets });
                return instance;
              };
              window.IntersectionObserver.prototype = NativeIO.prototype;
            }
            window.__multiAiTriggerAllIntersections = function() {
              var count = 0;
              for (var i = 0; i < registry.length; i++) {
                var rec = registry[i];
                if (!rec || typeof rec.callback !== 'function' || !rec.targets.length) continue;
                var entries = [];
                for (var j = 0; j < rec.targets.length; j++) {
                  var target = rec.targets[j];
                  if (!target || !target.isConnected) continue;
                  var rect = target.getBoundingClientRect ? target.getBoundingClientRect() : { top: 0, left: 0, bottom: 0, right: 0, width: 0, height: 0 };
                  entries.push({
                    target: target,
                    isIntersecting: true,
                    intersectionRatio: 1,
                    boundingClientRect: rect,
                    intersectionRect: rect,
                    rootBounds: rect,
                    time: (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now()
                  });
                }
                if (entries.length > 0) {
                  count += entries.length;
                  try { rec.callback(entries, rec.instance); } catch (_) {}
                }
              }
              return count;
            };
          } catch (_) {}
        })();
    """

    private val FENCED_CODE_REGEX = Regex("(`{3,})([a-zA-Z0-9_+.-]*)\\s*\\n([\\s\\S]*?)\\n?\\1")
    private val BACKTICK_RUN_REGEX = Regex("`+")
    private val ESCAPE_TAG_REGEX = Regex("<escape>([\\s\\S]*?)</escape>")
    private val URL_MARKER_REGEX = Regex("\uE200url\uE202([^\uE200\uE201\uE202]*)\uE202([^\uE200\uE201\uE202]+)\uE201")
    private val ENTITY_MARKER_REGEX = Regex("\uE200entity\uE202([^\uE200\uE201]*)\uE201")
    private val IMAGE_GROUP_MARKER_REGEX = Regex("\uE200image_group\uE202[^\uE200\uE201]*\uE201")
    private val CITATION_MARKER_REGEX = Regex("\uE200cite(?:\uE202[^\uE200\uE201]*)+\uE201")
    private val WRITING_DIRECTIVE_REGEX = Regex("^:::writing\\{([^}\\n]*)\\}[ \\t]*\\n([\\s\\S]*?)\\n:::[ \\t]*$", RegexOption.MULTILINE)
    private val LEGACY_FOOTNOTE_REGEX = Regex("【(\\d+)†\\(([^)]*)\\)】")
    private val PUA_RANGE_REGEX = Regex("[\uE200-\uE20F]")
    private val EMPTY_ALT_LINK_REGEX = Regex("\\[([^\\]]*)\\]\\(\\)")
    private val ANTML_THINKING_REGEX = Regex("<antml:thinking[\\s\\S]*?</antml:thinking>", RegexOption.IGNORE_CASE)
    private val DEEPSEEK_THINK_TAG_REGEX = Regex("<think>[\\s\\S]*?</think>", RegexOption.IGNORE_CASE)
    private val DEEPSEEK_CITATION_REGEX = Regex("\\[citation:(\\d+)\\]", RegexOption.IGNORE_CASE)

    private val CANVAS_CREATE_TOOL = "canmore.create_textdoc"
    private val CANVAS_UPDATE_TOOL = "canmore.update_textdoc"
    private val CANVAS_COMMENT_TOOL = "canmore.comment_textdoc"
    private val FULL_REWRITE_PATTERNS = setOf(".*", "(?s).*", "^.*$", "(?s)^.*$", "[\\s\\S]*", "^[\\s\\S]*$")

    fun splitMarkdownIntoSegments(rawMarkdown: String): List<TranscriptSegment> {
        val text = rawMarkdown.trim()
        if (text.isBlank()) return emptyList()

        val segments = mutableListOf<TranscriptSegment>()
        var cursor = 0
        for (match in FENCED_CODE_REGEX.findAll(text)) {
            if (match.range.first > cursor) {
                val before = text.substring(cursor, match.range.first).trim()
                if (before.isNotBlank()) {
                    segments.add(TranscriptSegment(type = "text", language = "", content = before))
                }
            }
            val lang = match.groupValues[2].trim().lowercase()
            val code = match.groupValues[3].trim('\n', '\r')
            if (code.isNotEmpty()) {
                segments.add(TranscriptSegment(type = "code", language = lang, content = code))
            }
            cursor = match.range.last + 1
        }
        if (cursor < text.length) {
            val tail = text.substring(cursor).trim()
            if (tail.isNotBlank()) {
                segments.add(TranscriptSegment(type = "text", language = "", content = tail))
            }
        }
        return segments
    }

    private data class ChatGptCanvasDoc(
        var title: String,
        var type: String,
        var version: Int? = null,
        var content: String? = null
    )

    private data class ProcessedChatGptNode(
        val role: String,
        val recipient: String?,
        val channel: String?,
        val contentType: String,
        val automationId: String?,
        val isCanvasBlock: Boolean,
        val bodyParts: MutableList<String>,
        val metadata: JSONObject?
    )

    private fun normalizeCitationText(input: String): String {
        return input
            .replace('\u00A0', ' ')
            .replace('\u202F', ' ')
            .replace('\u2007', ' ')
            .replace('\u2060', ' ')
            .replace(Regex("[\u2010-\u2015\u2212]"), "-")
            .replace("\uE203", "")
            .replace("\uE204", "")
    }

    private fun escapeMdText(input: String): String {
        return input
            .replace("\\", "\\\\")
            .replace("[", "\\[")
            .replace("]", "\\]")
            .replace("\n", " ")
    }

    private fun escapeMdUrl(input: String): String {
        return input
            .replace("<", "%3C")
            .replace(">", "%3E")
            .replace("\n", "")
    }

    private fun formatSourceLink(title: String?, url: String?, attribution: String?): String {
        val label = attribution?.trim()?.takeIf { it.isNotBlank() }
            ?: title?.trim()?.takeIf { it.isNotBlank() }
            ?: url?.trim()?.takeIf { it.isNotBlank() }
            ?: "Source"
        val cleanUrl = url?.trim().orEmpty()
        return if (cleanUrl.isBlank()) {
            escapeMdText(label)
        } else {
            "[${escapeMdText(label)}](<${escapeMdUrl(cleanUrl)}>)"
        }
    }

    private fun formatChartWidget(chartObj: JSONObject?): String {
        if (chartObj == null) return ""
        val xKey = chartObj.optString("xKey").takeIf { it.isNotBlank() && it != "null" } ?: return ""
        val series = chartObj.optJSONArray("series") ?: return ""
        val data = chartObj.optJSONArray("data") ?: return ""
        if (series.length() == 0 || data.length() == 0) return ""
        val formattedData = chartObj.optJSONArray("formattedData")

        fun cleanCell(v: Any?): String =
            if (v == null || v == JSONObject.NULL) "" else v.toString().replace("|", "\\|").replace("\n", " ")

        val headerCells = mutableListOf(xKey)
        val keys = mutableListOf<Pair<String, String>>()
        for (i in 0 until series.length()) {
            val s = series.optJSONObject(i) ?: continue
            val dataKey = s.optString("dataKey")
            val label = s.optString("label").takeIf { it.isNotBlank() && it != "null" } ?: dataKey
            val suffix = s.optString("valueSuffix").takeIf { it != "null" }.orEmpty()
            headerCells.add(label)
            keys.add(dataKey to suffix)
        }
        if (keys.isEmpty()) return ""

        val lines = mutableListOf<String>()
        lines.add("| ${headerCells.joinToString(" | ") { cleanCell(it) }} |")
        lines.add("| ${headerCells.joinToString(" | ") { "---" }} |")
        for (i in 0 until data.length()) {
            val pt = data.optJSONObject(i) ?: continue
            val fmtPt = formattedData?.optJSONObject(i)
            val row = mutableListOf(cleanCell(pt.opt(xKey)))
            for ((k, suffix) in keys) {
                val fmtVal = fmtPt?.opt(k)?.takeIf { it != JSONObject.NULL }
                val rawVal = pt.opt(k)?.takeIf { it != JSONObject.NULL }
                val cell = when {
                    fmtVal != null -> fmtVal.toString()
                    rawVal != null -> "${rawVal}$suffix"
                    else -> ""
                }
                row.add(cleanCell(cell))
            }
            lines.add("| ${row.joinToString(" | ")} |")
        }

        val desc = chartObj.optJSONObject("meta")?.optString("description")
            ?.takeIf { it.isNotBlank() && it != "null" }?.trim()
        return if (!desc.isNullOrBlank()) "$desc\n\n${lines.joinToString("\n")}" else lines.joinToString("\n")
    }

    private fun formatWritingBlock(content: String?, subject: String?): String {
        val body = content?.trim().orEmpty()
        val subj = subject?.trim()?.takeIf { it.isNotBlank() && it != "null" }
        if (subj == null) return body
        val heading = "**${escapeMdText(subj)}**"
        return if (body.isNotEmpty()) "$heading\n\n$body" else heading
    }

    fun cleanChatGptContentReferences(input: String, metadata: JSONObject?): String {
        var output = normalizeCitationText(input)
        val contentRefs = metadata?.optJSONArray("content_references")
        val nonFootnoteRefs = mutableListOf<JSONObject>()
        val footnoteSources = mutableListOf<Triple<String?, String?, String?>>()

        if (contentRefs != null) {
            for (i in 0 until contentRefs.length()) {
                val ref = contentRefs.optJSONObject(i) ?: continue
                val type = ref.optString("type")
                if (type == "sources_footnote") {
                    val list = ref.optJSONArray("sources")
                        ?: ref.optJSONArray("items")
                        ?: ref.optJSONArray("fallback_items")
                    if (list != null) {
                        for (j in 0 until list.length()) {
                            val src = list.optJSONObject(j) ?: continue
                            footnoteSources.add(
                                Triple(
                                    src.optString("title").takeIf { it.isNotBlank() && it != "null" },
                                    src.optString("url").takeIf { it.isNotBlank() && it != "null" },
                                    src.optString("attribution").takeIf { it.isNotBlank() && it != "null" }
                                )
                            )
                        }
                    } else {
                        val safeUrls = ref.optJSONArray("safe_urls")
                        if (safeUrls != null) {
                            for (j in 0 until safeUrls.length()) {
                                val u = safeUrls.optString(j)
                                if (u.isNotBlank() && u != "null") {
                                    footnoteSources.add(Triple(u, u, null))
                                }
                            }
                        }
                    }
                } else {
                    nonFootnoteRefs.add(ref)
                }
            }
        }

        nonFootnoteRefs.sortByDescending { it.optString("matched_text").length }
        val fileReplacements = LinkedHashSet<String>()

        for (ref in nonFootnoteRefs) {
            val matchedRaw = ref.optString("matched_text")
            if (matchedRaw.isBlank() || matchedRaw == "null") continue
            val type = ref.optString("type")
            val dataObj = ref.optJSONObject("data")
            val widgetType = dataObj?.optString("widget_type").orEmpty()
            if (type == "client_defined_widget" && widgetType == "code_block") continue
            if (type == "url") continue

            val matched = normalizeCitationText(matchedRaw)
            if (matched.isBlank()) continue

            val replacement = when {
                type == "client_defined_widget" && widgetType == "charts_widget_v2" ->
                    formatChartWidget(dataObj?.optJSONObject("content"))
                type == "client_defined_widget" && widgetType == "writing_block" ->
                    formatWritingBlock(
                        dataObj?.optString("content")?.takeIf { it != "null" },
                        dataObj?.optString("subject")?.takeIf { it != "null" }
                    )
                type == "image_group" || type == "image_v2" -> {
                    val imgs = ref.optJSONArray("images")
                    val imgMd = buildList {
                        if (imgs != null) {
                            for (j in 0 until imgs.length()) {
                                val entry = imgs.optJSONObject(j) ?: continue
                                val imgObj = entry.optJSONObject("image_result") ?: entry
                                val src = imgObj.optString("content_url").trim()
                                if (src.isBlank() || src == "null") continue
                                val imgTitle = imgObj.optString("title").takeIf { it.isNotBlank() && it != "null" } ?: "Image"
                                val md = "![${escapeMdText(imgTitle)}](<${escapeMdUrl(src)}>)"
                                val page = imgObj.optString("url").trim()
                                add(if (page.isNotBlank() && page != "null") "[$md](<${escapeMdUrl(page)}>)" else md)
                            }
                        }
                    }.joinToString("\n\n")
                    imgMd.ifBlank {
                        EMPTY_ALT_LINK_REGEX.replace(ref.optString("alt").takeIf { it != "null" }.orEmpty(), "$1")
                    }
                }
                else -> {
                    val sources = mutableListOf<Triple<String?, String?, String?>>()
                    val items = ref.optJSONArray("items")
                    if (items != null) {
                        for (j in 0 until items.length()) {
                            val item = items.optJSONObject(j) ?: continue
                            sources.add(
                                Triple(
                                    item.optString("title").takeIf { it.isNotBlank() && it != "null" },
                                    item.optString("url").takeIf { it.isNotBlank() && it != "null" },
                                    item.optString("attribution").takeIf { it.isNotBlank() && it != "null" }
                                )
                            )
                            val supporting = item.optJSONArray("supporting_websites")
                            if (supporting != null) {
                                for (k in 0 until supporting.length()) {
                                    val sup = supporting.optJSONObject(k) ?: continue
                                    sources.add(
                                        Triple(
                                            sup.optString("title").takeIf { it.isNotBlank() && it != "null" },
                                            sup.optString("url").takeIf { it.isNotBlank() && it != "null" },
                                            sup.optString("attribution").takeIf { it.isNotBlank() && it != "null" }
                                        )
                                    )
                                }
                            }
                        }
                    }
                    val fallbackItems = ref.optJSONArray("fallback_items")
                    if (fallbackItems != null) {
                        for (j in 0 until fallbackItems.length()) {
                            val item = fallbackItems.optJSONObject(j) ?: continue
                            sources.add(
                                Triple(
                                    item.optString("title").takeIf { it.isNotBlank() && it != "null" },
                                    item.optString("url").takeIf { it.isNotBlank() && it != "null" },
                                    item.optString("attribution").takeIf { it.isNotBlank() && it != "null" }
                                )
                            )
                        }
                    }
                    if (sources.isEmpty() && type == "file") {
                        val fname = ref.optString("name").takeIf { it.isNotBlank() && it != "null" }
                        if (fname != null) sources.add(Triple(fname, null, null))
                    }
                    if (sources.isEmpty()) {
                        val refUrl = ref.optString("url").takeIf { it.isNotBlank() && it != "null" }
                        val refTitle = ref.optString("title").takeIf { it.isNotBlank() && it != "null" }
                        val refAttr = ref.optString("attribution").takeIf { it.isNotBlank() && it != "null" }
                        if (refUrl != null || refTitle != null || refAttr != null) {
                            sources.add(Triple(refTitle, refUrl, refAttr))
                        }
                    }
                    if (sources.isEmpty()) {
                        val safeUrls = ref.optJSONArray("safe_urls")
                        if (safeUrls != null) {
                            for (j in 0 until safeUrls.length()) {
                                val u = safeUrls.optString(j)
                                if (u.isNotBlank() && u != "null") sources.add(Triple(u, u, null))
                            }
                        }
                    }

                    val deduped = LinkedHashMap<String, Triple<String?, String?, String?>>()
                    for (src in sources) {
                        val key = src.second?.trim()?.takeIf { it.isNotBlank() }
                            ?: src.third?.trim()?.takeIf { it.isNotBlank() }
                            ?: src.first?.trim()?.takeIf { it.isNotBlank() }
                            ?: continue
                        deduped.putIfAbsent(key, src)
                    }

                    if (deduped.isNotEmpty()) {
                        "(${deduped.values.joinToString(", ") { formatSourceLink(it.first, it.second, it.third) }})"
                    } else {
                        EMPTY_ALT_LINK_REGEX.replace(ref.optString("alt").takeIf { it != "null" }.orEmpty(), "$1")
                    }
                }
            }

            output = output.replace(matched, replacement)
            if (type == "file" && replacement.isNotBlank()) {
                fileReplacements.add(replacement)
            }
        }

        output = WRITING_DIRECTIVE_REGEX.replace(output) { mr ->
            val attrs = mr.groupValues[1]
            val body = mr.groupValues[2]
            val subjMatch = Regex("(?:^|\\s)subject=\"([^\"]*)\"").find(attrs)
            formatWritingBlock(body, subjMatch?.groupValues?.get(1))
        }

        for (rep in fileReplacements) {
            val esc = Regex.escape(rep)
            output = output.replace(Regex("$esc(?:\\s*$esc)+"), rep)
        }

        output = URL_MARKER_REGEX.replace(output) { mr ->
            formatSourceLink(mr.groupValues[1], mr.groupValues[2], null)
        }
        output = ENTITY_MARKER_REGEX.replace(output) { mr ->
            val rawJson = mr.groupValues[1]
            val parsedName = try {
                val arr = JSONArray(rawJson)
                arr.optString(1).takeIf { it.isNotBlank() && it != "null" }
            } catch (_: Exception) {
                null
            }
            if (parsedName != null) escapeMdText(parsedName) else mr.value
        }
        output = IMAGE_GROUP_MARKER_REGEX.replace(output, "")
        output = CITATION_MARKER_REGEX.replace(output, "")

        val citations = metadata?.optJSONArray("citations")
        val legacyFootnotes = LinkedHashMap<Int, String>()
        if (citations != null && citations.length() > 0) {
            output = LEGACY_FOOTNOTE_REGEX.replace(output) { mr ->
                val idx = mr.groupValues[1].toIntOrNull()
                var matchedTitle: String? = null
                if (idx != null) {
                    for (i in 0 until citations.length()) {
                        val c = citations.optJSONObject(i) ?: continue
                        val cMeta = c.optJSONObject("metadata")
                        val cIdx = cMeta?.optJSONObject("extra")?.optInt("cited_message_idx", -1) ?: -1
                        if (cIdx == idx) {
                            matchedTitle = cMeta?.optString("title")?.takeIf { it.isNotBlank() && it != "null" } ?: "No title"
                            break
                        }
                    }
                }
                if (idx != null && matchedTitle != null) {
                    legacyFootnotes[idx] = matchedTitle
                    "[^$idx]"
                } else {
                    mr.value
                }
            }
            if (legacyFootnotes.isNotEmpty()) {
                val footLines = legacyFootnotes.entries.joinToString("\n") { "[^${it.key}]: ${it.value}" }
                output = "${output.trimEnd()}\n\n$footLines"
            }
        }

        if (footnoteSources.isNotEmpty()) {
            val dedupedFootnotes = LinkedHashMap<String, Triple<String?, String?, String?>>()
            for (src in footnoteSources) {
                val key = src.second?.trim()?.takeIf { it.isNotBlank() }
                    ?: src.third?.trim()?.takeIf { it.isNotBlank() }
                    ?: src.first?.trim()?.takeIf { it.isNotBlank() }
                    ?: continue
                dedupedFootnotes.putIfAbsent(key, src)
            }
            if (dedupedFootnotes.isNotEmpty()) {
                val srcBlock = buildString {
                    appendLine("**Sources:**")
                    appendLine()
                    dedupedFootnotes.values.forEach { src ->
                        appendLine("- ${formatSourceLink(src.first, src.second, src.third)}")
                    }
                }.trimEnd()
                val trimmed = output.trimEnd()
                output = if (trimmed.isNotEmpty()) "$trimmed\n\n$srcBlock" else srcBlock
            }
        }

        return PUA_RANGE_REGEX.replace(output, "")
    }

    private fun parseCanvasCallJson(rawText: String): JSONObject? {
        if (rawText.isBlank()) return null
        try {
            return JSONObject(rawText)
        } catch (_: Exception) {
            // Python-generated tool payloads sometimes contain unescaped newlines/tabs inside JSON strings
        }
        val escaped = buildString(rawText.length + 16) {
            var inStr = false
            var i = 0
            while (i < rawText.length) {
                val ch = rawText[i]
                if (inStr && ch == '\\') {
                    append(ch)
                    if (i + 1 < rawText.length) append(rawText[++i])
                    i++
                    continue
                }
                if (ch == '"') inStr = !inStr
                when {
                    inStr && ch == '\n' -> append("\\n")
                    inStr && ch == '\r' -> append("\\r")
                    inStr && ch == '\t' -> append("\\t")
                    else -> append(ch)
                }
                i++
            }
        }
        return try { JSONObject(escaped) } catch (_: Exception) { null }
    }

    private fun formatCanvasBlock(doc: ChatGptCanvasDoc, headerLabel: String): String {
        val bodyText = doc.content.orEmpty()
        val formattedBody = if (doc.type.startsWith("code/")) {
            val langRaw = doc.type.removePrefix("code/").trim()
            val lang = if (langRaw == "react") "jsx" else langRaw
            val maxRun = BACKTICK_RUN_REGEX.findAll(bodyText).maxOfOrNull { it.value.length } ?: 0
            val fence = "`".repeat(maxOf(3, maxRun + 1))
            "$fence$lang\n$bodyText\n$fence"
        } else {
            bodyText
        }
        return "**${escapeMdText(headerLabel)}**\n\n$formattedBody"
    }

    private fun getAttachmentNames(metadata: JSONObject?): List<String> {
        val arr = metadata?.optJSONArray("attachments") ?: return emptyList()
        return buildList {
            for (i in 0 until arr.length()) {
                val att = arr.optJSONObject(i) ?: continue
                val name = att.optString("name").trim()
                val mime = att.optString("mime_type").lowercase()
                if (name.isNotBlank() && name != "null" && !mime.startsWith("image/")) {
                    add(name)
                }
            }
        }
    }

    /**
     * Pure Kotlin parser for ChatGPT `/backend-api/conversation/<id>` JSON payloads
     * implementing `pionxzh/chatgpt-exporter`'s `mapping` + `current_node` traversal,
     * `recipient`/preamble/memory/tool filtering, `model_dil_v2.fallbackMarkdown`,
     * Canvas replay, continuation merging, and `content_references` citation cleaning.
     */
    fun parseChatGptConversationJson(
        jsonText: String,
        fallbackTitle: String = "ChatGPT",
        fallbackUrl: String = "https://chatgpt.com"
    ): ExtractedTranscript? {
        val root = try { JSONObject(jsonText) } catch (_: Exception) { return null }
        val mapping = root.optJSONObject("mapping") ?: return null
        var startNodeId = root.optString("current_node").takeIf { it.isNotBlank() && it != "null" }
        if (startNodeId == null) {
            val keys = mapping.keys()
            while (keys.hasNext()) {
                val key = keys.next()
                val node = mapping.optJSONObject(key) ?: continue
                val children = node.optJSONArray("children")
                if (children == null || children.length() == 0) {
                    startNodeId = key
                    break
                }
            }
        }
        if (startNodeId == null) return null
        val title = root.optString("title").takeIf { it.isNotBlank() && it != "null" } ?: fallbackTitle

        // Traverse leaf -> root, stopping at root (no parent)
        val orderedPairs = mutableListOf<Pair<String, JSONObject>>()
        val visited = HashSet<String>()
        var cursor: String? = startNodeId
        while (cursor != null && visited.add(cursor)) {
            val node = mapping.optJSONObject(cursor) ?: break
            orderedPairs.add(cursor to node)
            val parent = node.optString("parent")
            cursor = parent.takeIf { it.isNotBlank() && it != "null" }
        }
        orderedPairs.reverse()

        // Detect official-export preambles (assistant text with missing recipient immediately followed by thoughts/reasoning_recap)
        val preambleNodeIds = HashSet<String>()
        for (i in 0 until orderedPairs.size - 1) {
            val (id, node) = orderedPairs[i]
            val msg = node.optJSONObject("message") ?: continue
            val nextMsg = orderedPairs[i + 1].second.optJSONObject("message") ?: continue
            val recipient = msg.optString("recipient").takeIf { it.isNotBlank() && it != "null" }
            val role = msg.optJSONObject("author")?.optString("role")?.lowercase().orEmpty()
            val cType = msg.optJSONObject("content")?.optString("content_type")?.lowercase().orEmpty()
            val nextType = nextMsg.optJSONObject("content")?.optString("content_type")?.lowercase().orEmpty()
            if (recipient == null && role == "assistant" && cType == "text" &&
                (nextType == "thoughts" || nextType == "reasoning_recap")
            ) {
                preambleNodeIds.add(id)
            }
        }

        // Replay Canvas tool outputs along the active branch
        val canvasDocs = HashMap<String, ChatGptCanvasDoc>()
        val canvasReplacements = HashMap<String, ProcessedChatGptNode>()
        for ((id, node) in orderedPairs) {
            val reply = node.optJSONObject("message") ?: continue
            val author = reply.optJSONObject("author") ?: continue
            if (author.optString("role").lowercase() != "tool") continue
            val toolName = author.optString("name")
            if (toolName != CANVAS_CREATE_TOOL && toolName != CANVAS_UPDATE_TOOL && toolName != CANVAS_COMMENT_TOOL) continue

            val parentId = node.optString("parent").takeIf { it.isNotBlank() && it != "null" } ?: continue
            val callMsg = mapping.optJSONObject(parentId)?.optJSONObject("message") ?: continue
            if (callMsg.optString("recipient") != toolName) continue

            val canvasMeta = reply.optJSONObject("metadata")?.optJSONObject("canvas") ?: continue
            if (canvasMeta.optBoolean("is_failure", false)) continue
            val textdocId = canvasMeta.optString("textdoc_id").takeIf { it.isNotBlank() && it != "null" } ?: continue

            val callContent = callMsg.optJSONObject("content") ?: continue
            val callType = callContent.optString("content_type").lowercase()
            val callText = when (callType) {
                "code" -> callContent.optString("text")
                "text" -> {
                    val parts = callContent.optJSONArray("parts")
                    buildString {
                        if (parts != null) {
                            for (p in 0 until parts.length()) append(parts.optString(p))
                        }
                    }
                }
                else -> ""
            }
            val parsedCall = parseCanvasCallJson(callText)
            val metaTitle = canvasMeta.optString("title").takeIf { it.isNotBlank() && it != "null" }
            val metaType = canvasMeta.optString("textdoc_type").takeIf { it.isNotBlank() && it != "null" }
            val metaVersion = if (canvasMeta.has("version") && !canvasMeta.isNull("version")) canvasMeta.optInt("version") else null
            val fromVersion = if (canvasMeta.has("from_version") && !canvasMeta.isNull("from_version")) canvasMeta.optInt("from_version") else null

            val renderedBlock: String? = if (toolName == CANVAS_CREATE_TOOL) {
                val doc = ChatGptCanvasDoc(
                    title = metaTitle ?: parsedCall?.optString("name")?.takeIf { it.isNotBlank() && it != "null" } ?: "Canvas",
                    type = metaType ?: parsedCall?.optString("type")?.takeIf { it.isNotBlank() && it != "null" } ?: "document",
                    version = metaVersion,
                    content = parsedCall?.optString("content").orEmpty()
                )
                canvasDocs[textdocId] = doc
                formatCanvasBlock(doc, "Canvas Created: ${doc.title}")
            } else {
                val doc = canvasDocs[textdocId] ?: ChatGptCanvasDoc(
                    title = metaTitle ?: "Canvas",
                    type = metaType ?: "document"
                )
                val known = doc.content != null && (fromVersion == null || doc.version == null || fromVersion == doc.version)
                doc.version = metaVersion
                canvasDocs[textdocId] = doc
                if (toolName == CANVAS_COMMENT_TOOL) {
                    if (!known) doc.content = null
                    null
                } else {
                    val updates = parsedCall?.optJSONArray("updates")
                    if (updates == null || updates.length() == 0) {
                        null
                    } else {
                        var nextContent: String? = if (known) doc.content else null
                        val fallbackReplacements = mutableListOf<String>()
                        for (u in 0 until updates.length()) {
                            val upd = updates.optJSONObject(u) ?: continue
                            val pat = upd.optString("pattern")
                            val rep = upd.optString("replacement")
                            fallbackReplacements.add(rep)
                            if (nextContent == null) {
                                if (pat in FULL_REWRITE_PATTERNS) {
                                    nextContent = rep
                                }
                            } else {
                                nextContent = if (pat in FULL_REWRITE_PATTERNS) {
                                    rep
                                } else {
                                    try {
                                        val regex = Regex(pat, setOf(RegexOption.DOT_MATCHES_ALL))
                                        if (upd.optBoolean("multiple", false)) {
                                            regex.replace(nextContent, rep)
                                        } else {
                                            regex.replaceFirst(nextContent, rep)
                                        }
                                    } catch (_: Exception) {
                                        null
                                    }
                                }
                            }
                        }
                        doc.content = nextContent
                        if (nextContent != null) {
                            formatCanvasBlock(doc, "Canvas Updated: ${doc.title}")
                        } else {
                            val blocks = fallbackReplacements.map { rep ->
                                formatCanvasBlock(doc.copy(content = rep), "Canvas Updated: ${doc.title}")
                            }
                            blocks.joinToString("\n\n")
                        }
                    }
                }
            }

            if (!renderedBlock.isNullOrBlank()) {
                val channel = callMsg.optString("channel").takeIf { it.isNotBlank() && it != "null" }
                canvasReplacements[id] = ProcessedChatGptNode(
                    role = "assistant",
                    recipient = "all",
                    channel = channel,
                    contentType = "text",
                    automationId = null,
                    isCanvasBlock = true,
                    bodyParts = mutableListOf(renderedBlock),
                    metadata = null
                )
            }
        }

        // Filter and normalize visible conversation nodes
        val processedNodes = mutableListOf<ProcessedChatGptNode>()
        for ((id, node) in orderedPairs) {
            val canvasReplacement = canvasReplacements[id]
            if (canvasReplacement != null) {
                processedNodes.add(canvasReplacement)
                continue
            }

            val msg = node.optJSONObject("message") ?: continue
            val metadata = msg.optJSONObject("metadata")
            if (metadata?.optBoolean("is_visually_hidden_from_conversation", false) == true) continue
            if (metadata?.optBoolean("is_thinking_preamble_message", false) == true) continue
            if (id in preambleNodeIds) continue

            val recipient = msg.optString("recipient").takeIf { it.isNotBlank() && it != "null" }
            if (recipient != null && recipient != "all") continue

            val authorObj = msg.optJSONObject("author") ?: continue
            val authorRole = authorObj.optString("role").lowercase()
            if (authorRole == "system") continue

            val contentObj = msg.optJSONObject("content") ?: continue
            val contentType = contentObj.optString("content_type", "text").lowercase()
            if (contentType == "thoughts" ||
                contentType == "reasoning_recap" ||
                contentType == "model_editable_context" ||
                contentType == "user_editable_context" ||
                contentType == "tether_browsing_code"
            ) {
                continue
            }

            if (authorRole == "tool") {
                val toolName = authorObj.optString("name").lowercase()
                if (toolName == "file_search") continue
                val aggMsgs = metadata?.optJSONObject("aggregate_result")?.optJSONArray("messages")
                var hasExecImg = false
                if (aggMsgs != null && contentType == "execution_output") {
                    for (mIdx in 0 until aggMsgs.length()) {
                        if (aggMsgs.optJSONObject(mIdx)?.optString("message_type") == "image") {
                            hasExecImg = true
                            break
                        }
                    }
                }
                var hasMultiImg = false
                if (contentType == "multimodal_text") {
                    val parts = contentObj.optJSONArray("parts")
                    if (parts != null) {
                        for (pIdx in 0 until parts.length()) {
                            val pObj = parts.optJSONObject(pIdx)
                            if (pObj?.optString("content_type") == "image_asset_pointer") {
                                hasMultiImg = true
                                break
                            }
                        }
                    }
                }
                if (!hasExecImg && !hasMultiImg) continue
            } else if (authorRole != "user" && authorRole != "assistant") {
                continue
            }

            val normalizedRole = if (authorRole == "user") "user" else "assistant"
            val partsList = mutableListOf<String>()

            val fallbackMd = metadata?.optJSONObject("model_dil_v2")
                ?.optString("fallbackMarkdown")
                ?.takeIf { it.isNotBlank() && it != "null" }
            if (contentType == "text" && fallbackMd != null) {
                partsList.add(ESCAPE_TAG_REGEX.replace(fallbackMd, "$1"))
            } else {
                when (contentType) {
                    "code" -> {
                        val codeBody = contentObj.optString("text").trim('\n', '\r')
                        val lang = contentObj.optString("language").takeIf { it != "null" }?.trim().orEmpty()
                        if (codeBody.isNotBlank()) {
                            val maxRun = BACKTICK_RUN_REGEX.findAll(codeBody).maxOfOrNull { it.value.length } ?: 0
                            val fence = "`".repeat(maxOf(3, maxRun + 1))
                            partsList.add("$fence$lang\n$codeBody\n$fence")
                        }
                    }
                    "execution_output" -> {
                        val aggMsgs = metadata?.optJSONObject("aggregate_result")?.optJSONArray("messages")
                        val imgs = mutableListOf<String>()
                        if (aggMsgs != null) {
                            for (mIdx in 0 until aggMsgs.length()) {
                                val mObj = aggMsgs.optJSONObject(mIdx) ?: continue
                                if (mObj.optString("message_type") == "image") {
                                    imgs.add("[image]")
                                }
                            }
                        }
                        if (imgs.isNotEmpty()) {
                            partsList.add(imgs.joinToString("\n"))
                        } else {
                            val outText = contentObj.optString("text").trim('\n', '\r')
                            if (outText.isNotBlank()) partsList.add("Result:\n```\n$outText\n```")
                        }
                    }
                    "tether_quote" -> {
                        val qTitle = contentObj.optString("title").takeIf { it.isNotBlank() && it != "null" }
                        val qText = contentObj.optString("text").takeIf { it.isNotBlank() && it != "null" }
                        val qUrl = contentObj.optString("url").takeIf { it.isNotBlank() && it != "null" }
                        val quoteBody = qTitle ?: qText.orEmpty()
                        if (quoteBody.isNotBlank()) {
                            val line = if (qUrl != null) "> [${escapeMdText(quoteBody)}](<${escapeMdUrl(qUrl)}>)" else "> $quoteBody"
                            partsList.add(line)
                        }
                    }
                    "tether_browsing_display" -> {
                        val metaList = metadata?.optJSONObject("_cite_metadata")?.optJSONArray("metadata_list")
                        if (metaList != null && metaList.length() > 0) {
                            val lines = buildList {
                                for (mIdx in 0 until metaList.length()) {
                                    val entry = metaList.optJSONObject(mIdx) ?: continue
                                    val t = entry.optString("title").takeIf { it.isNotBlank() && it != "null" } ?: "Source"
                                    val u = entry.optString("url").takeIf { it.isNotBlank() && it != "null" }
                                    add(if (u != null) "> [${escapeMdText(t)}](<${escapeMdUrl(u)}>)" else "> $t")
                                }
                            }
                            if (lines.isNotEmpty()) partsList.add(lines.joinToString("\n"))
                        }
                    }
                    else -> {
                        val parts = contentObj.optJSONArray("parts")
                        if (parts != null) {
                            for (i in 0 until parts.length()) {
                                when (val part = parts.opt(i)) {
                                    is String -> if (part.isNotEmpty()) partsList.add(part)
                                    is JSONObject -> {
                                        val pType = part.optString("content_type").lowercase()
                                        when (pType) {
                                            "image_asset_pointer" -> partsList.add("[image]")
                                            "audio_transcription" -> {
                                                val tr = part.optString("text").trim()
                                                if (tr.isNotBlank()) partsList.add("[audio] $tr")
                                            }
                                            "audio_asset_pointer", "real_time_user_audio_video_asset_pointer" -> { /* omit binary pointer */ }
                                            else -> {
                                                val txt = part.optString("text").takeIf { it.isNotBlank() }
                                                    ?: part.optString("content").takeIf { it.isNotBlank() }
                                                if (txt != null) partsList.add(txt)
                                            }
                                        }
                                    }
                                }
                            }
                        } else {
                            val txt = contentObj.optString("text")
                            if (txt.isNotBlank()) partsList.add(txt)
                        }
                    }
                }
            }

            val attachments = getAttachmentNames(metadata)
            val combinedPartsText = partsList.joinToString("").trim()
            if (normalizedRole == "assistant" && contentType == "text" && combinedPartsText.isBlank() && attachments.isEmpty()) {
                continue
            }
            if (combinedPartsText.isBlank() && attachments.isEmpty()) continue

            processedNodes.add(
                ProcessedChatGptNode(
                    role = normalizedRole,
                    recipient = recipient,
                    channel = msg.optString("channel").takeIf { it.isNotBlank() && it != "null" },
                    contentType = contentType,
                    automationId = metadata?.optString("automation_id")?.takeIf { it.isNotBlank() && it != "null" },
                    isCanvasBlock = false,
                    bodyParts = partsList,
                    metadata = metadata
                )
            )
        }

        // Merge continuation nodes (`mergeContinuationNodes` in chatgpt-exporter)
        val mergedNodes = mutableListOf<ProcessedChatGptNode>()
        var prevEndedWithCanvas = false
        for (pNode in processedNodes) {
            val prev = mergedNodes.lastOrNull()
            val canMerge = prev != null &&
                prev.role == "assistant" &&
                pNode.role == "assistant" &&
                prev.recipient == "all" &&
                pNode.recipient == "all" &&
                prev.contentType == "text" &&
                pNode.contentType == "text" &&
                pNode.automationId == null &&
                pNode.bodyParts.isNotEmpty() &&
                prev.bodyParts.isNotEmpty()
            if (canMerge && prev != null) {
                val prevTail = prev.bodyParts.last()
                val sep = if (
                    prev.channel != pNode.channel ||
                    pNode.isCanvasBlock ||
                    prevEndedWithCanvas ||
                    Regex("(?:^|\\n):::[ \\t]*$").containsMatchIn(prevTail)
                ) "\n\n" else ""
                prevEndedWithCanvas = pNode.isCanvasBlock
                val lastIdx = prev.bodyParts.lastIndex
                prev.bodyParts[lastIdx] = prev.bodyParts[lastIdx] + sep + pNode.bodyParts.first()
                for (k in 1 until pNode.bodyParts.size) {
                    prev.bodyParts.add(pNode.bodyParts[k])
                }
                if (pNode.metadata != null && prev.metadata != null) {
                    val citations = pNode.metadata.optJSONArray("citations")
                    if (citations != null && citations.length() > 0) {
                        val dest = prev.metadata.optJSONArray("citations") ?: JSONArray().also {
                            prev.metadata.put("citations", it)
                        }
                        for (c in 0 until citations.length()) dest.put(citations.opt(c))
                    }
                    val refs = pNode.metadata.optJSONArray("content_references")
                    if (refs != null && refs.length() > 0) {
                        val dest = prev.metadata.optJSONArray("content_references") ?: JSONArray().also {
                            prev.metadata.put("content_references", it)
                        }
                        for (r in 0 until refs.length()) dest.put(refs.opt(r))
                    }
                }
            } else {
                mergedNodes.add(pNode)
                prevEndedWithCanvas = pNode.isCanvasBlock
            }
        }

        val messages = mutableListOf<ExtractedMessage>()
        for (mNode in mergedNodes) {
            val rawJoined = mNode.bodyParts
                .filter { it.isNotBlank() }
                .joinToString(if (mNode.bodyParts.size > 1 && mNode.recipient == "all") "" else "\n\n")
            val cleanedBody = if (mNode.role == "assistant") {
                cleanChatGptContentReferences(rawJoined, mNode.metadata)
            } else {
                normalizeCitationText(rawJoined)
            }
            val attachments = getAttachmentNames(mNode.metadata)
            val fullText = if (attachments.isNotEmpty()) {
                val attLines = attachments.joinToString("\n") { "- Attachment: $it" }
                if (cleanedBody.isNotBlank()) "${cleanedBody.trimEnd()}\n\n$attLines" else attLines
            } else {
                cleanedBody
            }.trim()

            if (fullText.isBlank()) continue
            val segments = splitMarkdownIntoSegments(fullText)
            if (segments.isNotEmpty()) {
                messages.add(ExtractedMessage(role = mNode.role, segments = segments))
            }
        }

        if (messages.isEmpty()) return null
        val codeCount = messages.sumOf { m -> m.segments.count { it.type == "code" } }
        val markdown = formatTranscriptMarkdown(
            providerLabel = "ChatGPT",
            sourceUrl = fallbackUrl,
            pageTitle = title,
            messages = messages
        )
        return ExtractedTranscript(
            providerId = "chatgpt",
            providerLabel = "ChatGPT",
            sourceUrl = fallbackUrl,
            pageTitle = title,
            messages = messages,
            codeBlockCount = codeCount,
            markdownContent = markdown,
            usedHeuristicFallback = false,
            extractionTier = "session_api"
        )
    }

    /**
     * Pure Kotlin parser for Claude `/api/organizations/<orgId>/chat_conversations/<id>` JSON.
     */
    fun parseClaudeConversationJson(
        jsonText: String,
        fallbackTitle: String = "Claude",
        fallbackUrl: String = "https://claude.ai"
    ): ExtractedTranscript? {
        val root = try { JSONObject(jsonText) } catch (_: Exception) { return null }
        val chatMessages = root.optJSONArray("chat_messages") ?: return null
        val title = root.optString("name").takeIf { it.isNotBlank() && it != "null" } ?: fallbackTitle

        val byUuid = HashMap<String, JSONObject>()
        val rawList = mutableListOf<JSONObject>()
        for (i in 0 until chatMessages.length()) {
            val item = chatMessages.optJSONObject(i) ?: continue
            rawList.add(item)
            val uuid = item.optString("uuid")
            if (uuid.isNotBlank()) byUuid[uuid] = item
        }

        val currentLeaf = root.optString("current_leaf_message_uuid")
        val ordered = if (currentLeaf.isNotBlank() && byUuid.containsKey(currentLeaf)) {
            val branch = mutableListOf<JSONObject>()
            val visited = HashSet<String>()
            var cur: String? = currentLeaf
            while (cur != null && visited.add(cur)) {
                val item = byUuid[cur] ?: break
                branch.add(item)
                val parent = item.optString("parent_message_uuid")
                cur = parent.takeIf {
                    it.isNotBlank() && it != "null" && it != "00000000-0000-4000-8000-000000000000" && byUuid.containsKey(it)
                }
            }
            branch.reverse()
            branch
        } else {
            rawList.sortedBy { it.optInt("index", Int.MAX_VALUE) }
        }

        val messages = mutableListOf<ExtractedMessage>()
        for (item in ordered) {
            val sender = item.optString("sender").lowercase()
            val role = when (sender) {
                "human", "user" -> "user"
                "assistant" -> "assistant"
                else -> continue
            }
            val contentArray = item.optJSONArray("content")
            val rawText = if (contentArray != null && contentArray.length() > 0) {
                buildString {
                    for (j in 0 until contentArray.length()) {
                        val block = contentArray.optJSONObject(j) ?: continue
                        val blockType = block.optString("type", "text").lowercase()
                        if (blockType == "text") {
                            val t = ANTML_THINKING_REGEX.replace(block.optString("text"), "").trim()
                            if (t.isNotBlank()) {
                                if (isNotEmpty()) append("\n\n")
                                append(t)
                            }
                        }
                    }
                }
            } else {
                ANTML_THINKING_REGEX.replace(item.optString("text"), "")
            }.trim()

            val attachments = item.optJSONArray("attachments")
            val attachmentLines = buildList {
                if (attachments != null) {
                    for (a in 0 until attachments.length()) {
                        val att = attachments.optJSONObject(a) ?: continue
                        val fname = att.optString("file_name").takeIf { it.isNotBlank() && it != "null" }
                        if (fname != null) add("- Attachment: $fname")
                    }
                }
            }.joinToString("\n")

            val bodyText = if (attachmentLines.isNotBlank()) {
                if (rawText.isNotBlank()) "$rawText\n\n$attachmentLines" else attachmentLines
            } else {
                rawText
            }

            if (bodyText.isBlank()) continue
            val segments = splitMarkdownIntoSegments(bodyText)
            if (segments.isNotEmpty()) {
                messages.add(ExtractedMessage(role = role, segments = segments))
            }
        }

        if (messages.isEmpty()) return null
        val codeCount = messages.sumOf { m -> m.segments.count { it.type == "code" } }
        val markdown = formatTranscriptMarkdown(
            providerLabel = "Claude",
            sourceUrl = fallbackUrl,
            pageTitle = title,
            messages = messages
        )
        return ExtractedTranscript(
            providerId = "claude",
            providerLabel = "Claude",
            sourceUrl = fallbackUrl,
            pageTitle = title,
            messages = messages,
            codeBlockCount = codeCount,
            markdownContent = markdown,
            usedHeuristicFallback = false,
            extractionTier = "session_api"
        )
    }

    /**
     * Pure Kotlin parser for DeepSeek `/api/v0/chat/history_messages?chat_session_id=<id>&cache_version=0` JSON.
     * Enforces API envelope `code`/`biz_code` validation when present, walks the active branch via
     * `current_message_id`, extracts `REQUEST`/`RESPONSE`/`FILE` fragments (or legacy flat `content`),
     * strips `THINK` / `<think>` reasoning, and resolves `SEARCH.results` citations & `**Sources:**`.
     */
    fun parseDeepSeekHistoryJson(
        jsonText: String,
        fallbackTitle: String = "DeepSeek",
        fallbackUrl: String = "https://chat.deepseek.com"
    ): ExtractedTranscript? {
        val root = try { JSONObject(jsonText) } catch (_: Exception) { return null }
        if (root.has("code") && root.optInt("code", 0) != 0) return null
        val dataObj = root.optJSONObject("data")
        if (dataObj != null && dataObj.has("biz_code") && dataObj.optInt("biz_code", 0) != 0) return null
        val bizData = dataObj?.optJSONObject("biz_data")
            ?: root.optJSONObject("biz_data")
            ?: dataObj
            ?: root
        val chatMessages = bizData.optJSONArray("chat_messages") ?: return null
        val sessionObj = bizData.optJSONObject("chat_session")
        val sessionTitle = sessionObj?.optString("title")
            ?.takeIf { it.isNotBlank() && it != "null" && it != "Untitled Chat" }
            ?: fallbackTitle

        val rawItems = mutableListOf<JSONObject>()
        val byId = HashMap<String, JSONObject>()
        for (i in 0 until chatMessages.length()) {
            val item = chatMessages.optJSONObject(i) ?: continue
            rawItems.add(item)
            val msgId = item.opt("message_id")?.takeIf { it != JSONObject.NULL }?.toString()
            if (!msgId.isNullOrBlank()) byId[msgId] = item
        }

        val currentMsgId = sessionObj?.opt("current_message_id")
            ?.takeIf { it != JSONObject.NULL }
            ?.toString()
            ?.takeIf { it.isNotBlank() }
        val ordered = if (!currentMsgId.isNullOrBlank() && byId.containsKey(currentMsgId)) {
            val branch = mutableListOf<JSONObject>()
            val visited = HashSet<String>()
            var cur: String? = currentMsgId
            while (cur != null && visited.add(cur)) {
                val item = byId[cur] ?: break
                branch.add(item)
                val parentId = item.opt("parent_id")?.takeIf { it != JSONObject.NULL }?.toString()
                cur = parentId?.takeIf { it.isNotBlank() && byId.containsKey(it) }
            }
            branch.reverse()
            branch
        } else {
            rawItems
        }

        data class DsSearchSource(val citeIndex: Int?, val title: String?, val url: String, val siteName: String?)

        val messages = mutableListOf<ExtractedMessage>()
        for (item in ordered) {
            val roleRaw = item.optString("role").lowercase()
            val role = when (roleRaw) {
                "user", "human" -> "user"
                "assistant", "model" -> "assistant"
                else -> continue
            }

            val searchSources = mutableListOf<DsSearchSource>()
            val attachmentNames = LinkedHashSet<String>()
            val fragmentBodyParts = mutableListOf<String>()

            fun collectFileObject(fileObj: JSONObject?) {
                if (fileObj == null) return
                val fname = listOf("file_name", "name", "filename", "title", "content")
                    .firstNotNullOfOrNull { key ->
                        fileObj.optString(key).takeIf { it.isNotBlank() && it != "null" }
                    }
                if (fname != null) attachmentNames.add(fname)
            }

            val itemFiles = item.optJSONArray("files")
            if (itemFiles != null) {
                for (fi in 0 until itemFiles.length()) {
                    collectFileObject(itemFiles.optJSONObject(fi))
                }
            }

            val fragments = item.optJSONArray("fragments")
            if (fragments != null && fragments.length() > 0) {
                for (j in 0 until fragments.length()) {
                    val frag = fragments.optJSONObject(j) ?: continue
                    val fragType = frag.optString("type").uppercase()
                    when (fragType) {
                        "THINK" -> continue
                        "SEARCH" -> {
                            val results = frag.optJSONArray("results")
                            if (results != null) {
                                for (rIdx in 0 until results.length()) {
                                    val rObj = results.optJSONObject(rIdx) ?: continue
                                    val rUrl = rObj.optString("url").takeIf { it.isNotBlank() && it != "null" } ?: continue
                                    val rTitle = rObj.optString("title").takeIf { it.isNotBlank() && it != "null" }
                                    val rSite = rObj.optString("site_name").takeIf { it.isNotBlank() && it != "null" }
                                    val citeIdx = if (rObj.has("cite_index")) rObj.optInt("cite_index", rIdx + 1) else (rIdx + 1)
                                    searchSources.add(DsSearchSource(citeIdx, rTitle, rUrl, rSite))
                                }
                            }
                        }
                        "FILE" -> {
                            val fragFiles = frag.optJSONArray("files")
                            if (fragFiles != null && fragFiles.length() > 0) {
                                for (fi in 0 until fragFiles.length()) {
                                    collectFileObject(fragFiles.optJSONObject(fi))
                                }
                            } else {
                                collectFileObject(frag)
                            }
                        }
                        else -> {
                            val content = frag.optString("content").takeIf { it.isNotBlank() && it != "null" }
                            if (content != null) fragmentBodyParts.add(content)
                        }
                    }
                }
            }

            var bodyText = if (fragmentBodyParts.isNotEmpty()) {
                fragmentBodyParts.joinToString("\n\n")
            } else {
                item.optString("content").takeIf { it != "null" }.orEmpty()
            }
            bodyText = DEEPSEEK_THINK_TAG_REGEX.replace(bodyText, "").trim()

            if (role == "assistant" && searchSources.isNotEmpty()) {
                if (bodyText.isNotBlank()) {
                    bodyText = DEEPSEEK_CITATION_REGEX.replace(bodyText) { match ->
                        val num = match.groupValues[1].toIntOrNull()
                        val src = if (num != null) {
                            searchSources.firstOrNull { it.citeIndex == num }
                                ?: searchSources.getOrNull(num - 1)
                        } else null
                        if (src != null) {
                            "(${formatSourceLink(src.title, src.url, src.siteName)})"
                        } else {
                            match.value
                        }
                    }
                }
                val seenUrls = HashSet<String>()
                val dedupedSources = searchSources.filter { seenUrls.add(it.url) }
                if (dedupedSources.isNotEmpty()) {
                    val srcSection = buildString {
                        append("**Sources:**\n\n")
                        append(dedupedSources.joinToString("\n") { s ->
                            "- ${formatSourceLink(s.title, s.url, s.siteName)}"
                        })
                    }
                    bodyText = if (bodyText.isNotBlank()) "${bodyText.trimEnd()}\n\n$srcSection" else srcSection
                }
            }

            if (attachmentNames.isNotEmpty()) {
                val attLines = attachmentNames.joinToString("\n") { "- Attachment: $it" }
                bodyText = if (bodyText.isNotBlank()) "${bodyText.trimEnd()}\n\n$attLines" else attLines
            }

            if (bodyText.isBlank()) continue
            val segments = splitMarkdownIntoSegments(bodyText)
            if (segments.isNotEmpty()) {
                messages.add(ExtractedMessage(role = role, segments = segments))
            }
        }

        if (messages.isEmpty()) return null
        val codeCount = messages.sumOf { m -> m.segments.count { it.type == "code" } }
        val markdown = formatTranscriptMarkdown(
            providerLabel = "DeepSeek",
            sourceUrl = fallbackUrl,
            pageTitle = sessionTitle,
            messages = messages
        )
        return ExtractedTranscript(
            providerId = "deepseek",
            providerLabel = "DeepSeek",
            sourceUrl = fallbackUrl,
            pageTitle = sessionTitle,
            messages = messages,
            codeBlockCount = codeCount,
            markdownContent = markdown,
            usedHeuristicFallback = false,
            extractionTier = "session_api"
        )
    }

    /**
     * Tier 1: Instant same-origin session-API fetch (`credentials: 'include'`) for logged-in
     * ChatGPT (`/c/<id>`, `/g/<gizmo>/c/<id>`, `/share/<id>` + workspace `Chatgpt-Account-Id`),
     * Claude (`/chat/<id>`), and DeepSeek (`/a/chat/s/<id>`).
     * Silently falls back (`ok: false, tier: 2`) on guest views, Gemini `batchexecute`, or non-200.
     */
    fun buildSessionApiFetchScript(providerId: String): String {
        val safeProvider = JSONObject.quote(providerId.lowercase())
        return """
            (function() {
              try {
                var providerHint = $safeProvider;
                var href = String(window.location.href || '');
                var host = String(window.location.hostname || '').toLowerCase();
                var path = String(window.location.pathname || '');

                if (typeof fetch !== 'function') {
                  window.__multiAiSessionFetchState = { done: true, ok: false, tier: 2 };
                  return JSON.stringify({ started: false, supported: false, immediate: true, tier: 2 });
                }

                var isChatGpt = host.indexOf('chatgpt.com') !== -1 || host.indexOf('chat.openai.com') !== -1 || providerHint === 'chatgpt';
                var isClaude = host.indexOf('claude.ai') !== -1 || providerHint === 'claude';
                var isDeepSeek = host.indexOf('deepseek.com') !== -1 || providerHint === 'deepseek';

                var isChatGptShare = isChatGpt && path.indexOf('/share') === 0 && !/\/continue\/?$/.test(path);
                var chatGptMatch = isChatGpt
                  ? (path.match(/^\/(?:share(?:\/[a-z]+)?|c|g\/[a-z0-9-]+\/c)\/([a-zA-Z0-9-]+)/i))
                  : null;
                var claudeMatch = isClaude ? path.match(/^\/chat\/([a-zA-Z0-9-]+)/) : null;
                var deepSeekMatch = isDeepSeek ? path.match(/^\/a\/chat\/s\/([a-zA-Z0-9_-]+)/) : null;

                // Guest /uc/ URLs, Gemini batchexecute, and home pages skip straight to Tier 2
                if (!chatGptMatch && !claudeMatch && !deepSeekMatch) {
                  window.__multiAiSessionFetchState = { done: true, ok: false, tier: 2 };
                  return JSON.stringify({ started: false, supported: false, immediate: true, tier: 2 });
                }

                var state = { done: false, ok: false, tier: 1, source: '', payload: null };
                window.__multiAiSessionFetchState = state;

                function splitSegments(rawText) {
                  var text = String(rawText || '').trim();
                  if (!text) return [];
                  var segments = [];
                  var regex = /(`{3,})([a-zA-Z0-9_+.-]*)\s*\n([\s\S]*?)\n?\1/g;
                  var lastIdx = 0;
                  var m;
                  while ((m = regex.exec(text)) !== null) {
                    if (m.index > lastIdx) {
                      var before = text.slice(lastIdx, m.index).trim();
                      if (before) segments.push({ type: 'text', language: '', content: before });
                    }
                    var codeBody = (m[3] || '').replace(/^\n+|\n+$/g, '');
                    if (codeBody.length > 0) {
                      segments.push({ type: 'code', language: (m[2] || '').toLowerCase(), content: codeBody });
                    }
                    lastIdx = regex.lastIndex;
                  }
                  if (lastIdx < text.length) {
                    var tail = text.slice(lastIdx).trim();
                    if (tail) segments.push({ type: 'text', language: '', content: tail });
                  }
                  return segments;
                }

                function fetchJsonWithTimeout(url, options, timeoutMs) {
                  var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
                  var timer = ctrl ? setTimeout(function() { try { ctrl.abort(); } catch (_) {} }, timeoutMs || 3500) : null;
                  var opts = Object.assign({ credentials: 'include' }, options || {});
                  if (ctrl) opts.signal = ctrl.signal;
                  return fetch(url, opts).then(function(res) {
                    if (timer) clearTimeout(timer);
                    if (!res || !res.ok) throw new Error('HTTP ' + (res ? res.status : 0));
                    return res.json();
                  }, function(err) {
                    if (timer) clearTimeout(timer);
                    throw err;
                  });
                }

                function finishFail() {
                  state.ok = false;
                  state.tier = 2;
                  state.payload = null;
                  state.done = true;
                }

                function finishSuccess(title, source, messages) {
                  if (!messages || !messages.length) {
                    finishFail();
                    return;
                  }
                  state.ok = true;
                  state.tier = 1;
                  state.source = source;
                  state.payload = JSON.stringify({
                    title: title || document.title || '',
                    url: href,
                    usedHeuristicFallback: false,
                    extractionTier: 'session_api',
                    messages: messages
                  });
                  state.done = true;
                }

                function normalizeCitationTextJs(str) {
                  return String(str || '')
                    .replace(/[\u00A0\u202F\u2007\u2060]/g, ' ')
                    .replace(/[\u2010-\u2015\u2212]/g, '-')
                    .replace(/[\uE203\uE204]/g, '');
                }

                function escMdText(s) {
                  return String(s || '').replace(/\\/g, '\\\\').replace(/\[/g, '\\[').replace(/\]/g, '\\]').replace(/\n/g, ' ');
                }

                function escMdUrl(s) {
                  return String(s || '').replace(/</g, '%3C').replace(/>/g, '%3E').replace(/\n/g, '');
                }

                function fmtSourceLink(src) {
                  var label = (src && (src.attribution || src.title || src.url)) ? String(src.attribution || src.title || src.url).trim() : 'Source';
                  var u = src && src.url ? String(src.url).trim() : '';
                  if (!u) return escMdText(label);
                  return '[' + escMdText(label) + '](<' + escMdUrl(u) + '>)';
                }

                function cleanChatGptCitationsJs(input, metadata) {
                  var out = normalizeCitationTextJs(input);
                  var refs = (metadata && Array.isArray(metadata.content_references)) ? metadata.content_references : [];
                  var nonFootnote = refs.filter(function(r) { return r && r.type !== 'sources_footnote'; });
                  nonFootnote.sort(function(a, b) {
                    return ((b.matched_text || '').length) - ((a.matched_text || '').length);
                  });
                  var fileReps = [];
                  for (var ri = 0; ri < nonFootnote.length; ri++) {
                    var ref = nonFootnote[ri];
                    if (!ref.matched_text) continue;
                    if (ref.type === 'client_defined_widget' && ref.data && ref.data.widget_type === 'code_block') continue;
                    if (ref.type === 'url') continue;
                    var matched = normalizeCitationTextJs(ref.matched_text);
                    if (!matched) continue;
                    var rep = '';
                    if (ref.type === 'client_defined_widget' && ref.data && ref.data.widget_type === 'charts_widget_v2') {
                      var ch = ref.data.content || {};
                      if (ch.xKey && Array.isArray(ch.series) && ch.series.length && Array.isArray(ch.data) && ch.data.length) {
                        var hdr = [ch.xKey].concat(ch.series.map(function(sr) { return sr.label || sr.dataKey; }));
                        var rows = ch.data.map(function(pt, pi) {
                          var fmt = ch.formattedData && ch.formattedData[pi];
                          var cells = [pt[ch.xKey]].concat(ch.series.map(function(sr) {
                            if (fmt && fmt[sr.dataKey] != null) return fmt[sr.dataKey];
                            return pt[sr.dataKey] == null ? '' : String(pt[sr.dataKey]) + (sr.valueSuffix || '');
                          }));
                          return '| ' + cells.map(function(v) { return String(v == null ? '' : v).replace(/\|/g, '\\|').replace(/\n/g, ' '); }).join(' | ') + ' |';
                        });
                        var tbl = '| ' + hdr.join(' | ') + ' |\n| ' + hdr.map(function() { return '---'; }).join(' | ') + ' |\n' + rows.join('\n');
                        rep = (ch.meta && ch.meta.description) ? (String(ch.meta.description).trim() + '\n\n' + tbl) : tbl;
                      }
                    } else if (ref.type === 'client_defined_widget' && ref.data && ref.data.widget_type === 'writing_block') {
                      var wBody = typeof ref.data.content === 'string' ? ref.data.content.trim() : '';
                      var wSubj = typeof ref.data.subject === 'string' ? ref.data.subject.trim() : '';
                      rep = wSubj ? ('**' + escMdText(wSubj) + '**' + (wBody ? '\n\n' + wBody : '')) : wBody;
                    } else if (ref.type === 'image_group' || ref.type === 'image_v2') {
                      var imgs = (ref.images || []).map(function(en) {
                        var im = en.image_result || en;
                        var src = im && im.content_url ? String(im.content_url).trim() : '';
                        if (!src) return '';
                        var md = '![' + escMdText((im.title || 'Image').trim()) + '](<' + escMdUrl(src) + '>)';
                        return im.url ? ('[' + md + '](<' + escMdUrl(String(im.url).trim()) + '>)') : md;
                      }).filter(Boolean).join('\n\n');
                      rep = imgs || String(ref.alt || '').replace(/\[([^\]]*)\]\(\)/g, '${'$'}1');
                    } else {
                      var srcs = [];
                      (ref.items || []).forEach(function(it) {
                        srcs.push(it);
                        if (Array.isArray(it.supporting_websites)) it.supporting_websites.forEach(function(sw) { srcs.push(sw); });
                      });
                      (ref.fallback_items || []).forEach(function(fi) { srcs.push(fi); });
                      if (!srcs.length && ref.type === 'file' && ref.name) srcs.push({ title: ref.name });
                      if (!srcs.length && (ref.url || ref.title || ref.attribution)) srcs.push(ref);
                      if (!srcs.length && Array.isArray(ref.safe_urls)) ref.safe_urls.filter(Boolean).forEach(function(u) { srcs.push({ title: u, url: u }); });
                      var seenSrc = {};
                      var dedup = [];
                      srcs.forEach(function(s) {
                        var k = (s && (s.url || s.attribution || s.title)) ? String(s.url || s.attribution || s.title).trim() : '';
                        if (k && !seenSrc[k]) { seenSrc[k] = true; dedup.push(s); }
                      });
                      rep = dedup.length
                        ? ('(' + dedup.map(fmtSourceLink).join(', ') + ')')
                        : String(ref.alt || '').replace(/\[([^\]]*)\]\(\)/g, '${'$'}1');
                    }
                    out = out.split(matched).join(rep);
                    if (ref.type === 'file' && rep && fileReps.indexOf(rep) === -1) fileReps.push(rep);
                  }
                  out = out.replace(/^:::writing\{([^}\n]*)\}[ \t]*\n([\s\S]*?)\n:::[ \t]*$/gm, function(_, attrs, content) {
                    var sm = /(?:^|\s)subject="([^"]*)"/.exec(attrs || '');
                    var subj = sm && sm[1] ? sm[1].trim() : '';
                    var body = String(content || '').trim();
                    return subj ? ('**' + escMdText(subj) + '**' + (body ? '\n\n' + body : '')) : body;
                  });
                  fileReps.forEach(function(fr) {
                    var esc = fr.replace(/[.*+?^${'$'}()|[\]\\]/g, '\\$&');
                    out = out.replace(new RegExp(esc + '(?:\\s*' + esc + ')+', 'g'), fr);
                  });
                  out = out.replace(/\uE200url\uE202([^\uE200\uE201\uE202]*)\uE202([^\uE200\uE201\uE202]+)\uE201/g, function(_, l, u) {
                    return fmtSourceLink({ title: l, url: u });
                  });
                  out = out.replace(/\uE200entity\uE202([^\uE200\uE201]*)\uE201/g, function(m, d) {
                    try { var p = JSON.parse(d); if (Array.isArray(p) && typeof p[1] === 'string') return escMdText(p[1]); } catch (_) {}
                    return m;
                  });
                  out = out.replace(/\uE200image_group\uE202[^\uE200\uE201]*\uE201/g, '');
                  out = out.replace(/\uE200cite(?:\uE202[^\uE200\uE201]*)+\uE201/g, '');
                  var footSources = [];
                  refs.filter(function(r) { return r && r.type === 'sources_footnote'; }).forEach(function(r) {
                    var list = r.sources || r.items || r.fallback_items || (Array.isArray(r.safe_urls) ? r.safe_urls.map(function(u) { return { title: u, url: u }; }) : []);
                    (list || []).forEach(function(s) { footSources.push(s); });
                  });
                  if (footSources.length) {
                    var seenF = {};
                    var uniqF = [];
                    footSources.forEach(function(s) {
                      var k = (s && (s.url || s.attribution || s.title)) ? String(s.url || s.attribution || s.title).trim() : '';
                      if (k && !seenF[k]) { seenF[k] = true; uniqF.push(s); }
                    });
                    if (uniqF.length) {
                      out = out.trimEnd() + '\n\n**Sources:**\n\n' + uniqF.map(function(s) { return '- ' + fmtSourceLink(s); }).join('\n');
                    }
                  }
                  return out.replace(/[\uE200-\uE20F]/g, '');
                }

                function processChatGptConversation(conv) {
                  if (!conv || !conv.mapping) { finishFail(); return; }
                  var startId = conv.current_node;
                  if (!startId) {
                    var keys = Object.keys(conv.mapping);
                    for (var ki = 0; ki < keys.length; ki++) {
                      var kn = conv.mapping[keys[ki]];
                      if (kn && (!kn.children || !kn.children.length)) { startId = keys[ki]; break; }
                    }
                  }
                  if (!startId) { finishFail(); return; }

                  var ordered = [];
                  var visited = {};
                  var cur = startId;
                  while (cur && !visited[cur]) {
                    visited[cur] = true;
                    var node = conv.mapping[cur];
                    if (!node) break;
                    ordered.push({ id: cur, node: node });
                    cur = node.parent || null;
                  }
                  ordered.reverse();

                  var preambleIds = {};
                  for (var pi = 0; pi < ordered.length - 1; pi++) {
                    var pm = ordered[pi].node.message;
                    var nm = ordered[pi + 1].node.message;
                    if (pm && nm && pm.recipient == null && pm.author && pm.author.role === 'assistant' &&
                      pm.content && pm.content.content_type === 'text' &&
                      nm.content && (nm.content.content_type === 'thoughts' || nm.content.content_type === 'reasoning_recap')) {
                      preambleIds[ordered[pi].id] = true;
                    }
                  }

                  var pNodes = [];
                  for (var i = 0; i < ordered.length; i++) {
                    var item = ordered[i];
                    var msg = item.node.message;
                    if (!msg || !msg.content) continue;
                    var meta = msg.metadata || {};
                    if (meta.is_visually_hidden_from_conversation || meta.is_thinking_preamble_message || preambleIds[item.id]) continue;
                    if (msg.recipient != null && msg.recipient !== 'all') continue;
                    var role = msg.author && msg.author.role ? String(msg.author.role).toLowerCase() : '';
                    if (role === 'system') continue;
                    var cType = String(msg.content.content_type || 'text').toLowerCase();
                    if (cType === 'thoughts' || cType === 'reasoning_recap' || cType === 'model_editable_context' || cType === 'user_editable_context' || cType === 'tether_browsing_code') continue;
                    if (role === 'tool') {
                      if (msg.author && msg.author.name === 'file_search') continue;
                      var hasImg = cType === 'execution_output' && meta.aggregate_result && Array.isArray(meta.aggregate_result.messages) &&
                        meta.aggregate_result.messages.some(function(x) { return x && x.message_type === 'image'; });
                      var hasMultiImg = cType === 'multimodal_text' && Array.isArray(msg.content.parts) &&
                        msg.content.parts.some(function(p) { return p && typeof p === 'object' && p.content_type === 'image_asset_pointer'; });
                      if (!hasImg && !hasMultiImg) continue;
                    } else if (role !== 'user' && role !== 'assistant') {
                      continue;
                    }
                    var normRole = role === 'user' ? 'user' : 'assistant';
                    var partsOut = [];
                    var fallbackMd = meta.model_dil_v2 && typeof meta.model_dil_v2.fallbackMarkdown === 'string' && meta.model_dil_v2.fallbackMarkdown.trim()
                      ? meta.model_dil_v2.fallbackMarkdown : null;
                    if (cType === 'text' && fallbackMd) {
                      partsOut.push(fallbackMd.replace(/<escape>([\s\S]*?)<\/escape>/g, '${'$'}1'));
                    } else if (cType === 'code') {
                      var codeText = String(msg.content.text || '').replace(/^\n+|\n+$/g, '');
                      if (codeText) partsOut.push('```' + (msg.content.language || '') + '\n' + codeText + '\n```');
                    } else if (cType === 'tether_quote') {
                      var qTxt = msg.content.title || msg.content.text || '';
                      if (qTxt) partsOut.push('> ' + qTxt);
                    } else if (cType === 'tether_browsing_display') {
                      var ml = meta._cite_metadata && meta._cite_metadata.metadata_list;
                      if (Array.isArray(ml) && ml.length) {
                        partsOut.push(ml.map(function(e) { return '> [' + escMdText(e.title || 'Source') + '](<' + escMdUrl(e.url || '') + '>)'; }).join('\n'));
                      }
                    } else if (cType === 'execution_output') {
                      if (meta.aggregate_result && Array.isArray(meta.aggregate_result.messages)) {
                        var imgsOut = meta.aggregate_result.messages.filter(function(m) { return m && m.message_type === 'image'; }).map(function() { return '[image]'; });
                        if (imgsOut.length) partsOut.push(imgsOut.join('\n'));
                      } else if (msg.content.text) {
                        partsOut.push('Result:\n```\n' + msg.content.text + '\n```');
                      }
                    } else if (Array.isArray(msg.content.parts)) {
                      for (var p = 0; p < msg.content.parts.length; p++) {
                        var part = msg.content.parts[p];
                        if (typeof part === 'string' && part.length) partsOut.push(part);
                        else if (part && typeof part === 'object') {
                          if (part.content_type === 'image_asset_pointer') partsOut.push('[image]');
                          else if (part.content_type === 'audio_transcription' && part.text) partsOut.push('[audio] ' + part.text);
                          else if (part.content_type !== 'audio_asset_pointer' && part.content_type !== 'real_time_user_audio_video_asset_pointer' && (part.text || part.content)) {
                            partsOut.push(String(part.text || part.content));
                          }
                        }
                      }
                    } else if (typeof msg.content.text === 'string' && msg.content.text) {
                      partsOut.push(msg.content.text);
                    }
                    var atts = Array.isArray(meta.attachments) ? meta.attachments.filter(function(a) {
                      return a && a.name && !(a.mime_type && a.mime_type.indexOf('image/') === 0);
                    }).map(function(a) { return a.name; }) : [];
                    if (!partsOut.join('').trim() && !atts.length) continue;
                    pNodes.push({
                      role: normRole,
                      recipient: msg.recipient || null,
                      channel: msg.channel || null,
                      cType: cType,
                      automationId: meta.automation_id || null,
                      parts: partsOut,
                      meta: meta,
                      atts: atts
                    });
                  }

                  var merged = [];
                  for (var mi = 0; mi < pNodes.length; mi++) {
                    var curN = pNodes[mi];
                    var prevN = merged.length ? merged[merged.length - 1] : null;
                    if (prevN && prevN.role === 'assistant' && curN.role === 'assistant' &&
                      prevN.recipient === 'all' && curN.recipient === 'all' &&
                      prevN.cType === 'text' && curN.cType === 'text' && !curN.automationId &&
                      prevN.parts.length && curN.parts.length) {
                      var prevTail = prevN.parts[prevN.parts.length - 1] || '';
                      var sep = (prevN.channel !== curN.channel || /(?:^|\n):::[ \t]*$/.test(prevTail)) ? '\n\n' : '';
                      prevN.parts[prevN.parts.length - 1] += sep + curN.parts[0];
                      for (var pk = 1; pk < curN.parts.length; pk++) prevN.parts.push(curN.parts[pk]);
                      if (Array.isArray(curN.meta.content_references) && curN.meta.content_references.length) {
                        prevN.meta.content_references = (prevN.meta.content_references || []).concat(curN.meta.content_references);
                      }
                      if (Array.isArray(curN.atts) && curN.atts.length) prevN.atts = prevN.atts.concat(curN.atts);
                    } else {
                      merged.push(curN);
                    }
                  }

                  var messages = [];
                  for (var fi = 0; fi < merged.length; fi++) {
                    var mn = merged[fi];
                    var joined = mn.parts.filter(Boolean).join(mn.parts.length > 1 && mn.recipient === 'all' ? '' : '\n\n');
                    var cleaned = mn.role === 'assistant' ? cleanChatGptCitationsJs(joined, mn.meta) : normalizeCitationTextJs(joined);
                    if (mn.atts && mn.atts.length) {
                      var attStr = mn.atts.map(function(n) { return '- Attachment: ' + n; }).join('\n');
                      cleaned = cleaned.trim() ? (cleaned.trimEnd() + '\n\n' + attStr) : attStr;
                    }
                    var segs = splitSegments(cleaned);
                    if (segs.length > 0) messages.push({ role: mn.role, segments: segs });
                  }
                  finishSuccess(conv.title, 'chatgpt_backend_api', messages);
                }

                if (chatGptMatch) {
                  var convId = chatGptMatch[1];
                  if (isChatGptShare) {
                    try {
                      var loaderData = window.__reactRouterContext && window.__reactRouterContext.state && window.__reactRouterContext.state.loaderData;
                      var shareData = loaderData && loaderData['routes/share.${'$'}shareId.(${'$'}action)'] && loaderData['routes/share.${'$'}shareId.(${'$'}action)'].serverResponse && loaderData['routes/share.${'$'}shareId.(${'$'}action)'].serverResponse.data;
                      if (shareData && shareData.mapping) {
                        processChatGptConversation(shareData);
                        return JSON.stringify({ started: true, supported: true, immediate: true, tier: 1, provider: 'chatgpt' });
                      }
                    } catch (_) {}
                  }

                  fetchJsonWithTimeout('/api/auth/session', {}, 2500).then(function(session) {
                    var token = session && session.accessToken ? session.accessToken : '';
                    var headers = token ? { 'Authorization': 'Bearer ' + token, 'X-Authorization': 'Bearer ' + token } : {};
                    var wsCookieMatch = String(document.cookie || '').match(/(^|;)\s*_account\s*=\s*([^;]+)/);
                    var wsId = wsCookieMatch ? wsCookieMatch[2] : '';
                    var accountPromise = (token && wsId)
                      ? fetchJsonWithTimeout('/api/accounts/check/v4-2023-04-27', { headers: headers }, 2000).then(function(ac) {
                          var acc = ac && ac.accounts && ac.accounts[wsId];
                          return (acc && acc.account && acc.account.account_id) ? acc.account.account_id : '';
                        }).catch(function() { return ''; })
                      : Promise.resolve('');
                    return accountPromise.then(function(accountId) {
                      if (accountId) headers['Chatgpt-Account-Id'] = accountId;
                      var endpoint = isChatGptShare
                        ? ('/backend-api/share/' + encodeURIComponent(convId))
                        : ('/backend-api/conversation/' + encodeURIComponent(convId));
                      return fetchJsonWithTimeout(endpoint, { headers: headers }, 3500);
                    });
                  }).then(processChatGptConversation).catch(finishFail);
                  return JSON.stringify({ started: true, supported: true, immediate: false, tier: 1, provider: 'chatgpt' });
                }

                if (claudeMatch) {
                  var claudeId = claudeMatch[1];
                  fetchJsonWithTimeout('/api/organizations', {}, 2500).then(function(orgs) {
                    if (!Array.isArray(orgs) || !orgs.length) throw new Error('no orgs');
                    var selectedOrg = orgs.find(function(o) {
                      return Array.isArray(o.capabilities) && o.capabilities.indexOf('chat') !== -1;
                    }) || orgs[0];
                    var orgId = selectedOrg && selectedOrg.uuid;
                    if (!orgId) throw new Error('missing org uuid');
                    return fetchJsonWithTimeout('/api/organizations/' + encodeURIComponent(orgId) + '/chat_conversations/' + encodeURIComponent(claudeId) + '?tree=True&rendering_mode=messages&render_all_tools=true', {}, 3500);
                  }).then(function(conv) {
                    if (!conv || !Array.isArray(conv.chat_messages)) { finishFail(); return; }
                    var byUuid = {};
                    conv.chat_messages.forEach(function(m) { if (m && m.uuid) byUuid[m.uuid] = m; });
                    var ordered = [];
                    if (conv.current_leaf_message_uuid && byUuid[conv.current_leaf_message_uuid]) {
                      var seenUuid = {};
                      var curId = conv.current_leaf_message_uuid;
                      while (curId && !seenUuid[curId] && byUuid[curId]) {
                        seenUuid[curId] = true;
                        ordered.push(byUuid[curId]);
                        curId = byUuid[curId].parent_message_uuid;
                      }
                      ordered.reverse();
                    } else {
                      ordered = conv.chat_messages.slice().sort(function(a, b) {
                        return (a.index || 0) - (b.index || 0);
                      });
                    }
                    var messages = [];
                    for (var i = 0; i < ordered.length; i++) {
                      var item = ordered[i];
                      var sender = String(item.sender || '').toLowerCase();
                      var role = (sender === 'human' || sender === 'user') ? 'user' : (sender === 'assistant' ? 'assistant' : '');
                      if (!role) continue;
                      var textOut = '';
                      if (Array.isArray(item.content) && item.content.length) {
                        textOut = item.content.filter(function(b) { return b && b.type === 'text' && b.text; })
                          .map(function(b) { return String(b.text).replace(/<antml:thinking[\s\S]*?<\/antml:thinking>/gi, '').trim(); })
                          .filter(Boolean).join('\n\n');
                      } else if (typeof item.text === 'string') {
                        textOut = item.text.replace(/<antml:thinking[\s\S]*?<\/antml:thinking>/gi, '').trim();
                      }
                      if (Array.isArray(item.attachments) && item.attachments.length) {
                        var attNames = item.attachments.filter(function(a) { return a && a.file_name; })
                          .map(function(a) { return '- Attachment: ' + a.file_name; }).join('\n');
                        if (attNames) textOut = textOut ? (textOut + '\n\n' + attNames) : attNames;
                      }
                      var segs = splitSegments(textOut);
                      if (segs.length > 0) messages.push({ role: role, segments: segs });
                    }
                    finishSuccess(conv.name, 'claude_org_api', messages);
                  }).catch(finishFail);
                  return JSON.stringify({ started: true, supported: true, immediate: false, tier: 1, provider: 'claude' });
                }

                if (deepSeekMatch) {
                  var dsId = deepSeekMatch[1];
                  var dsHeaders = { 'Accept': 'application/json' };
                  try {
                    var rawTok = window.localStorage ? window.localStorage.getItem('userToken') : null;
                    if (rawTok) {
                      var tokVal = rawTok;
                      try {
                        var parsedTok = JSON.parse(rawTok);
                        if (parsedTok && parsedTok.value) tokVal = parsedTok.value;
                      } catch (_) {}
                      if (tokVal) dsHeaders['Authorization'] = 'Bearer ' + tokVal;
                    }
                  } catch (_) {}
                  fetchJsonWithTimeout('/api/v0/chat/history_messages?chat_session_id=' + encodeURIComponent(dsId) + '&cache_version=0', { headers: dsHeaders }, 3500).then(function(res) {
                    if (!res || (res.code != null && res.code !== 0) || (res.data && res.data.biz_code != null && res.data.biz_code !== 0)) {
                      finishFail();
                      return;
                    }
                    var biz = (res && res.data && res.data.biz_data) || (res && res.biz_data) || (res && res.data) || res;
                    var list = biz && biz.chat_messages;
                    if (!Array.isArray(list)) { finishFail(); return; }
                    var ordered = list;
                    var curMsgId = biz.chat_session && biz.chat_session.current_message_id;
                    if (curMsgId != null && String(curMsgId) !== '') {
                      var byId = {};
                      list.forEach(function(item) { if (item && item.message_id != null) byId[String(item.message_id)] = item; });
                      if (byId[String(curMsgId)]) {
                        var branch = [];
                        var seenDs = {};
                        var cid = String(curMsgId);
                        while (cid && !seenDs[cid] && byId[cid]) {
                          seenDs[cid] = true;
                          branch.push(byId[cid]);
                          cid = byId[cid].parent_id != null ? String(byId[cid].parent_id) : '';
                        }
                        branch.reverse();
                        ordered = branch;
                      }
                    }
                    var messages = [];
                    for (var i = 0; i < ordered.length; i++) {
                      var m = ordered[i];
                      var r = String(m.role || '').toLowerCase();
                      var role = (r === 'user' || r === 'human') ? 'user' : ((r === 'assistant' || r === 'model') ? 'assistant' : '');
                      if (!role) continue;
                      var dsFiles = [];
                      var seenDsFiles = {};
                      function addDsFile(fo) {
                        if (!fo) return;
                        var fn = fo.file_name || fo.name || fo.filename || fo.title || fo.content;
                        if (fn && typeof fn === 'string' && fn.trim() && !seenDsFiles[fn.trim()]) {
                          seenDsFiles[fn.trim()] = true;
                          dsFiles.push(fn.trim());
                        }
                      }
                      if (Array.isArray(m.files)) m.files.forEach(addDsFile);
                      var dsSearchSources = [];
                      var bodyText = '';
                      if (Array.isArray(m.fragments) && m.fragments.length) {
                        m.fragments.forEach(function(f) {
                          if (!f) return;
                          var ft = String(f.type || '').toUpperCase();
                          if (ft === 'SEARCH' && Array.isArray(f.results)) {
                            f.results.forEach(function(resItem, rIdx) {
                              if (resItem && resItem.url) {
                                dsSearchSources.push({
                                  citeIndex: resItem.cite_index != null ? resItem.cite_index : (rIdx + 1),
                                  title: resItem.title || '',
                                  url: resItem.url,
                                  attribution: resItem.site_name || ''
                                });
                              }
                            });
                          } else if (ft === 'FILE') {
                            if (Array.isArray(f.files) && f.files.length) f.files.forEach(addDsFile);
                            else addDsFile(f);
                          }
                        });
                        bodyText = m.fragments.filter(function(f) {
                          var ft = f && String(f.type || '').toUpperCase();
                          return f && ft !== 'THINK' && ft !== 'SEARCH' && ft !== 'FILE' && f.content;
                        }).map(function(f) { return f.content; }).join('\n\n');
                      }
                      if (!bodyText && typeof m.content === 'string') {
                        bodyText = m.content;
                      }
                      bodyText = String(bodyText || '').replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
                      if (role === 'assistant' && dsSearchSources.length) {
                        if (bodyText) {
                          bodyText = bodyText.replace(/\[citation:(\d+)\]/gi, function(full, numStr) {
                            var idx = parseInt(numStr, 10);
                            var src = dsSearchSources.find(function(s) { return s.citeIndex === idx; }) || dsSearchSources[idx - 1];
                            return src ? ('(' + fmtSourceLink(src) + ')') : full;
                          });
                        }
                        var seenUrls = {};
                        var uniqSources = dsSearchSources.filter(function(s) {
                          if (!s.url || seenUrls[s.url]) return false;
                          seenUrls[s.url] = true;
                          return true;
                        });
                        if (uniqSources.length) {
                          var srcBlock = '**Sources:**\n\n' + uniqSources.map(function(s) { return '- ' + fmtSourceLink(s); }).join('\n');
                          bodyText = bodyText ? (bodyText.replace(/\s+$/, '') + '\n\n' + srcBlock) : srcBlock;
                        }
                      }
                      if (dsFiles.length) {
                        var attBlock = dsFiles.map(function(fn) { return '- Attachment: ' + fn; }).join('\n');
                        bodyText = bodyText ? (bodyText.replace(/\s+$/, '') + '\n\n' + attBlock) : attBlock;
                      }
                      var segs = splitSegments(bodyText);
                      if (segs.length > 0) messages.push({ role: role, segments: segs });
                    }
                    var rawTitle = biz.chat_session && biz.chat_session.title;
                    var sessionTitle = (rawTitle && rawTitle !== 'Untitled Chat') ? rawTitle : '';
                    finishSuccess(sessionTitle, 'deepseek_history_api', messages);
                  }).catch(finishFail);
                  return JSON.stringify({ started: true, supported: true, immediate: false, tier: 1, provider: 'deepseek' });
                }

                finishFail();
                return JSON.stringify({ started: false, supported: false, immediate: true, tier: 2 });
              } catch (_) {
                window.__multiAiSessionFetchState = { done: true, ok: false, tier: 2 };
                return JSON.stringify({ started: false, supported: false, immediate: true, tier: 2 });
              }
            })();
        """.trimIndent()
    }

    fun buildSessionApiStatusScript(): String {
        return """
            (function() {
              var s = window.__multiAiSessionFetchState;
              return JSON.stringify({
                done: Boolean(!s || s.done),
                ok: Boolean(s && s.ok),
                tier: s ? (s.tier || 2) : 2,
                source: s ? (s.source || '') : '',
                payload: (s && s.ok && s.payload) ? s.payload : null
              });
            })();
        """.trimIndent()
    }

    /**
     * Tier 2: Reversed-scroller-aware (`createScrollPosition`) lazy-load hydration with
     * `overflowAnchor = 'none'`, spinner bounce, virtualized turn snapshot capture
     * (`[data-turn-key]`, `[data-turn-id-container]`), MutationObserver + spinner settling,
     * and <500ms short-chat fast exit.
     */
    fun buildScrollUpHydrationScript(maxDurationMs: Long = 18_000L): String {
        val safeMaxMs = maxDurationMs.coerceIn(1_000L, 20_000L)
        return """
            (function() {
              try {
                if (!window.__multiAiIntersectionHookInstalled) {
                  $INTERSECTION_HOOK_SCRIPT
                }
                if (window.__multiAiHydrationState) {
                  if (window.__multiAiHydrationState.timer) {
                    clearTimeout(window.__multiAiHydrationState.timer);
                  }
                  if (window.__multiAiHydrationState.observer) {
                    try { window.__multiAiHydrationState.observer.disconnect(); } catch (_) {}
                  }
                }
                window.__multiAiHydratedTurnSnapshots = null;

                var TURN_SELECTOR = 'user-query, model-response, article[data-testid^="conversation-turn-"], [data-turn-key], [data-message-author-role], [data-turn], [data-testid="user-message"], .font-claude-message, .font-claude-response, .ds-markdown';
                var VIRTUAL_TURN_SELECTOR = '[data-turn-key], [data-turn-id-container], article[data-testid^="conversation-turn-"]';
                var SPINNER_SELECTOR = '[role="progressbar"], mat-spinner, .loading, [aria-busy="true"], [data-chatgpt-conversation-selection-target] > div > [role="status"]';

                function countRenderedTurns() {
                  try { return document.querySelectorAll(TURN_SELECTOR).length; }
                  catch (_) { return 0; }
                }

                function promoteLazyResources() {
                  try {
                    if (typeof window.__multiAiTriggerAllIntersections === 'function') {
                      window.__multiAiTriggerAllIntersections();
                    }
                    var lazyEls = document.querySelectorAll('[loading="lazy"], [data-src], [data-srcset]');
                    for (var i = 0; i < lazyEls.length; i++) {
                      var el = lazyEls[i];
                      if (el.getAttribute('loading') === 'lazy') {
                        el.setAttribute('loading', 'eager');
                      }
                      var dataSrc = el.getAttribute('data-src');
                      if (dataSrc && !el.getAttribute('src')) {
                        el.setAttribute('src', dataSrc);
                      }
                      var dataSrcset = el.getAttribute('data-srcset');
                      if (dataSrcset && !el.getAttribute('srcset')) {
                        el.setAttribute('srcset', dataSrcset);
                      }
                    }
                    try { window.dispatchEvent(new Event('scroll')); } catch (_) {}
                    try { window.dispatchEvent(new Event('resize')); } catch (_) {}
                    try { window.dispatchEvent(new CustomEvent('single-file-lazy-loaded')); } catch (_) {}
                  } catch (_) {}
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
                  var redesignedRoot = document.querySelector('[data-app-action-timeline-scroll], [data-scroll-root]');
                  if (redesignedRoot && (redesignedRoot.scrollHeight || 0) > (redesignedRoot.clientHeight || 0) + 20) {
                    return redesignedRoot;
                  }
                  var candidates = [];
                  var turn = document.querySelector(TURN_SELECTOR);
                  var cur = turn ? turn.parentElement : null;
                  while (cur && cur !== document.body && cur !== document.documentElement) {
                    if ((cur.scrollHeight || 0) > (cur.clientHeight || 0) + 20) {
                      candidates.push(cur);
                    }
                    cur = cur.parentElement;
                  }
                  var explicit = document.querySelectorAll('[data-app-action-timeline-scroll], [data-scroll-root], main, infinite-scroller, [data-testid*="scroll"], [class*="overflow-y-auto"], [class*="overflow-auto"]');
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

                function createScrollPosition(scrollRoot) {
                  var max = function() {
                    return Math.max(0, (scrollRoot.scrollHeight || 0) - (scrollRoot.clientHeight || 0));
                  };
                  var initialTop = scrollRoot.scrollTop || 0;
                  var reversed = initialTop < 0;
                  if (!reversed && max() > 0) {
                    try {
                      scrollRoot.scrollTop = -1;
                      reversed = (scrollRoot.scrollTop || 0) < 0;
                      scrollRoot.scrollTop = initialTop;
                    } catch (_) {
                      reversed = false;
                    }
                  }
                  return {
                    reversed: reversed,
                    max: max,
                    get: function() { return reversed ? ((scrollRoot.scrollTop || 0) + max()) : (scrollRoot.scrollTop || 0); },
                    set: function(top) {
                      var target = reversed ? (top - max()) : top;
                      scrollRoot.scrollTop = target;
                      scrollRoot.dispatchEvent(new Event('scroll', { bubbles: true }));
                    }
                  };
                }

                var scroller = findScrollContainer();
                var position = scroller ? createScrollPosition(scroller) : null;
                var distanceFromTop = position ? position.get() : (window.scrollY || 0);
                var renderedTurns = countRenderedTurns();
                var spinnerVisible = hasVisibleSpinner();
                if (!scroller || !position || (scroller.scrollHeight - scroller.clientHeight) <= 40 || (window.scrollY <= 5 && distanceFromTop <= 5 && renderedTurns < 6 && !spinnerVisible)) {
                  promoteLazyResources();
                  window.__multiAiHydrationState = { done: true, fastExit: true, iteration: 0, iterations: 0, turns: renderedTurns };
                  return JSON.stringify({ started: true, immediate: true, fastExit: true });
                }

                var origOverflowAnchor = scroller.style ? scroller.style.overflowAnchor : '';
                try { if (scroller.style) scroller.style.overflowAnchor = 'none'; } catch (_) {}

                var capturedMap = {};
                var capturedOrder = [];
                var isVirtualizedThread = Boolean(document.querySelector('[data-turn-key], [data-turn-id-container]'));

                function captureVisibleVirtualizedTurns() {
                  if (!isVirtualizedThread) return;
                  try {
                    var scrollerRect = scroller.getBoundingClientRect ? scroller.getBoundingClientRect() : { top: 0 };
                    var curTopOffset = position.get();
                    var nodes = document.querySelectorAll(VIRTUAL_TURN_SELECTOR);
                    for (var i = 0; i < nodes.length; i++) {
                      var node = nodes[i];
                      if (!node || !node.isConnected) continue;
                      if (node.offsetHeight === 0 && node.getBoundingClientRect && node.getBoundingClientRect().height === 0) continue;
                      var key = (node.dataset && (node.dataset.turnKey || node.dataset.turnIdContainer))
                        || node.getAttribute('data-testid')
                        || ('idx_' + Math.round((node.getBoundingClientRect ? node.getBoundingClientRect().top : 0) - scrollerRect.top + curTopOffset));
                      if (!key || key === 'client-created-root' || capturedMap[key]) continue;
                      var innerTurn = node.querySelector && node.querySelector('[data-testid^="conversation-turn-"], [data-message-author-role], [data-turn]');
                      var cloneSource = (node.hasAttribute('data-turn-key') || node.matches('article[data-testid^="conversation-turn-"]'))
                        ? node
                        : (innerTurn || node);
                      var topPos = (node.getBoundingClientRect ? (node.getBoundingClientRect().top - scrollerRect.top) : 0) + curTopOffset;
                      capturedMap[key] = { key: key, top: topPos, node: cloneSource.cloneNode(true) };
                      capturedOrder.push(capturedMap[key]);
                    }
                  } catch (_) {}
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
                    state.observer.observe(scroller, { childList: true, subtree: true, characterData: true, attributes: true });
                  } catch (_) {}
                }

                function finishHydration() {
                  promoteLazyResources();
                  if (typeof window.__multiAiTriggerAllIntersections === 'function') {
                    window.__multiAiTriggerAllIntersections();
                  }
                  if (state.observer) {
                    try { state.observer.disconnect(); } catch (_) {}
                    state.observer = null;
                  }
                  if (capturedOrder.length > 0) {
                    capturedOrder.sort(function(a, b) { return a.top - b.top; });
                    window.__multiAiHydratedTurnSnapshots = capturedOrder.map(function(entry) { return entry.node; });
                  }
                  try {
                    if (scroller.style) scroller.style.overflowAnchor = origOverflowAnchor || '';
                    if (position.reversed) {
                      scroller.scrollTop = 0;
                    } else {
                      if (scroller.scrollTo) {
                        scroller.scrollTo({ top: scroller.scrollHeight, behavior: 'smooth' });
                      }
                      scroller.scrollTop = scroller.scrollHeight;
                    }
                  } catch (_) {}
                  state.done = true;
                }

                function sweepDownVirtualized() {
                  if (!isVirtualizedThread) {
                    finishHydration();
                    return;
                  }
                  var sweepSteps = 0;
                  position.set(0);
                  function stepDown() {
                    captureVisibleVirtualizedTurns();
                    var elapsed = Date.now() - state.startedAt;
                    var prevTop = position.get();
                    if (elapsed >= $safeMaxMs || prevTop >= position.max() - 2 || sweepSteps >= 30) {
                      finishHydration();
                      return;
                    }
                    sweepSteps += 1;
                    var step = Math.max((scroller.clientHeight || 600) * 0.85, 480);
                    position.set(Math.min(position.max(), prevTop + step));
                    state.timer = setTimeout(stepDown, 160);
                  }
                  state.timer = setTimeout(stepDown, 180);
                }

                function triggerScrollTop(bounceFirst) {
                  try {
                    promoteLazyResources();
                    if (typeof window.__multiAiTriggerAllIntersections === 'function') {
                      window.__multiAiTriggerAllIntersections();
                    }
                    if (bounceFirst) {
                      position.set(Math.min(position.max(), (scroller.clientHeight || 600) * 2));
                    }
                    var cur = position.get();
                    var stepSize = Math.max((scroller.clientHeight || 600) * 1.5, 900);
                    if (cur > stepSize) {
                      position.set(Math.max(0, cur - stepSize));
                    }
                    position.set(1);
                    position.set(0);
                    scroller.dispatchEvent(new WheelEvent('wheel', { deltaY: -800, bubbles: true, cancelable: true }));
                    if (typeof window.dispatchEvent === 'function') {
                      window.dispatchEvent(new Event('resize'));
                    }
                  } catch (_) {}
                }

                function runCycle() {
                  var elapsed = Date.now() - state.startedAt;
                  if (elapsed >= $safeMaxMs || state.iteration >= state.maxIterations) {
                    sweepDownVirtualized();
                    return;
                  }
                  var shouldBounce = state.iteration > 0 && state.consecutiveStableCycles > 0 && hasVisibleSpinner();
                  state.iteration += 1;
                  state.prevTurnCount = countRenderedTurns();
                  state.prevScrollHeight = scroller.scrollHeight || 0;
                  triggerScrollTop(shouldBounce);
                  captureVisibleVirtualizedTurns();

                  var waitStart = Date.now();
                  function checkSettle() {
                    var totalElapsed = Date.now() - state.startedAt;
                    if (totalElapsed >= $safeMaxMs) {
                      sweepDownVirtualized();
                      return;
                    }
                    var waitedMs = Date.now() - waitStart;
                    var spinnerActive = hasVisibleSpinner();
                    var recentMutation = (Date.now() - state.lastMutationAt) < 400;
                    if (waitedMs < 1800 || ((spinnerActive || recentMutation) && waitedMs < 3500)) {
                      state.timer = setTimeout(checkSettle, 250);
                      return;
                    }
                    captureVisibleVirtualizedTurns();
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
                      sweepDownVirtualized();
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
                var capturedSnapshots = Array.isArray(window.__multiAiHydratedTurnSnapshots)
                  ? window.__multiAiHydratedTurnSnapshots.slice()
                  : null;
                window.__multiAiHydratedTurnSnapshots = null;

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

                function cleanInlineUnicode(str) {
                  return String(str || '')
                    .replace(/[\u00A0\u202F\u2007\u2060]/g, ' ')
                    .replace(/[\uE200-\uE20F]/g, '');
                }

                function detectLanguage(preEl, codeEl) {
                  var targets = [codeEl, preEl].filter(Boolean);
                  for (var i = 0; i < targets.length; i++) {
                    var cls = targets[i].className || '';
                    if (typeof cls === 'string') {
                      var m = cls.match(/(?:language-|lang-)([a-zA-Z0-9_+#.-]+)/);
                      if (m && m[1]) return m[1].toLowerCase();
                    }
                    var dataLang = targets[i].getAttribute && (targets[i].getAttribute('data-language') || targets[i].getAttribute('data-lang'));
                    if (dataLang) return String(dataLang).toLowerCase();
                  }
                  try {
                    var badgeContainers = [preEl, preEl && preEl.parentElement].filter(Boolean);
                    for (var bc = 0; bc < badgeContainers.length; bc++) {
                      var badgeContainer = badgeContainers[bc];
                      if (!badgeContainer || !badgeContainer.querySelector) continue;
                      var badge = badgeContainer.querySelector('.md-code-block-infostring, .code-block-decoration > span, .code-header-actions span');
                      var badgeTxt = badge && (badge.textContent || '').trim().toLowerCase();
                      if (badgeTxt && /^[a-z0-9_+#.-]{1,24}$/.test(badgeTxt) && badgeTxt !== 'copy') {
                        return badgeTxt;
                      }
                    }
                  } catch (_) {}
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
                  if (normalized.length <= 120 && (
                    /^(writing|copy|edit|copy code|deepthink|deepthink \(r1\)|you said|أنت قلت|gemini said|قال\s*gemini|chatgpt said|claude said|deepseek said|assistant|log\s*in|sign\s*up|sign\s*in)(\s+(or|for)\s+(sign\s*up|free|continue))?\s*:?[.!]?$/i.test(normalized) ||
                    /^thought\s+for\s+\d+(?:\.\d+)?\s*(?:s|sec|secs|second|seconds)\.?$/i.test(normalized) ||
                    /^found\s+\d+\s+web\s+pages?\.?$/i.test(normalized)
                  )) {
                    return true;
                  }
                  return false;
                }

                function extractKatexTex(node) {
                  if (!node || !node.querySelector) return null;
                  var ann = node.querySelector('annotation[encoding="application/x-tex"], annotation');
                  var tex = ann && (ann.textContent || '').trim();
                  if (!tex && node.getAttribute) {
                    tex = (node.getAttribute('data-math') || '').trim();
                  }
                  return tex || null;
                }

                function formatTurndownInlineCode(raw) {
                  var content = cleanInlineUnicode(raw || '').replace(/\r?\n|\r/g, ' ');
                  if (!content.trim()) return '';
                  var extraSpace = /^`|^ .*?[^ ].* $|`$/.test(content) ? ' ' : '';
                  var delimiter = '`';
                  var matches = content.match(/`+/gm) || [];
                  while (matches.indexOf(delimiter) !== -1) {
                    delimiter += '`';
                  }
                  return delimiter + extraSpace + content + extraSpace + delimiter;
                }

                function escapeTurndownLinkDest(destination) {
                  var escaped = String(destination || '').trim().replace(/([<>()])/g, function(_, ch) { return '\\' + ch; });
                  return escaped.indexOf(' ') >= 0 ? '<' + escaped + '>' : escaped;
                }

                function escapeTurndownLinkTitle(title) {
                  return String(title || '').replace(/(\n+\s*)+/g, ' ').trim().replace(/"/g, '\\"');
                }

                function escapeTurndownImageAlt(alt) {
                  return cleanInlineUnicode(alt || '')
                    .replace(/(\n+\s*)+/g, ' ')
                    .trim()
                    .replace(/\[/g, '\\[')
                    .replace(/\]/g, '\\]');
                }

                function extractEdgeWhitespace(str) {
                  var m = String(str || '').match(/^(([ \t\r\n]*)(\s*))(?:(?=\S)[\s\S]*\S)?((\s*?)([ \t\r\n]*))$/);
                  return {
                    leading: (m && m[1]) || '',
                    trailing: (m && m[4]) || ''
                  };
                }

                function joinMarkdownStrings(left, right) {
                  if (!left) return right;
                  if (!right) return left;
                  var end = left.length;
                  while (end > 0 && left[end - 1] === '\n') end -= 1;
                  var s1 = left.slice(0, end);
                  var s2 = right.replace(/^\n+/, '');
                  var nls = Math.min(2, Math.max(left.length - s1.length, right.length - s2.length));
                  var sep = '';
                  for (var k = 0; k < nls; k++) sep += '\n';
                  return s1 + sep + s2;
                }

                function extractSegments(rootEls) {
                  var nodesList = Array.isArray(rootEls) ? rootEls : [rootEls];
                  var segments = [];
                  var textBuffer = [];

                  function getCurrentTail() {
                    return textBuffer.join('');
                  }

                  function appendBlockChunk(chunk) {
                    if (!chunk) return;
                    if (textBuffer.length === 0) {
                      textBuffer.push(chunk.replace(/^\n+/, ''));
                      return;
                    }
                    var combined = joinMarkdownStrings(textBuffer.join(''), chunk);
                    textBuffer = combined ? [combined] : [];
                  }

                  function trimTrailingSpacesOnLine() {
                    while (textBuffer.length > 0) {
                      var last = textBuffer[textBuffer.length - 1];
                      var trimmed = last.replace(/[ \t]+$/, '');
                      if (trimmed !== last) {
                        textBuffer[textBuffer.length - 1] = trimmed;
                      }
                      if (textBuffer[textBuffer.length - 1].length > 0) break;
                      textBuffer.pop();
                    }
                  }

                  function appendTextChunk(raw, preserveNewlines, insideInlineWrapper) {
                    var cleaned = cleanInlineUnicode(raw);
                    if (!cleaned) return;
                    if (preserveNewlines) {
                      textBuffer.push(cleaned);
                      return;
                    }
                    var collapsed = cleaned.replace(/[ \r\n\t]+/g, ' ');
                    if (insideInlineWrapper) {
                      textBuffer.push(collapsed);
                      return;
                    }
                    var current = getCurrentTail();
                    var atBlockBoundary = current.length === 0 || current[current.length - 1] === '\n';
                    var prevEndedWithSpace = current.length > 0 && (current[current.length - 1] === ' ' || current[current.length - 1] === '\t');
                    if ((atBlockBoundary || prevEndedWithSpace) && collapsed.charAt(0) === ' ') {
                      collapsed = collapsed.slice(1);
                    }
                    if (collapsed) {
                      textBuffer.push(collapsed);
                    }
                  }

                  function wrapInlineDelimiter(startIdx, openDelim, closeDelim, outsideBoundaryIsStart) {
                    var rawInner = textBuffer.slice(startIdx).join('');
                    var core = rawInner.trim();
                    if (!core) {
                      textBuffer.splice(startIdx, textBuffer.length - startIdx);
                      return;
                    }
                    var edges = extractEdgeWhitespace(rawInner);
                    var outerBefore = textBuffer.slice(0, startIdx).join('');
                    var lastOuter = outerBefore.length > 0 ? outerBefore[outerBefore.length - 1] : '';
                    var leftFlanked = outsideBoundaryIsStart || outerBefore.length === 0 || lastOuter === '\n' || lastOuter === ' ' || lastOuter === '\t';
                    var leading = leftFlanked ? '' : edges.leading.replace(/[ \t\r\n]+/g, ' ');
                    var trailing = edges.trailing.replace(/[ \t\r\n]+/g, ' ');
                    textBuffer.splice(startIdx, textBuffer.length - startIdx, leading + openDelim + core + closeDelim + trailing);
                  }

                  function flushText() {
                    var joined = cleanInlineUnicode(textBuffer.join(''))
                      .replace(/[ \t]+\n/g, '\n')
                      .replace(/\n{3,}/g, '\n\n')
                      .trim();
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
                    '.cdk-visually-hidden',
                    '.visually-hidden',
                    "[class*='visually-hidden']",
                    '.query-label',
                    '[hidden]',
                    '[inert]',
                    "[aria-hidden='true']",
                    "[data-testid='copy-turn-action-button']",
                    "[data-testid='copy-code-button']",
                    '.code-header-actions',
                    "[role='contentinfo']",
                    "[role='alert']",
                    "[role='separator']"
                  ];
                  var allStripSelectors = baseNoiseSelectors.concat(cfg.stripSelectors || []);

                  function stripBoilerplateLeafBlocks(rootClone) {
                    var blocks = querySafe(rootClone, 'div, p, span, section, h1, h2, h3, h4, h5, h6');
                    for (var b = 0; b < blocks.length; b++) {
                      var candidate = blocks[b];
                      if (!candidate || !candidate.parentNode) continue;
                      if (candidate.querySelector && candidate.querySelector('pre, article, table, .katex, [data-math], img')) continue;
                      var childContainerCount = querySafe(candidate, 'p, div, ul, ol').length;
                      if (childContainerCount >= 2) continue;
                      var txt = (candidate.textContent || '').replace(/\s+/g, ' ').trim();
                      if (!txt || isBoilerplateString(txt)) {
                        if (candidate.remove) candidate.remove();
                      }
                    }
                  }

                  function isPreWrapElement(el) {
                    var cls = (el && typeof el.className === 'string') ? el.className : '';
                    return /\bwhitespace-pre-wrap\b/.test(cls);
                  }

                  function extractCellInlineMarkdown(cellEl) {
                    var saved = textBuffer;
                    textBuffer = [];
                    for (var cc = 0; cc < cellEl.childNodes.length; cc++) {
                      walk(cellEl.childNodes[cc], null, false, false);
                    }
                    var md = cleanInlineUnicode(textBuffer.join(''))
                      .replace(/[ \r\n\t]+/g, ' ')
                      .replace(/\|/g, '\\|')
                      .trim();
                    textBuffer = saved;
                    return md;
                  }

                  function walkTable(tableEl) {
                    var rows = querySafe(tableEl, 'tr').filter(function(row) {
                      if (typeof row.closest !== 'function') return true;
                      var closestTable = row.closest('table');
                      return !closestTable || closestTable === tableEl;
                    });
                    if (!rows.length) return '';
                    var lines = [];
                    for (var r = 0; r < rows.length; r++) {
                      var rowEl = rows[r];
                      var cells = querySafe(rowEl, 'th, td').filter(function(cell) {
                        if (typeof cell.closest !== 'function') return true;
                        var closestTr = cell.closest('tr');
                        return !closestTr || closestTr === rowEl;
                      });
                      if (!cells.length) continue;
                      var cellTexts = [];
                      for (var c = 0; c < cells.length; c++) {
                        cellTexts.push(extractCellInlineMarkdown(cells[c]));
                      }
                      lines.push('| ' + cellTexts.join(' | ') + ' |');
                      if (lines.length === 1) {
                        var seps = [];
                        for (var s = 0; s < cellTexts.length; s++) seps.push('---');
                        lines.push('| ' + seps.join(' | ') + ' |');
                      }
                    }
                    return lines.length ? ('\n\n' + lines.join('\n') + '\n\n') : '';
                  }

                  function walk(node, listContext, preserveNewlines, insideInlineWrapper) {
                    if (!node) return;
                    if (node.nodeType === 3) {
                      appendTextChunk(node.nodeValue || '', !!preserveNewlines, !!insideInlineWrapper);
                      return;
                    }
                    if (node.nodeType !== 1) return;

                    var tag = (node.tagName || '').toLowerCase();
                    var nextPreserveNewlines = !!preserveNewlines || isPreWrapElement(node);

                    if (tag === 'pre') {
                      flushText();
                      var codeEl = node.querySelector('code');
                      var lang = detectLanguage(node, codeEl);
                      var codeText = (codeEl ? codeEl.textContent : node.textContent) || '';
                      codeText = codeText.replace(/\r\n?/g, '\n').replace(/^\n+|\n+$/g, '');
                      if (codeText.length > 0) {
                        segments.push({ type: 'code', language: lang, content: codeText });
                      }
                      return;
                    }

                    if (matchesAny(node, '.katex-display, .katex, [data-math], math-block, math-inline')) {
                      var tex = extractKatexTex(node);
                      if (tex) {
                        var isDisplayMath = matchesAny(node, '.katex-display, math-block') ||
                          (node.parentElement && matchesAny(node.parentElement, '.katex-display'));
                        if (isDisplayMath) {
                          appendBlockChunk('\n\n$$\n' + tex + '\n$$\n\n');
                        } else {
                          textBuffer.push('$' + tex + '$');
                        }
                        return;
                      }
                    }

                    if (tag === 'code') {
                      var formattedCode = formatTurndownInlineCode(node.textContent || '');
                      if (formattedCode) {
                        textBuffer.push(formattedCode);
                      }
                      return;
                    }

                    if (tag === 'br') {
                      trimTrailingSpacesOnLine();
                      textBuffer.push('\n');
                      return;
                    }

                    if (tag === 'hr') {
                      trimTrailingSpacesOnLine();
                      appendBlockChunk('\n\n---\n\n');
                      return;
                    }

                    if (tag === 'img') {
                      var srcRaw = (node.getAttribute && (node.getAttribute('src') || node.getAttribute('data-src'))) || '';
                      var trimmedSrc = String(srcRaw).trim();
                      if (!trimmedSrc) return;
                      var imgAlt = escapeTurndownImageAlt((node.getAttribute && node.getAttribute('alt')) || '');
                      if (/^data:image\//i.test(trimmedSrc) && trimmedSrc.length > 2048) {
                        textBuffer.push(imgAlt ? ('[Image: ' + imgAlt + ']') : '[image]');
                        return;
                      }
                      var imgDest = escapeTurndownLinkDest(trimmedSrc);
                      var imgTitle = escapeTurndownLinkTitle((node.getAttribute && node.getAttribute('title')) || '');
                      var imgTitlePart = imgTitle ? (' "' + imgTitle + '"') : '';
                      textBuffer.push('![' + imgAlt + '](' + imgDest + imgTitlePart + ')');
                      return;
                    }

                    if (tag === 'table') {
                      trimTrailingSpacesOnLine();
                      var mdTable = walkTable(node);
                      if (mdTable) appendBlockChunk(mdTable);
                      return;
                    }

                    if (tag === 'strong' || tag === 'b') {
                      var bStart = textBuffer.length;
                      var bOuter = getCurrentTail();
                      var bAtBoundary = bOuter.length === 0 || bOuter[bOuter.length - 1] === '\n';
                      for (var bi = 0; bi < node.childNodes.length; bi++) walk(node.childNodes[bi], listContext, nextPreserveNewlines, true);
                      wrapInlineDelimiter(bStart, '**', '**', bAtBoundary);
                      return;
                    }

                    if (tag === 'em' || tag === 'i') {
                      var eStart = textBuffer.length;
                      var eOuter = getCurrentTail();
                      var eAtBoundary = eOuter.length === 0 || eOuter[eOuter.length - 1] === '\n';
                      for (var ei = 0; ei < node.childNodes.length; ei++) walk(node.childNodes[ei], listContext, nextPreserveNewlines, true);
                      wrapInlineDelimiter(eStart, '*', '*', eAtBoundary);
                      return;
                    }

                    if (tag === 'del' || tag === 's') {
                      var dStart = textBuffer.length;
                      var dOuter = getCurrentTail();
                      var dAtBoundary = dOuter.length === 0 || dOuter[dOuter.length - 1] === '\n';
                      for (var di = 0; di < node.childNodes.length; di++) walk(node.childNodes[di], listContext, nextPreserveNewlines, true);
                      wrapInlineDelimiter(dStart, '~~', '~~', dAtBoundary);
                      return;
                    }

                    if (tag === 'a') {
                      var aStart = textBuffer.length;
                      var aOuter = getCurrentTail();
                      var aAtBoundary = aOuter.length === 0 || aOuter[aOuter.length - 1] === '\n';
                      for (var ai = 0; ai < node.childNodes.length; ai++) walk(node.childNodes[ai], listContext, nextPreserveNewlines, true);
                      var rawA = textBuffer.slice(aStart).join('');
                      var aCore = rawA.replace(/\s+/g, ' ').trim();
                      var hrefVal = (node.getAttribute && node.getAttribute('href')) || '';
                      var aTitleRaw = (node.getAttribute && node.getAttribute('title')) || '';
                      if (aCore && hrefVal && hrefVal !== '#' && !/^javascript:/i.test(hrefVal)) {
                        var aEdges = extractEdgeWhitespace(rawA);
                        var lastAOuter = aOuter.length > 0 ? aOuter[aOuter.length - 1] : '';
                        var aLeftFlanked = aAtBoundary || lastAOuter === ' ' || lastAOuter === '\t';
                        var aLeading = aLeftFlanked ? '' : aEdges.leading.replace(/[ \t\r\n]+/g, ' ');
                        var aTrailing = aEdges.trailing.replace(/[ \t\r\n]+/g, ' ');
                        var aDest = escapeTurndownLinkDest(hrefVal);
                        var aTitle = escapeTurndownLinkTitle(aTitleRaw);
                        var aTitlePart = aTitle ? (' "' + aTitle + '"') : '';
                        textBuffer.splice(aStart, textBuffer.length - aStart, aLeading + '[' + aCore + '](' + aDest + aTitlePart + ')' + aTrailing);
                      }
                      return;
                    }

                    if (tag === 'blockquote') {
                      var qSaved = textBuffer;
                      textBuffer = [];
                      for (var qi = 0; qi < node.childNodes.length; qi++) walk(node.childNodes[qi], listContext, nextPreserveNewlines, false);
                      var qBody = textBuffer.join('').replace(/[ \t]+\n/g, '\n').replace(/^\n+|\n+$/g, '').replace(/\n{3,}/g, '\n\n').trim();
                      textBuffer = qSaved;
                      if (qBody) {
                        var quoted = qBody.split('\n').map(function(line) { return line ? ('> ' + line) : '>'; }).join('\n');
                        trimTrailingSpacesOnLine();
                        appendBlockChunk('\n\n' + quoted + '\n\n');
                      }
                      return;
                    }

                    var headingMatch = tag.match(/^h([1-6])$/);
                    if (headingMatch) {
                      var hSaved = textBuffer;
                      textBuffer = [];
                      for (var hc = 0; hc < node.childNodes.length; hc++) {
                        walk(node.childNodes[hc], listContext, nextPreserveNewlines, false);
                      }
                      var headingBody = textBuffer.join('')
                        .replace(/[ \r\n\t]+/g, ' ')
                        .replace(/^(?:you said|أنت قلت|gemini said|قال\s*gemini|chatgpt said|claude said|deepseek said)\s*:?\s*/i, '')
                        .trim();
                      textBuffer = hSaved;
                      if (!headingBody || isBoilerplateString(headingBody)) {
                        return;
                      }
                      var hashes = '';
                      var level = parseInt(headingMatch[1], 10);
                      for (var h = 0; h < level; h++) hashes += '#';
                      trimTrailingSpacesOnLine();
                      appendBlockChunk('\n\n' + hashes + ' ' + headingBody + '\n\n');
                      return;
                    }

                    if (tag === 'ul' || tag === 'ol') {
                      var lSaved = textBuffer;
                      textBuffer = [];
                      var startAttr = (tag === 'ol' && node.getAttribute) ? node.getAttribute('start') : null;
                      var parsedStart = startAttr ? parseInt(startAttr, 10) : NaN;
                      var childIndex = !isNaN(parsedStart) ? (parsedStart - 1) : 0;
                      var nextDepth = listContext ? (listContext.depth + 1) : 0;
                      var listLines = [];
                      for (var lc = 0; lc < node.childNodes.length; lc++) {
                        var childNode = node.childNodes[lc];
                        if (childNode.nodeType === 1 && (childNode.tagName || '').toLowerCase() === 'li') {
                          childIndex += 1;
                          textBuffer = [];
                          walk(childNode, { ordered: tag === 'ol', index: childIndex, depth: nextDepth }, nextPreserveNewlines, false);
                          var itemStr = textBuffer.join('').replace(/^\n+|\n+$/g, '');
                          if (itemStr) listLines.push(itemStr);
                        } else {
                          walk(childNode, listContext, nextPreserveNewlines, false);
                        }
                      }
                      textBuffer = lSaved;
                      if (listLines.length > 0) {
                        var joinedList = listLines.join('\n');
                        trimTrailingSpacesOnLine();
                        if (listContext) {
                          appendBlockChunk('\n' + joinedList + '\n');
                        } else {
                          appendBlockChunk('\n\n' + joinedList + '\n\n');
                        }
                      }
                      return;
                    }

                    if (tag === 'li') {
                      var liSaved = textBuffer;
                      textBuffer = [];
                      for (var ic = 0; ic < node.childNodes.length; ic++) {
                        walk(node.childNodes[ic], listContext, nextPreserveNewlines, false);
                      }
                      var liBody = textBuffer.join('').replace(/[ \t]+\n/g, '\n').replace(/^\n+|\n+$/g, '').replace(/\n{3,}/g, '\n\n').trim();
                      textBuffer = liSaved;
                      if (!liBody || /^[#\s]+$/.test(liBody)) {
                        return;
                      }
                      var prefix = (listContext && listContext.ordered)
                        ? (listContext.index + '. ')
                        : '- ';
                      var contIndent = '';
                      for (var sp = 0; sp < prefix.length; sp++) contIndent += ' ';
                      var indentedBody = liBody.replace(/\n([^\n])/g, function(_, ch) { return '\n' + contIndent + ch; });
                      textBuffer.push(prefix + indentedBody);
                      return;
                    }

                    var isBlock = /^(p|div|section|article|tr|figcaption|figure|blockquote)$/.test(tag);
                    if (isBlock) {
                      trimTrailingSpacesOnLine();
                      var preTail = getCurrentTail();
                      if (textBuffer.length > 0 && preTail.length > 0 && preTail[preTail.length - 1] !== '\n') {
                        appendBlockChunk(tag === 'p' ? '\n\n' : '\n');
                      }
                    }

                    for (var c = 0; c < node.childNodes.length; c++) {
                      walk(node.childNodes[c], listContext, nextPreserveNewlines, insideInlineWrapper);
                    }

                    if (isBlock) {
                      trimTrailingSpacesOnLine();
                      var postTail = getCurrentTail();
                      if (postTail && postTail.slice(-2) !== '\n\n') {
                        appendBlockChunk(tag === 'p' ? '\n\n' : '\n');
                      }
                    }
                  }

                  for (var r = 0; r < nodesList.length; r++) {
                    if (!nodesList[r]) continue;
                    var clone = nodesList[r].cloneNode(true);
                    // Preserve code language badge before stripSelectors remove code header banners
                    var preNodes = querySafe(clone, 'pre');
                    for (var p = 0; p < preNodes.length; p++) {
                      var preEl = preNodes[p];
                      var codeEl = preEl.querySelector && preEl.querySelector('code');
                      var detectedLang = detectLanguage(preEl, codeEl);
                      if (detectedLang && !preEl.getAttribute('data-lang')) {
                        preEl.setAttribute('data-lang', detectedLang);
                      }
                    }
                    // Preserve KaTeX math annotation before .sr-only / [aria-hidden='true'] removal strips .katex-html
                    var mathNodes = querySafe(clone, '.katex-display, .katex');
                    for (var mn = 0; mn < mathNodes.length; mn++) {
                      var mathEl = mathNodes[mn];
                      var texVal = extractKatexTex(mathEl);
                      if (texVal && mathEl.setAttribute) {
                        mathEl.setAttribute('data-math', texVal);
                      }
                    }
                    for (var s = 0; s < allStripSelectors.length; s++) {
                      var noise = querySafe(clone, allStripSelectors[s]);
                      noise.forEach(function(n) {
                        if (n && n.closest && n.closest('.katex')) return;
                        if (n && n.remove) n.remove();
                      });
                    }
                    stripBoilerplateLeafBlocks(clone);
                    if (r > 0 && textBuffer.length > 0) {
                      appendBlockChunk('\n\n');
                    }
                    walk(clone, null, false, false);
                  }
                  flushText();
                  return segments;
                }

                function isElementVisible(el) {
                  if (!el || el.nodeType !== 1) return false;
                  if (el.hasAttribute('hidden') || el.hasAttribute('inert') || el.getAttribute('aria-hidden') === 'true') return false;
                  if (el.closest && el.closest("[hidden], [inert], [aria-hidden='true']")) return false;
                  if (typeof window.getComputedStyle === 'function') {
                    var cur = el;
                    var steps = 0;
                    while (cur && cur.nodeType === 1 && steps < 8) {
                      var style = window.getComputedStyle(cur);
                      if (style && (style.display === 'none' || style.visibility === 'hidden')) return false;
                      cur = cur.parentElement;
                      steps += 1;
                    }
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
                  if (el.querySelector && el.querySelector('pre, article, section, ul, ol, table, .markdown, .prose, .user-message-bubble-color, .bg-user-message, .whitespace-pre-wrap')) {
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
                  if (!hasExplicitRole && raw.length <= 120 && /^(?:you said|أنت قلت|gemini said|قال\s*gemini|chatgpt said|claude said|deepseek said|log\s*in|sign\s*up|sign\s*in)(\s+(or|for)\s+(sign\s*up|free|continue))?\s*:?[.!]?$/i.test(raw)) {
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
                    matchesAny(el, '.user-message-bubble-color, .bg-user-message, [class*="user-message"]') ||
                    (el.querySelector && el.querySelector('.user-message-bubble-color, .bg-user-message, [class*="user-message"]'))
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
                  '[data-turn-key]',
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
                    var userBubble = querySafe(el, '.user-message-bubble-color, .bg-user-message, [class*="user-message"]');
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

                // Prefer virtualized turn snapshots captured during hydration if React unmounted offscreen turns
                var liveMountedCount = querySafe(document, 'article[data-testid^="conversation-turn-"], [data-turn-key], [data-message-author-role]').length;
                if (capturedSnapshots && capturedSnapshots.length > liveMountedCount) {
                  capturedSnapshots.forEach(function(snapEl) {
                    if (!snapEl || isRootContainer(snapEl) || hasMultipleDescendantTurns(snapEl)) return;
                    if (isBoilerplateText(snapEl, true)) return;
                    var resolvedRole = inferTurnRole(snapEl, items.length);
                    var contentRoots = resolveContentRootsForTurn(snapEl, resolvedRole, true);
                    items.push({ els: contentRoots, sortAnchor: snapEl, role: resolvedRole });
                  });
                }

                // Priority 1A: Exact individual ChatGPT turn bubbles (never match multi-turn wrappers)
                if (items.length === 0) {
                  var chatGptArticles = filterIndividualTurnNodes(
                    querySafe(document, 'article[data-testid^="conversation-turn-"], [data-turn-key]')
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
                          return child.nodeType === 1 && /^(p|ul|ol|pre|blockquote|table|h[1-6])$/.test((child.tagName || '').toLowerCase());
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
                          } else if (items.length > 0 && /^(ul|ol|pre|blockquote|table)$/.test(bTag)) {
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
                          if (/^(ul|ol|pre|blockquote|table)$/.test(nTag) && currentGroup.length > 0) {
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

                // Sort strictly in chronological DOM order (unless already ordered by captured snapshot offset)
                if (!capturedSnapshots || capturedSnapshots.length <= liveMountedCount) {
                  items.sort(function(a, b) {
                    var elA = a.sortAnchor || a.els[0];
                    var elB = b.sortAnchor || b.els[0];
                    if (elA === elB) return 0;
                    var pos = elA.compareDocumentPosition(elB);
                    if (pos & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
                    if (pos & Node.DOCUMENT_POSITION_PRECEDING) return 1;
                    return 0;
                  });
                }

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
                  extractionTier: 'dom_hydrated',
                  messages: messages
                });
              } catch (err) {
                return JSON.stringify({
                  title: document.title || '',
                  url: window.location.href || '',
                  usedHeuristicFallback: false,
                  extractionTier: 'dom_hydrated',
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
        val extractionTier = root.optString("extractionTier", "dom_hydrated").ifBlank { "dom_hydrated" }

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
            usedHeuristicFallback = usedHeuristicFallback,
            extractionTier = extractionTier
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
                            val trimmedCode = segment.content.trimEnd()
                            val maxRun = BACKTICK_RUN_REGEX.findAll(trimmedCode).maxOfOrNull { it.value.length } ?: 0
                            val fence = "`".repeat(maxOf(3, maxRun + 1))
                            appendLine("$fence$fenceLang")
                            appendLine(trimmedCode)
                            appendLine(fence)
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
