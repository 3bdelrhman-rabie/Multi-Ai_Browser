import type { AiPresetId } from './browserEngine';

export interface QuotaTriggers {
  textPatterns: string[];
  bannerSelectors: string[];
  cooldownMs: number;
  debounceMs: number;
  longChatThresholdChars: number;
}

export interface ScraperProfile {
  providerId: AiPresetId;
  displayName: string;
  hostPatterns: string[];
  messageTurnSelector: string;
  userMessageSelector: string;
  assistantMessageSelector: string;
  codeBlockSelector: string;
  stripSelectors: string[];
  inputSelectors: string[];
  fileInputSelector: string | null;
  quotaTriggers: QuotaTriggers;
}

export const DEFAULT_INPUT_SELECTORS = [
  '#prompt-textarea',
  "div.ProseMirror[contenteditable='true']",
  "rich-textarea div[contenteditable='true']",
  "[contenteditable='plaintext-only']",
  'textarea',
  "div[contenteditable='true']",
  "[role='textbox']",
];

export interface ScraperConfig {
  version: number;
  profiles: ScraperProfile[];
}

export interface TranscriptSegment {
  type: 'text' | 'code';
  language: string;
  content: string;
}

export interface ExtractedMessage {
  role: 'user' | 'assistant';
  segments: TranscriptSegment[];
}

export interface SavedTranscriptRecord {
  id: string;
  fileName: string;
  providerId: AiPresetId;
  providerLabel: string;
  sourceUrl: string;
  pageTitle: string;
  messageCount: number;
  codeBlockCount: number;
  markdownContent: string;
  rawTranscriptPath: string;
  internalFilePath: string;
  publicDownloadUri: string;
  handoffFileName: string | null;
  handoffBriefPath: string | null;
  handoffBriefContent: string | null;
  publicHandoffUri: string | null;
  chunkCount: number;
  compressionMode:
    | 'web-tab-summarizer'
    | 'live-api'
    | null;
  chainId: string;
  hopNumber: number;
  usedHeuristicFallback?: boolean;
  extractionTier?: 'session_api' | 'dom_hydrated';
  createdAtEpochMs: number;
}

export const DEFAULT_QUOTA_TRIGGERS: QuotaTriggers = {
  textPatterns: [
    "You've reached your limit",
    'Message cap reached',
    'Too many requests',
    'quota exceeded',
    'limit reached',
  ],
  bannerSelectors: ["[role='alert']", "[data-role='quota-banner']"],
  cooldownMs: 30_000,
  debounceMs: 450,
  longChatThresholdChars: 25_000,
};

const STORAGE_KEY_TRANSCRIPTS = 'multi_ai_browser_room_transcripts_v1';
const STORAGE_KEY_SCRAPER_PROFILES = 'multi_ai_browser_scraper_profiles_v1';

export function loadScraperConfigJson(bundledFallbackJson: string): string {
  if (typeof window === 'undefined') return bundledFallbackJson;
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY_SCRAPER_PROFILES);
    if (!stored) return bundledFallbackJson;
    parseScraperConfigJson(stored);
    return stored;
  } catch {
    return bundledFallbackJson;
  }
}

export function persistScraperConfigJson(rawJson: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY_SCRAPER_PROFILES, rawJson);
  } catch {
    // Ignore storage quota errors
  }
}

export function parseScraperConfigJson(rawJson: string): ScraperConfig {
  const parsed = JSON.parse(rawJson) as ScraperConfig;
  if (!parsed || !Array.isArray(parsed.profiles) || parsed.profiles.length === 0) {
    throw new Error('scraper_profiles.json must define a non-empty profiles array');
  }
  return {
    version: parsed.version ?? 1,
    profiles: parsed.profiles.map((p) => ({
      ...p,
      inputSelectors: p.inputSelectors?.length
        ? p.inputSelectors
        : DEFAULT_INPUT_SELECTORS,
      fileInputSelector: p.fileInputSelector ?? "input[type='file']",
      quotaTriggers: {
        textPatterns: p.quotaTriggers?.textPatterns?.length
          ? p.quotaTriggers.textPatterns
          : DEFAULT_QUOTA_TRIGGERS.textPatterns,
        bannerSelectors: p.quotaTriggers?.bannerSelectors?.length
          ? p.quotaTriggers.bannerSelectors
          : DEFAULT_QUOTA_TRIGGERS.bannerSelectors,
        cooldownMs: Math.max(1_000, p.quotaTriggers?.cooldownMs ?? 30_000),
        debounceMs: Math.max(100, p.quotaTriggers?.debounceMs ?? 450),
        longChatThresholdChars: Math.max(
          1_000,
          p.quotaTriggers?.longChatThresholdChars ?? 25_000
        ),
      },
    })),
  };
}

export function resolveScraperProfile(
  config: ScraperConfig,
  providerId: AiPresetId,
  currentUrl?: string
): ScraperProfile {
  if (currentUrl) {
    const byHost = config.profiles.find((profile) =>
      profile.hostPatterns.some((host) =>
        currentUrl.toLowerCase().includes(host.toLowerCase())
      )
    );
    if (byHost) return byHost;
  }
  return (
    config.profiles.find((p) => p.providerId === providerId) ?? config.profiles[0]
  );
}

export function matchQuotaPattern(
  text: string,
  textPatterns: string[]
): string | null {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized || normalized.length > 500) return null;
  const lower = normalized.toLowerCase();
  for (const pattern of textPatterns) {
    const clean = pattern.trim();
    if (clean && lower.includes(clean.toLowerCase())) {
      return clean;
    }
  }
  return null;
}

export interface QuotaCandidateInput {
  text: string;
  isInsideChatMessage: boolean;
  matchesBannerSelector: boolean;
}

/**
 * Pure quota-candidate evaluator mirroring QuotaDetectorBridge's MutationObserver filtering:
 * ignores text inside normal chat turns and enforces the per-provider cooldown window.
 */
export function evaluateQuotaCandidates(params: {
  candidates: QuotaCandidateInput[];
  triggers: QuotaTriggers;
  nowMs: number;
  lastTriggeredAtMs: number;
}): { triggered: boolean; reason: string | null } {
  const { candidates, triggers, nowMs, lastTriggeredAtMs } = params;
  if (nowMs - lastTriggeredAtMs < triggers.cooldownMs) {
    return { triggered: false, reason: null };
  }

  for (const item of candidates) {
    if (item.isInsideChatMessage) continue;
    const matched = matchQuotaPattern(item.text, triggers.textPatterns);
    if (matched) {
      return { triggered: true, reason: matched };
    }
    if (item.matchesBannerSelector && item.text.trim().length > 0) {
      return { triggered: true, reason: item.text.trim().slice(0, 120) };
    }
  }

  return { triggered: false, reason: null };
}

export function isIgnoredChatOrEditorElement(
  el: Element,
  profile: ScraperProfile
): boolean {
  const tag = el.tagName.toLowerCase();
  if (tag === 'textarea' || tag === 'input' || tag === 'pre' || tag === 'code') {
    return true;
  }
  try {
    if (el.closest("[data-role='connection-error-overlay']")) {
      return true;
    }
    if (profile.userMessageSelector && el.closest(profile.userMessageSelector)) {
      return true;
    }
    if (
      profile.assistantMessageSelector &&
      el.closest(profile.assistantMessageSelector)
    ) {
      return true;
    }
  } catch {
    // Ignore invalid selector
  }
  return false;
}

export function detectQuotaTriggerInDom(params: {
  container: Element;
  profile: ScraperProfile;
  nowMs: number;
  lastTriggeredAtMs: number;
}): string | null {
  const { container, profile, nowMs, lastTriggeredAtMs } = params;
  if (nowMs - lastTriggeredAtMs < profile.quotaTriggers.cooldownMs) {
    return null;
  }

  const candidates: QuotaCandidateInput[] = [];

  for (const sel of profile.quotaTriggers.bannerSelectors) {
    if (!sel.trim()) continue;
    try {
      container.querySelectorAll(sel).forEach((el) => {
        const text = el.textContent ?? el.getAttribute('aria-label') ?? '';
        candidates.push({
          text,
          isInsideChatMessage: isIgnoredChatOrEditorElement(el, profile),
          matchesBannerSelector: true,
        });
      });
    } catch {
      // Ignore invalid selector
    }
  }

  const uiNodes = container.querySelectorAll('div, p, span, button, section, aside');
  uiNodes.forEach((node) => {
    const childBlocks = node.querySelectorAll('div, p, section, article').length;
    if (childBlocks > 4) return;
    candidates.push({
      text: node.textContent ?? '',
      isInsideChatMessage: isIgnoredChatOrEditorElement(node, profile),
      matchesBannerSelector: false,
    });
  });

  const result = evaluateQuotaCandidates({
    candidates,
    triggers: profile.quotaTriggers,
    nowMs,
    lastTriggeredAtMs,
  });

  return result.triggered ? result.reason : null;
}

export const LONG_CHAT_STEP_INCREMENT_CHARS = 25_000;

export function evaluateLongChatThreshold(params: {
  charCount: number;
  thresholdChars: number;
  nowMs: number;
  lastTriggeredAtMs: number;
  cooldownMs: number;
  lastAlertedCharCount?: number;
  stepChars?: number;
  suppressed?: boolean;
}): { triggered: boolean; charCount: number; nextLastAlertedCharCount: number } {
  const {
    charCount,
    thresholdChars,
    nowMs,
    lastTriggeredAtMs,
    cooldownMs,
    lastAlertedCharCount = 0,
    stepChars = LONG_CHAT_STEP_INCREMENT_CHARS,
    suppressed = false,
  } = params;
  if (suppressed) {
    return {
      triggered: false,
      charCount,
      nextLastAlertedCharCount: lastAlertedCharCount,
    };
  }
  const requiredChars =
    lastAlertedCharCount > 0
      ? Math.max(thresholdChars, lastAlertedCharCount + stepChars)
      : thresholdChars;
  if (charCount < requiredChars) {
    return {
      triggered: false,
      charCount,
      nextLastAlertedCharCount: lastAlertedCharCount,
    };
  }
  const effectiveCooldown = Math.max(cooldownMs, 60_000);
  if (lastTriggeredAtMs > 0 && nowMs - lastTriggeredAtMs < effectiveCooldown) {
    return {
      triggered: false,
      charCount,
      nextLastAlertedCharCount: lastAlertedCharCount,
    };
  }
  return {
    triggered: true,
    charCount,
    nextLastAlertedCharCount: charCount,
  };
}

export function measureChatCharacterCountInDom(
  container: Element,
  profile: ScraperProfile
): number {
  const seen: Element[] = [];
  const addUnique = (selector: string) => {
    if (!selector.trim()) return;
    try {
      container.querySelectorAll(selector).forEach((el) => {
        if (seen.includes(el)) return;
        if (seen.some((ancestor) => ancestor.contains(el))) return;
        seen.push(el);
      });
    } catch {
      // Ignore invalid user selector
    }
  };

  addUnique(profile.userMessageSelector);
  addUnique(profile.assistantMessageSelector);
  if (seen.length === 0) {
    addUnique(profile.messageTurnSelector);
  }
  if (seen.length === 0) {
    addUnique("[data-role='chat-message']");
  }

  let total = 0;
  for (const el of seen) {
    total += (el.textContent ?? '').trim().length;
  }
  return total;
}

export function buildTimestampFilename(timestampMs: number): string {
  const d = new Date(timestampMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  const datePart = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
  const timePart = `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  return `chat_transcript_${datePart}_${timePart}.md`;
}

export function buildChatMarkdownDownloadFilename(
  providerLabel: string,
  timestampMs: number = Date.now()
): string {
  const d = new Date(timestampMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  const datePart = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
  const timePart = `${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
  const safeProvider =
    providerLabel
      .replace(/[^A-Za-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '') || 'AI';
  return `Chat_${safeProvider}_${datePart}_${timePart}.md`;
}

export function formatTranscriptMarkdown(params: {
  providerLabel: string;
  sourceUrl: string;
  pageTitle: string;
  messages: ExtractedMessage[];
  timestampMs: number;
}): string {
  const { providerLabel, sourceUrl, pageTitle, messages, timestampMs } = params;
  const isoTime = new Date(timestampMs).toISOString();

  const lines: string[] = [
    `# ${pageTitle}`,
    '',
    `- **Provider**: ${providerLabel}`,
    `- **Source URL**: ${sourceUrl}`,
    `- **Extracted**: ${isoTime}`,
    `- **Messages**: ${messages.length}`,
    '',
    "> **Note:** Messages are listed in chronological order starting with the user's opening prompt (Turn 1 = User, Turn 2 = AI, etc., unless consecutive messages were sent).",
    '',
    '---',
    '',
  ];

  if (messages.length === 0) {
    lines.push('_No chat messages matched the configured CSS selectors on this page._');
  } else {
    messages.forEach((msg, index) => {
      lines.push(`### Turn ${index + 1}`);
      lines.push('');

      for (const segment of msg.segments) {
        if (segment.type === 'code') {
          const lang = segment.language.trim();
          const trimmedCode = segment.content.replace(/\s+$/g, '');
          const backtickRuns = trimmedCode.match(/`+/g) ?? [];
          const maxRun = backtickRuns.reduce((m, r) => Math.max(m, r.length), 0);
          const fence = '`'.repeat(Math.max(3, maxRun + 1));
          lines.push(`${fence}${lang}`);
          lines.push(trimmedCode);
          lines.push(fence);
          lines.push('');
        } else {
          lines.push(segment.content.trim());
          lines.push('');
        }
      }

      if (index < messages.length - 1) {
        lines.push('---');
        lines.push('');
      }
    });
  }

  return `${lines.join('\n').trimEnd()}\n`;
}

function detectLanguageFromElement(preEl: Element, codeEl: Element | null): string {
  const targets = [codeEl, preEl].filter((x): x is Element => Boolean(x));
  for (const el of targets) {
    const className = typeof el.className === 'string' ? el.className : '';
    const match = className.match(/(?:language-|lang-)([a-zA-Z0-9_+#.-]+)/);
    if (match?.[1]) return match[1].toLowerCase();
    const dataLang =
      el.getAttribute('data-language') || el.getAttribute('data-lang');
    if (dataLang) return dataLang.toLowerCase();
  }
  try {
    const containers = [preEl, preEl.parentElement].filter(
      (c): c is Element => Boolean(c && typeof c.querySelector === 'function')
    );
    for (const container of containers) {
      const badge = container.querySelector(
        '.md-code-block-infostring, .code-block-decoration > span, .code-header-actions span'
      );
      const badgeTxt = (badge?.textContent ?? '').trim().toLowerCase();
      if (
        badgeTxt &&
        /^[a-z0-9_+#.-]{1,24}$/.test(badgeTxt) &&
        badgeTxt !== 'copy'
      ) {
        return badgeTxt;
      }
    }
  } catch {
    // Ignore mock parent failures
  }
  return '';
}

function isRootContainer(el: Element): boolean {
  const tag = (el.tagName ?? '').toLowerCase();
  return tag === 'main' || tag === 'body' || tag === 'html';
}

function isBoilerplateString(text: string): boolean {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) return true;
  if (/^[#\s]+$/.test(normalized)) return true;
  const lower = normalized.toLowerCase();
  if (
    normalized.length <= 320 &&
    (lower.includes('chatgpt is ai and can make mistakes') ||
      lower.includes('chatgpt can make mistakes') ||
      lower.includes('get better writing help') ||
      lower.includes('log in for more personalized help') ||
      lower.includes("you'll get smarter responses") ||
      lower.includes('you\u2019ll get smarter responses') ||
      lower.includes('sign up for free') ||
      lower.includes('log in or sign up') ||
      lower.includes('by messaging chatgpt, you agree') ||
      lower.includes('check important info') ||
      lower.includes('claude can make mistakes') ||
      lower.includes('gemini may display inaccurate info') ||
      lower.includes('ai-generated, for reference only'))
  ) {
    return true;
  }
  if (
    normalized.length <= 80 &&
    (/^(writing|copy|edit|copy code|deepthink|deepthink \(r1\)|you said:?|gemini said:?|chatgpt said:?|assistant:?|أنت قلت:?|قال gemini:?|log\s*in|sign\s*up|sign\s*in)(\s+(or|for)\s+(sign\s*up|free|continue))?[.!]?$/i.test(
      normalized
    ) ||
      /^thought\s+for\s+\d+(?:\.\d+)?\s*(?:s|sec|secs|second|seconds)\.?$/i.test(normalized) ||
      /^found\s+\d+\s+web\s+pages?\.?$/i.test(normalized))
  ) {
    return true;
  }
  return false;
}

function cleanInlineUnicode(str: string): string {
  return str
    .replace(/[\u00A0\u202F\u2007\u2060]/g, ' ')
    .replace(/[\uE200-\uE20F]/g, '');
}

function extractKatexTex(el: Element): string | null {
  if (typeof el.querySelector === 'function') {
    const ann = el.querySelector('annotation[encoding="application/x-tex"], annotation');
    const tex = (ann?.textContent ?? '').trim();
    if (tex) return tex;
  }
  const attr = typeof el.getAttribute === 'function' ? (el.getAttribute('data-math') ?? '').trim() : '';
  return attr || null;
}

function formatTurndownInlineCode(raw: string): string {
  const content = cleanInlineUnicode(raw).replace(/\r?\n|\r/g, ' ');
  if (!content.trim()) return '';
  const extraSpace = /^`|^ .*?[^ ].* $|`$/.test(content) ? ' ' : '';
  let delimiter = '`';
  const matches: string[] = content.match(/`+/gm) ?? [];
  while (matches.indexOf(delimiter) !== -1) {
    delimiter += '`';
  }
  return `${delimiter}${extraSpace}${content}${extraSpace}${delimiter}`;
}

function escapeTurndownLinkDest(destination: string): string {
  const escaped = destination.trim().replace(/([<>()])/g, '\\$1');
  return escaped.includes(' ') ? `<${escaped}>` : escaped;
}

function escapeTurndownLinkTitle(title: string): string {
  return title.replace(/(\n+\s*)+/g, ' ').trim().replace(/"/g, '\\"');
}

function escapeTurndownImageAlt(alt: string): string {
  return cleanInlineUnicode(alt)
    .replace(/(\n+\s*)+/g, ' ')
    .trim()
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]');
}

function extractEdgeWhitespace(str: string): {
  leading: string;
  trailing: string;
} {
  const match = str.match(/^(([ \t\r\n]*)(\s*))(?:(?=\S)[\s\S]*\S)?((\s*?)([ \t\r\n]*))$/);
  return {
    leading: match?.[1] ?? '',
    trailing: match?.[4] ?? '',
  };
}

function joinMarkdownStrings(left: string, right: string): string {
  if (!left) return right;
  if (!right) return left;
  let end = left.length;
  while (end > 0 && left[end - 1] === '\n') end -= 1;
  const s1 = left.slice(0, end);
  const s2 = right.replace(/^\n+/, '');
  const nls = Math.min(2, Math.max(left.length - s1.length, right.length - s2.length));
  return `${s1}${'\n'.repeat(nls)}${s2}`;
}

function extractSegmentsFromElements(
  rootEls: Element[],
  stripSelectors: string[]
): TranscriptSegment[] {
  const segments: TranscriptSegment[] = [];
  let textBuffer: string[] = [];

  const getCurrentTail = (): string => textBuffer.join('');

  const appendBlockChunk = (chunk: string) => {
    if (!chunk) return;
    if (textBuffer.length === 0) {
      textBuffer.push(chunk.replace(/^\n+/, ''));
      return;
    }
    const combined = joinMarkdownStrings(textBuffer.join(''), chunk);
    textBuffer = combined ? [combined] : [];
  };

  const trimTrailingSpacesOnLine = () => {
    while (textBuffer.length > 0) {
      const last = textBuffer[textBuffer.length - 1];
      const trimmed = last.replace(/[ \t]+$/, '');
      if (trimmed !== last) {
        textBuffer[textBuffer.length - 1] = trimmed;
      }
      if (textBuffer[textBuffer.length - 1].length > 0) break;
      textBuffer.pop();
    }
  };

  const appendTextChunk = (raw: string, preserveNewlines: boolean, insideInlineWrapper: boolean) => {
    const cleaned = cleanInlineUnicode(raw);
    if (!cleaned) return;
    if (preserveNewlines) {
      textBuffer.push(cleaned);
      return;
    }
    let collapsed = cleaned.replace(/[ \r\n\t]+/g, ' ');
    if (insideInlineWrapper) {
      textBuffer.push(collapsed);
      return;
    }
    const current = getCurrentTail();
    const atBlockBoundary = current.length === 0 || current.endsWith('\n');
    const prevEndedWithSpace = current.endsWith(' ') || current.endsWith('\t');
    if ((atBlockBoundary || prevEndedWithSpace) && collapsed.startsWith(' ')) {
      collapsed = collapsed.slice(1);
    }
    if (collapsed) {
      textBuffer.push(collapsed);
    }
  };

  const wrapInlineDelimiter = (
    startIdx: number,
    openDelim: string,
    closeDelim: string,
    outsideBoundaryIsStart: boolean
  ) => {
    const rawInner = textBuffer.slice(startIdx).join('');
    const core = rawInner.trim();
    if (!core) {
      textBuffer.splice(startIdx, textBuffer.length - startIdx);
      return;
    }
    const edges = extractEdgeWhitespace(rawInner);
    const outerBefore = textBuffer.slice(0, startIdx).join('');
    const leftFlanked =
      outsideBoundaryIsStart ||
      outerBefore.length === 0 ||
      outerBefore.endsWith('\n') ||
      outerBefore.endsWith(' ') ||
      outerBefore.endsWith('\t');
    const leading = leftFlanked ? '' : edges.leading.replace(/[ \t\r\n]+/g, ' ');
    const trailing = edges.trailing.replace(/[ \t\r\n]+/g, ' ');
    textBuffer.splice(
      startIdx,
      textBuffer.length - startIdx,
      `${leading}${openDelim}${core}${closeDelim}${trailing}`
    );
  };

  const flushText = () => {
    const joined = cleanInlineUnicode(textBuffer.join(''))
      .replace(/[ \t]+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
    if (joined && !isBoilerplateString(joined)) {
      segments.push({ type: 'text', language: '', content: joined });
    }
    textBuffer = [];
  };

  const allStripSelectors = [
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
    "[role='separator']",
    ...stripSelectors,
  ];

  const stripBoilerplateLeafBlocks = (rootClone: Element) => {
    if (typeof rootClone.querySelectorAll !== 'function') return;
    try {
      const blocks = Array.from(
        rootClone.querySelectorAll('div, p, span, section, h1, h2, h3, h4, h5, h6')
      );
      for (const candidate of blocks) {
        if (
          typeof candidate.querySelector === 'function' &&
          candidate.querySelector('pre, article, table, .katex, [data-math], img')
        ) {
          continue;
        }
        if (
          typeof candidate.querySelectorAll === 'function' &&
          candidate.querySelectorAll('p, div, ul, ol').length >= 2
        ) {
          continue;
        }
        const txt = (candidate.textContent ?? '').replace(/\s+/g, ' ').trim();
        if (!txt || isBoilerplateString(txt)) {
          if (typeof candidate.remove === 'function') {
            candidate.remove();
          }
        }
      }
    } catch {
      // Ignore query failures in minimal mock trees
    }
  };

  const isPreWrapElement = (el: Element): boolean => {
    const cls = typeof el.className === 'string' ? el.className : '';
    return /\bwhitespace-pre-wrap\b/.test(cls);
  };

  const extractCellInlineMarkdown = (cellEl: Element): string => {
    const saved = textBuffer;
    textBuffer = [];
    cellEl.childNodes.forEach((child) => walk(child, null, false, false));
    const md = cleanInlineUnicode(textBuffer.join(''))
      .replace(/[ \r\n\t]+/g, ' ')
      .replace(/\|/g, '\\|')
      .trim();
    textBuffer = saved;
    return md;
  };

  const walkTable = (tableEl: Element): string => {
    if (typeof tableEl.querySelectorAll !== 'function') return '';
    const rows = Array.from(tableEl.querySelectorAll('tr')).filter((row) => {
      if (typeof row.closest !== 'function') return true;
      const closestTable = row.closest('table');
      return !closestTable || closestTable === tableEl;
    });
    if (!rows.length) return '';
    const lines: string[] = [];
    rows.forEach((row, rIdx) => {
      const cells = Array.from(row.querySelectorAll('th, td')).filter((cell) => {
        if (typeof cell.closest !== 'function') return true;
        const closestTr = cell.closest('tr');
        return !closestTr || closestTr === row;
      });
      if (!cells.length) return;
      const cellTexts = cells.map((cell) => extractCellInlineMarkdown(cell));
      lines.push(`| ${cellTexts.join(' | ')} |`);
      if (rIdx === 0) {
        lines.push(`| ${cellTexts.map(() => '---').join(' | ')} |`);
      }
    });
    return lines.length ? `\n\n${lines.join('\n')}\n\n` : '';
  };

  const walk = (
    node: Node,
    listContext: { ordered: boolean; index: number; depth: number } | null = null,
    preserveNewlines = false,
    insideInlineWrapper = false
  ) => {
    if (node.nodeType === 3) {
      appendTextChunk(node.nodeValue ?? '', preserveNewlines, insideInlineWrapper);
      return;
    }
    if (node.nodeType !== 1) return;

    const el = node as Element;
    const tag = el.tagName.toLowerCase();
    const nextPreserveNewlines = preserveNewlines || isPreWrapElement(el);

    if (tag === 'pre') {
      flushText();
      const codeEl = el.querySelector('code');
      const language = detectLanguageFromElement(el, codeEl);
      const rawCode = (codeEl ? codeEl.textContent : el.textContent) ?? '';
      const code = rawCode.replace(/\r\n?/g, '\n').replace(/^\n+|\n+$/g, '');
      if (code.length > 0) {
        segments.push({ type: 'code', language, content: code });
      }
      return;
    }

    if (matchesSafe(el, '.katex-display, .katex, [data-math], math-block, math-inline')) {
      const tex = extractKatexTex(el);
      if (tex) {
        const isDisplayMath =
          matchesSafe(el, '.katex-display, math-block') ||
          Boolean(el.parentElement && matchesSafe(el.parentElement, '.katex-display'));
        if (isDisplayMath) {
          appendBlockChunk(`\n\n$$\n${tex}\n$$\n\n`);
        } else {
          textBuffer.push(`$${tex}$`);
        }
        return;
      }
    }

    if (tag === 'code') {
      const formattedCode = formatTurndownInlineCode(el.textContent ?? '');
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
      const srcRaw =
        (typeof el.getAttribute === 'function'
          ? el.getAttribute('src') || el.getAttribute('data-src')
          : '') ?? '';
      const trimmedSrc = srcRaw.trim();
      if (!trimmedSrc) return;
      const alt = escapeTurndownImageAlt(
        (typeof el.getAttribute === 'function' ? el.getAttribute('alt') : '') ?? ''
      );
      if (/^data:image\//i.test(trimmedSrc) && trimmedSrc.length > 2048) {
        textBuffer.push(alt ? `[Image: ${alt}]` : '[image]');
        return;
      }
      const dest = escapeTurndownLinkDest(trimmedSrc);
      const titleRaw =
        (typeof el.getAttribute === 'function' ? el.getAttribute('title') : '') ?? '';
      const title = escapeTurndownLinkTitle(titleRaw);
      const titlePart = title ? ` "${title}"` : '';
      textBuffer.push(`![${alt}](${dest}${titlePart})`);
      return;
    }

    if (tag === 'table') {
      trimTrailingSpacesOnLine();
      const mdTable = walkTable(el);
      if (mdTable) appendBlockChunk(mdTable);
      return;
    }

    if (tag === 'strong' || tag === 'b') {
      const bStart = textBuffer.length;
      const outerBefore = getCurrentTail();
      const atBoundary = outerBefore.length === 0 || outerBefore.endsWith('\n');
      el.childNodes.forEach((child) => walk(child, listContext, nextPreserveNewlines, true));
      wrapInlineDelimiter(bStart, '**', '**', atBoundary);
      return;
    }

    if (tag === 'em' || tag === 'i') {
      const eStart = textBuffer.length;
      const outerBefore = getCurrentTail();
      const atBoundary = outerBefore.length === 0 || outerBefore.endsWith('\n');
      el.childNodes.forEach((child) => walk(child, listContext, nextPreserveNewlines, true));
      wrapInlineDelimiter(eStart, '*', '*', atBoundary);
      return;
    }

    if (tag === 'del' || tag === 's') {
      const dStart = textBuffer.length;
      const outerBefore = getCurrentTail();
      const atBoundary = outerBefore.length === 0 || outerBefore.endsWith('\n');
      el.childNodes.forEach((child) => walk(child, listContext, nextPreserveNewlines, true));
      wrapInlineDelimiter(dStart, '~~', '~~', atBoundary);
      return;
    }

    if (tag === 'a') {
      const aStart = textBuffer.length;
      const outerBefore = getCurrentTail();
      const atBoundary = outerBefore.length === 0 || outerBefore.endsWith('\n');
      el.childNodes.forEach((child) => walk(child, listContext, nextPreserveNewlines, true));
      const rawA = textBuffer.slice(aStart).join('');
      const aCore = rawA.replace(/\s+/g, ' ').trim();
      const hrefVal =
        (typeof el.getAttribute === 'function' ? el.getAttribute('href') : '') ?? '';
      const titleRaw =
        (typeof el.getAttribute === 'function' ? el.getAttribute('title') : '') ?? '';
      if (aCore && hrefVal && hrefVal !== '#' && !/^javascript:/i.test(hrefVal)) {
        const edges = extractEdgeWhitespace(rawA);
        const leftFlanked =
          atBoundary ||
          outerBefore.endsWith(' ') ||
          outerBefore.endsWith('\t');
        const leading = leftFlanked ? '' : edges.leading.replace(/[ \t\r\n]+/g, ' ');
        const trailing = edges.trailing.replace(/[ \t\r\n]+/g, ' ');
        const dest = escapeTurndownLinkDest(hrefVal);
        const cleanTitle = escapeTurndownLinkTitle(titleRaw);
        const titlePart = cleanTitle ? ` "${cleanTitle}"` : '';
        textBuffer.splice(
          aStart,
          textBuffer.length - aStart,
          `${leading}[${aCore}](${dest}${titlePart})${trailing}`
        );
      }
      return;
    }

    if (tag === 'blockquote') {
      const saved = textBuffer;
      textBuffer = [];
      el.childNodes.forEach((child) => walk(child, listContext, nextPreserveNewlines, false));
      const qBody = textBuffer
        .join('')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/^\n+|\n+$/g, '')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
      textBuffer = saved;
      if (qBody) {
        const quoted = qBody
          .split('\n')
          .map((line) => (line ? `> ${line}` : '>'))
          .join('\n');
        trimTrailingSpacesOnLine();
        appendBlockChunk(`\n\n${quoted}\n\n`);
      }
      return;
    }

    const headingMatch = tag.match(/^h([1-6])$/);
    if (headingMatch) {
      const saved = textBuffer;
      textBuffer = [];
      el.childNodes.forEach((child) => walk(child, listContext, nextPreserveNewlines, false));
      const headingBody = textBuffer
        .join('')
        .replace(/[ \r\n\t]+/g, ' ')
        .trim();
      textBuffer = saved;
      if (!headingBody || isBoilerplateString(headingBody)) {
        return;
      }
      const level = Number(headingMatch[1]);
      trimTrailingSpacesOnLine();
      appendBlockChunk(`\n\n${'#'.repeat(level)} ${headingBody}\n\n`);
      return;
    }

    if (tag === 'ul' || tag === 'ol') {
      const saved = textBuffer;
      textBuffer = [];
      const startAttr =
        tag === 'ol' && typeof el.getAttribute === 'function'
          ? el.getAttribute('start')
          : null;
      const parsedStart = startAttr ? Number.parseInt(startAttr, 10) : Number.NaN;
      let itemIndex = Number.isFinite(parsedStart) ? parsedStart - 1 : 0;
      const nextDepth = listContext ? listContext.depth + 1 : 0;
      const listLines: string[] = [];
      el.childNodes.forEach((child) => {
        if (
          child.nodeType === 1 &&
          (child as Element).tagName.toLowerCase() === 'li'
        ) {
          itemIndex += 1;
          textBuffer = [];
          walk(
            child,
            { ordered: tag === 'ol', index: itemIndex, depth: nextDepth },
            nextPreserveNewlines,
            false
          );
          const itemStr = textBuffer.join('').replace(/^\n+|\n+$/g, '');
          if (itemStr) listLines.push(itemStr);
        } else {
          walk(child, listContext, nextPreserveNewlines, false);
        }
      });
      textBuffer = saved;
      if (listLines.length > 0) {
        const joinedList = listLines.join('\n');
        trimTrailingSpacesOnLine();
        if (listContext) {
          appendBlockChunk(`\n${joinedList}\n`);
        } else {
          appendBlockChunk(`\n\n${joinedList}\n\n`);
        }
      }
      return;
    }

    if (tag === 'li') {
      const saved = textBuffer;
      textBuffer = [];
      el.childNodes.forEach((child) => walk(child, listContext, nextPreserveNewlines, false));
      const liBody = textBuffer
        .join('')
        .replace(/[ \t]+\n/g, '\n')
        .replace(/^\n+|\n+$/g, '')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
      textBuffer = saved;
      if (!liBody || /^[#\s]+$/.test(liBody)) {
        return;
      }
      const prefix = listContext?.ordered ? `${listContext.index}. ` : '- ';
      const contIndent = ' '.repeat(prefix.length);
      const indentedBody = liBody.replace(/\n([^\n])/g, `\n${contIndent}$1`);
      textBuffer.push(`${prefix}${indentedBody}`);
      return;
    }

    const isBlock = /^(p|div|section|article|tr|figcaption|figure|blockquote)$/.test(tag);
    if (isBlock) {
      trimTrailingSpacesOnLine();
      if (textBuffer.length > 0 && !getCurrentTail().endsWith('\n')) {
        appendBlockChunk(tag === 'p' ? '\n\n' : '\n');
      }
    }

    el.childNodes.forEach((child) =>
      walk(child, listContext, nextPreserveNewlines, insideInlineWrapper)
    );

    if (isBlock) {
      trimTrailingSpacesOnLine();
      const tail = getCurrentTail();
      if (tail && !tail.endsWith('\n\n')) {
        appendBlockChunk(tag === 'p' ? '\n\n' : '\n');
      }
    }
  };

  rootEls.forEach((rootEl, idx) => {
    const clone = rootEl.cloneNode(true) as Element;
    if (typeof clone.querySelectorAll === 'function') {
      try {
        clone.querySelectorAll('pre').forEach((preEl) => {
          const codeEl = preEl.querySelector('code');
          const detectedLang = detectLanguageFromElement(preEl, codeEl);
          if (detectedLang && !preEl.getAttribute('data-lang')) {
            preEl.setAttribute('data-lang', detectedLang);
          }
        });
        clone.querySelectorAll('.katex-display, .katex').forEach((mathEl) => {
          const tex = extractKatexTex(mathEl);
          if (tex && typeof mathEl.setAttribute === 'function') {
            mathEl.setAttribute('data-math', tex);
          }
        });
      } catch {
        // Ignore in minimal mock DOMs
      }
    }
    for (const selector of allStripSelectors) {
      try {
        clone.querySelectorAll(selector).forEach((el) => {
          if (typeof el.closest === 'function' && el.closest('.katex')) return;
          if (typeof el.remove === 'function') {
            el.remove();
          }
        });
      } catch {
        // Ignore invalid user-supplied selector
      }
    }
    stripBoilerplateLeafBlocks(clone);
    if (idx > 0 && textBuffer.length > 0) {
      appendBlockChunk('\n\n');
    }
    walk(clone, null, false, false);
  });

  flushText();
  return segments;
}

function isChromeOrHiddenElement(el: Element): boolean {
  const tag = el.tagName.toLowerCase();
  if (
    /^(nav|header|footer|aside|form|script|style|noscript|textarea|input|select)$/.test(
      tag
    )
  ) {
    return true;
  }
  const hasHiddenAttr =
    (typeof el.hasAttribute === 'function' &&
      (el.hasAttribute('hidden') || el.hasAttribute('inert'))) ||
    (typeof el.getAttribute === 'function' && el.getAttribute('aria-hidden') === 'true');
  const insideHidden =
    typeof el.closest === 'function' &&
    Boolean(el.closest("[hidden], [inert], [aria-hidden='true']"));
  const insideChrome =
    typeof el.closest === 'function' &&
    Boolean(
      el.closest(
        "nav, header, footer, aside, form, [role='contentinfo'], [role='alert'], [contenteditable='true']"
      )
    );
  return hasHiddenAttr || insideHidden || insideChrome;
}

function isBoilerplateText(el: Element, hasExplicitRole: boolean): boolean {
  if (isRootContainer(el)) return true;
  const raw = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
  if (!raw) return true;
  if (/^[#\s]+$/.test(raw)) return true;

  if (
    typeof el.querySelector === 'function' &&
    el.querySelector(
      'pre, article, section, ul, ol, table, .markdown, .prose, .user-message-bubble-color, .bg-user-message, .whitespace-pre-wrap'
    )
  ) {
    return false;
  }
  if (
    !hasExplicitRole &&
    typeof el.querySelectorAll === 'function' &&
    el.querySelectorAll('p, div').length >= 2
  ) {
    return false;
  }

  const lower = raw.toLowerCase();
  const hasKnownBoilerplate =
    raw.length <= 320 &&
    (lower.includes('chatgpt is ai and can make mistakes') ||
      lower.includes('chatgpt can make mistakes') ||
      lower.includes('get better writing help') ||
      lower.includes('log in for more personalized help') ||
      lower.includes("you'll get smarter responses") ||
      lower.includes('you\u2019ll get smarter responses') ||
      lower.includes('sign up for free') ||
      lower.includes('log in or sign up') ||
      lower.includes('by messaging chatgpt, you agree') ||
      lower.includes('check important info') ||
      lower.includes('claude can make mistakes') ||
      lower.includes('gemini may display inaccurate info') ||
      lower.includes('ai-generated, for reference only'));

  if (hasKnownBoilerplate && (!hasExplicitRole || raw.length <= 200)) {
    return true;
  }
  if (
    !hasExplicitRole &&
    raw.length <= 80 &&
    /^(writing|copy|edit|copy code|you said:?|gemini said:?|أنت قلت:?|قال gemini:?|log\s*in|sign\s*up|sign\s*in)(\s+(or|for)\s+(sign\s*up|free|continue))?[.!]?$/i.test(
      raw
    )
  ) {
    return true;
  }
  return false;
}

function matchesSafe(el: Element, selector: string): boolean {
  if (!selector.trim() || typeof el.matches !== 'function') return false;
  try {
    return el.matches(selector);
  } catch {
    return false;
  }
}

function queryElementSafe(root: Element, selector: string): Element[] {
  if (!selector.trim() || typeof root.querySelectorAll !== 'function') return [];
  try {
    return Array.from(root.querySelectorAll(selector));
  } catch {
    return [];
  }
}

function filterOutermostNodes(nodes: Element[]): Element[] {
  return nodes.filter(
    (el) => !nodes.some((other) => other !== el && other.contains(el))
  );
}

const INDIVIDUAL_TURN_SELECTOR = [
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
  '.ds-message--assistant',
].join(', ');

function hasMultipleDescendantTurns(el: Element): boolean {
  const nested = queryElementSafe(el, INDIVIDUAL_TURN_SELECTOR).filter(
    (node) => node !== el
  );
  if (nested.length < 2) return false;
  return filterOutermostNodes(nested).length >= 2;
}

function filterIndividualTurnNodes(nodes: Element[]): Element[] {
  const cleaned = nodes.filter((el) => !hasMultipleDescendantTurns(el));
  return filterOutermostNodes(cleaned);
}

function inferTurnRole(
  el: Element,
  index: number,
  profile?: ScraperProfile
): 'user' | 'assistant' {
  const explicit = (
    el.getAttribute('data-message-author-role') ??
    el.getAttribute('data-turn') ??
    el.getAttribute('data-author') ??
    el.getAttribute('data-role') ??
    ''
  )
    .trim()
    .toLowerCase();
  if (explicit === 'user' || explicit === 'human') return 'user';
  if (explicit === 'assistant' || explicit === 'model') return 'assistant';

  const innerRoleEl =
    typeof el.querySelector === 'function'
      ? (() => {
          try {
            return el.querySelector('[data-message-author-role], [data-turn], [data-author]');
          } catch {
            return null;
          }
        })()
      : null;
  if (innerRoleEl) {
    const innerExplicit = (
      innerRoleEl.getAttribute('data-message-author-role') ??
      innerRoleEl.getAttribute('data-turn') ??
      innerRoleEl.getAttribute('data-author') ??
      ''
    )
      .trim()
      .toLowerCase();
    if (innerExplicit === 'user' || innerExplicit === 'human') return 'user';
    if (innerExplicit === 'assistant' || innerExplicit === 'model') return 'assistant';
  }

  const hasUserBubble =
    matchesSafe(el, '.user-message-bubble-color, .bg-user-message, [class*="user-message"]') ||
    queryElementSafe(el, '.user-message-bubble-color, .bg-user-message, [class*="user-message"]').length > 0;
  const hasAssistantContent =
    matchesSafe(el, ".markdown, .prose, [data-testid='copy-turn-action-button']") ||
    queryElementSafe(el, ".markdown, .prose, [data-testid='copy-turn-action-button']").length > 0;

  if (hasUserBubble && !hasAssistantContent) return 'user';
  if (hasAssistantContent && !hasUserBubble) return 'assistant';

  if (profile) {
    if (matchesSafe(el, profile.userMessageSelector)) return 'user';
    if (matchesSafe(el, profile.assistantMessageSelector)) return 'assistant';
  }

  const testId = el.getAttribute('data-testid') ?? '';
  const turnMatch = testId.match(/^conversation-turn-(\d+)$/);
  if (turnMatch) {
    const turnNum = Number(turnMatch[1]);
    return turnNum % 2 === 1 ? 'user' : 'assistant';
  }

  const attrText = [
    explicit,
    testId,
    typeof el.className === 'string' ? el.className : '',
    el.getAttribute('aria-label') ?? '',
  ]
    .join(' ')
    .toLowerCase();
  if (/\buser\b|human|prompt|question|fbb737a4/.test(attrText)) return 'user';
  if (/assistant|model|claude|gpt|gemini|deepseek|ds-markdown|bot|response/.test(attrText)) {
    return 'assistant';
  }
  return index % 2 === 0 ? 'user' : 'assistant';
}

function resolveContentRootsForTurn(
  el: Element,
  role: 'user' | 'assistant',
  isChatGptTurn: boolean
): Element[] {
  if (!isChatGptTurn) return [el];
  if (role === 'user') {
    const userWrap = queryElementSafe(el, '.whitespace-pre-wrap');
    if (userWrap.length > 0) return filterOutermostNodes(userWrap);
    const userBubble = queryElementSafe(
      el,
      '.user-message-bubble-color, .bg-user-message, [class*="user-message"]'
    );
    if (userBubble.length > 0) return filterOutermostNodes(userBubble);
    return [el];
  }
  const mdRoots = queryElementSafe(el, '.markdown, .prose').filter(
    (node) => !isBoilerplateText(node, false)
  );
  if (mdRoots.length > 0) return filterOutermostNodes(mdRoots);
  return [el];
}

function runHeuristicFallbackDomScraper(
  container: Element,
  profile?: ScraperProfile
): { els: Element[]; sortAnchor: Element; role: 'user' | 'assistant' }[] {
  const mainRoot = container.querySelector('main') ?? container;

  const articles = Array.from(mainRoot.querySelectorAll('article')).filter(
    (el) =>
      !isRootContainer(el) &&
      !isChromeOrHiddenElement(el) &&
      !isBoilerplateText(el, false)
  );
  const topArticles = filterOutermostNodes(articles);
  if (topArticles.length > 0) {
    return topArticles.map((el, idx) => {
      const role = inferTurnRole(el, idx, profile);
      const isGptLike =
        /^conversation-turn-/.test(el.getAttribute('data-testid') ?? '') ||
        profile?.providerId === 'chatgpt';
      return {
        els: resolveContentRootsForTurn(el, role, isGptLike),
        sortAnchor: el,
        role,
      };
    });
  }

  const getMeaningfulChildren = (node: Element): Element[] =>
    Array.from(node.children).filter((child) => {
      if (isRootContainer(child) || isChromeOrHiddenElement(child) || isBoilerplateText(child, false)) {
        return false;
      }
      const textLen = (child.textContent ?? '').replace(/\s+/g, ' ').trim().length;
      return textLen > 0 || Boolean(child.querySelector('pre'));
    });

  const hasDirectProse = (node: Element): boolean =>
    Array.from(node.children).some((child) =>
      /^(p|ul|ol|pre|blockquote|h[1-6])$/.test(child.tagName.toLowerCase())
    );

  let cursor: Element = mainRoot;
  for (let depth = 0; depth < 8; depth += 1) {
    const children = getMeaningfulChildren(cursor);
    if (children.length !== 1) break;
    const only = children[0];
    const onlyTag = only.tagName.toLowerCase();
    if (!/^(div|section)$/.test(onlyTag) || hasDirectProse(only)) break;
    cursor = only;
  }

  const branchChildren = getMeaningfulChildren(cursor);
  const results: { els: Element[]; sortAnchor: Element; role: 'user' | 'assistant' }[] = [];

  const hasContainerTurns = branchChildren.some((child) =>
    /^(article|section|div)$/.test(child.tagName.toLowerCase())
  );

  if (hasContainerTurns) {
    for (const block of branchChildren) {
      const bTag = block.tagName.toLowerCase();
      if (/^(article|section|div)$/.test(bTag)) {
        results.push({
          els: [block],
          sortAnchor: block,
          role: inferTurnRole(block, results.length, profile),
        });
      } else if (results.length > 0 && /^(ul|ol|pre|blockquote)$/.test(bTag)) {
        results[results.length - 1].els.push(block);
      } else {
        results.push({
          els: [block],
          sortAnchor: block,
          role: inferTurnRole(block, results.length, profile),
        });
      }
    }
    return results;
  }

  if (branchChildren.length > 0) {
    let currentGroup: Element[] = [];
    for (const node of branchChildren) {
      const nTag = node.tagName.toLowerCase();
      if (/^(ul|ol|pre|blockquote)$/.test(nTag) && currentGroup.length > 0) {
        currentGroup.push(node);
      } else {
        if (currentGroup.length > 0) {
          results.push({
            els: currentGroup,
            sortAnchor: currentGroup[0],
            role: inferTurnRole(currentGroup[0], results.length, profile),
          });
        }
        currentGroup = [node];
      }
    }
    if (currentGroup.length > 0) {
      results.push({
        els: currentGroup,
        sortAnchor: currentGroup[0],
        role: inferTurnRole(currentGroup[0], results.length, profile),
      });
    }
  }

  return results;
}

/**
 * Mirrors Android WebView.evaluateJavascript() DOM extraction directly against a mounted container.
 * Handles logged-in & /uc/ guest ChatGPT turns, prioritizes explicit role attributes,
 * excludes footers/disclaimers/login/upsell banners, and triggers smart grouped fallback.
 */
export function extractTranscriptFromDomContainer(params: {
  container: Element;
  profile: ScraperProfile;
  sourceUrl: string;
  pageTitle: string;
  providerLabelOverride?: string;
  chainId?: string;
  hopNumber?: number;
  timestampMs?: number;
}): SavedTranscriptRecord {
  const {
    container,
    profile,
    sourceUrl,
    pageTitle,
    providerLabelOverride,
    chainId,
    hopNumber = 1,
    timestampMs = Date.now(),
  } = params;

  const querySafe = (selector: string): Element[] => {
    if (!selector.trim()) return [];
    try {
      return Array.from(container.querySelectorAll(selector));
    } catch {
      return [];
    }
  };

  const seen: Element[] = [];
  const items: { els: Element[]; sortAnchor: Element; role: 'user' | 'assistant' }[] = [];
  let usedHeuristicFallback = false;

  const pushUnique = (
    el: Element,
    role: 'user' | 'assistant',
    hasExplicitRole: boolean,
    contentRoots?: Element[]
  ) => {
    if (
      isRootContainer(el) ||
      hasMultipleDescendantTurns(el) ||
      isChromeOrHiddenElement(el) ||
      isBoilerplateText(el, hasExplicitRole)
    ) {
      return;
    }
    if (seen.includes(el)) return;
    if (seen.some((other) => other.contains(el) || el.contains(other))) return;
    seen.push(el);
    items.push({
      els: contentRoots && contentRoots.length > 0 ? contentRoots : [el],
      sortAnchor: el,
      role,
    });
  };

  // Priority 1A: Exact individual ChatGPT turn bubbles (never match multi-turn wrappers)
  const chatGptArticles = filterIndividualTurnNodes(
    querySafe('article[data-testid^="conversation-turn-"], [data-turn-key]')
  );
  if (chatGptArticles.length > 0) {
    chatGptArticles.forEach((el) => {
      const resolvedRole = inferTurnRole(el, items.length, profile);
      const contentRoots = resolveContentRootsForTurn(el, resolvedRole, true);
      pushUnique(el, resolvedRole, true, contentRoots);
    });
  } else {
    filterIndividualTurnNodes(querySafe('[data-message-author-role]')).forEach(
      (el) => {
        const resolvedRole = inferTurnRole(el, items.length, profile);
        const contentRoots = resolveContentRootsForTurn(el, resolvedRole, true);
        pushUnique(el, resolvedRole, true, contentRoots);
      }
    );
  }

  // Priority 1B: Provider explicit individual turn selectors
  if (items.length === 0) {
    filterIndividualTurnNodes(querySafe(profile.userMessageSelector)).forEach((el) =>
      pushUnique(el, 'user', true)
    );
    filterIndividualTurnNodes(querySafe(profile.assistantMessageSelector)).forEach((el) =>
      pushUnique(el, 'assistant', true)
    );
  }

  // Priority 2: Combined messageTurnSelector (individual turn bubbles only)
  if (items.length === 0 && profile.messageTurnSelector.trim()) {
    const turnNodes = querySafe(profile.messageTurnSelector).filter(
      (el) =>
        !isRootContainer(el) &&
        !hasMultipleDescendantTurns(el) &&
        !isChromeOrHiddenElement(el) &&
        !isBoilerplateText(el, false)
    );
    filterIndividualTurnNodes(turnNodes).forEach((el) => {
      pushUnique(el, inferTurnRole(el, items.length, profile), false);
    });
  }

  // Priority 3: Smart grouped semantic fallback
  if (items.length === 0) {
    const fallbackItems = runHeuristicFallbackDomScraper(container, profile);
    if (fallbackItems.length > 0) {
      usedHeuristicFallback = true;
      fallbackItems.forEach((item) => items.push(item));
    }
  }

  items.sort((a, b) => {
    const elA = a.sortAnchor;
    const elB = b.sortAnchor;
    if (elA === elB) return 0;
    const pos = elA.compareDocumentPosition(elB);
    if (pos & 4) return -1;
    if (pos & 2) return 1;
    return 0;
  });

  let codeBlockCount = 0;
  const messages: ExtractedMessage[] = [];

  for (const item of items) {
    const segments = extractSegmentsFromElements(item.els, profile.stripSelectors);
    if (segments.length > 0) {
      codeBlockCount += segments.filter((s) => s.type === 'code').length;
      messages.push({ role: item.role, segments });
    }
  }

  const fileName = buildTimestampFilename(timestampMs);
  const resolvedProviderLabel = providerLabelOverride?.trim() || profile.displayName;
  const markdownContent = formatTranscriptMarkdown({
    providerLabel: resolvedProviderLabel,
    sourceUrl,
    pageTitle,
    messages,
    timestampMs,
  });

  const rawPath = `/data/user/0/com.multiai.browser/files/transcripts/${fileName}`;

  return {
    id: `${profile.providerId}-${timestampMs}`,
    fileName,
    providerId: profile.providerId,
    providerLabel: resolvedProviderLabel,
    sourceUrl,
    pageTitle,
    messageCount: messages.length,
    codeBlockCount,
    markdownContent,
    rawTranscriptPath: rawPath,
    internalFilePath: rawPath,
    publicDownloadUri: `content://media/external/downloads/${fileName}`,
    handoffFileName: null,
    handoffBriefPath: null,
    handoffBriefContent: null,
    publicHandoffUri: null,
    chunkCount: 1,
    compressionMode: null,
    chainId: chainId ?? `chain_${timestampMs}`,
    hopNumber,
    usedHeuristicFallback: usedHeuristicFallback && messages.length > 0,
    extractionTier: 'dom_hydrated',
    createdAtEpochMs: timestampMs,
  };
}

export function splitMarkdownIntoSegments(rawMarkdown: string): TranscriptSegment[] {
  const text = rawMarkdown.trim();
  if (!text) return [];
  const segments: TranscriptSegment[] = [];
  const regex = /(`{3,})([a-zA-Z0-9_+.-]*)\s*\n([\s\S]*?)\n?\1/g;
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    if (match.index > cursor) {
      const before = text.slice(cursor, match.index).trim();
      if (before) segments.push({ type: 'text', language: '', content: before });
    }
    const language = (match[2] ?? '').trim().toLowerCase();
    const content = (match[3] ?? '').replace(/^\n+|\n+$/g, '');
    if (content.length > 0) {
      segments.push({ type: 'code', language, content });
    }
    cursor = regex.lastIndex;
  }
  if (cursor < text.length) {
    const tail = text.slice(cursor).trim();
    if (tail) segments.push({ type: 'text', language: '', content: tail });
  }
  return segments;
}

function buildSessionApiRecord(params: {
  providerId: AiPresetId;
  defaultLabel: string;
  providerLabelOverride?: string;
  sourceUrl: string;
  pageTitle: string;
  messages: ExtractedMessage[];
  chainId?: string;
  hopNumber?: number;
  timestampMs?: number;
}): SavedTranscriptRecord {
  const {
    providerId,
    defaultLabel,
    providerLabelOverride,
    sourceUrl,
    pageTitle,
    messages,
    chainId,
    hopNumber = 1,
    timestampMs = Date.now(),
  } = params;
  const resolvedLabel = providerLabelOverride?.trim() || defaultLabel;
  const fileName = buildTimestampFilename(timestampMs);
  const rawPath = `/data/user/0/com.multiai.browser/files/transcripts/${fileName}`;
  const codeBlockCount = messages.reduce(
    (sum, m) => sum + m.segments.filter((s) => s.type === 'code').length,
    0
  );
  const markdownContent = formatTranscriptMarkdown({
    providerLabel: resolvedLabel,
    sourceUrl,
    pageTitle,
    messages,
    timestampMs,
  });

  return {
    id: `${providerId}-${timestampMs}`,
    fileName,
    providerId,
    providerLabel: resolvedLabel,
    sourceUrl,
    pageTitle,
    messageCount: messages.length,
    codeBlockCount,
    markdownContent,
    rawTranscriptPath: rawPath,
    internalFilePath: rawPath,
    publicDownloadUri: `content://media/external/downloads/${fileName}`,
    handoffFileName: null,
    handoffBriefPath: null,
    handoffBriefContent: null,
    publicHandoffUri: null,
    chunkCount: 1,
    compressionMode: null,
    chainId: chainId ?? `chain_${timestampMs}`,
    hopNumber,
    usedHeuristicFallback: false,
    extractionTier: 'session_api',
    createdAtEpochMs: timestampMs,
  };
}

interface ChatGptContentRefSource {
  title?: string;
  url?: string;
  attribution?: string;
  supporting_websites?: ChatGptContentRefSource[];
}

interface ChatGptContentReference {
  type?: string;
  matched_text?: string;
  alt?: string;
  items?: ChatGptContentRefSource[];
  sources?: ChatGptContentRefSource[];
  fallback_items?: ChatGptContentRefSource[];
  safe_urls?: string[];
  name?: string;
  images?: Array<{
    title?: string;
    url?: string;
    content_url?: string;
    image_result?: { title?: string; url?: string; content_url?: string };
  }>;
  data?: {
    widget_type?: string;
    content?: unknown;
    subject?: string;
  };
  url?: string;
  title?: string;
  attribution?: string;
}

interface ChatGptMessageMetadata {
  is_visually_hidden_from_conversation?: boolean;
  is_thinking_preamble_message?: boolean;
  automation_id?: string;
  is_canvas_block?: boolean;
  canvas?: {
    textdoc_id?: string;
    textdoc_type?: string;
    version?: number;
    from_version?: number;
    title?: string;
    is_failure?: boolean;
  };
  model_dil_v2?: { fallbackMarkdown?: string };
  content_references?: ChatGptContentReference[];
  citations?: Array<{
    metadata?: {
      title?: string;
      extra?: { cited_message_idx?: number };
    };
  }>;
  _cite_metadata?: {
    metadata_list?: Array<{ title?: string; url?: string; text?: string }>;
  };
  attachments?: Array<{ id?: string; name?: string; mime_type?: string }>;
  aggregate_result?: {
    messages?: Array<{ message_type?: string; image_url?: string }>;
  };
}

function normalizeCitationText(input: string): string {
  return input
    .replace(/[\u00A0\u202F\u2007\u2060]/g, ' ')
    .replace(/[\u2010-\u2015\u2212]/g, '-')
    .replace(/[\uE203\uE204]/g, '');
}

function escapeMdText(input: string): string {
  return input
    .replace(/\\/g, '\\\\')
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]')
    .replace(/\n/g, ' ');
}

function escapeMdUrl(input: string): string {
  return input.replace(/</g, '%3C').replace(/>/g, '%3E').replace(/\n/g, '');
}

function formatChatGptSourceLink(src: ChatGptContentRefSource): string {
  const label =
    src.attribution?.trim() || src.title?.trim() || src.url?.trim() || 'Source';
  const url = src.url?.trim() ?? '';
  if (!url) return escapeMdText(label);
  return `[${escapeMdText(label)}](<${escapeMdUrl(url)}>)`;
}

function formatChatGptChartWidget(chart: Record<string, unknown> | undefined): string {
  if (!chart) return '';
  const xKey = typeof chart.xKey === 'string' ? chart.xKey : '';
  const series = Array.isArray(chart.series)
    ? (chart.series as Array<{ dataKey: string; label?: string; valueSuffix?: string }>)
    : [];
  const data = Array.isArray(chart.data)
    ? (chart.data as Array<Record<string, unknown>>)
    : [];
  const formattedData = Array.isArray(chart.formattedData)
    ? (chart.formattedData as Array<Record<string, unknown>>)
    : undefined;
  if (!xKey || series.length === 0 || data.length === 0) return '';

  const cell = (v: unknown) =>
    String(v ?? '')
      .replace(/\|/g, '\\|')
      .replace(/\n/g, ' ');
  const row = (cells: unknown[]) => `| ${cells.map(cell).join(' | ')} |`;
  const rows = data.map((pt, idx) =>
    row([
      pt[xKey],
      ...series.map(
        ({ dataKey, valueSuffix = '' }) =>
          formattedData?.[idx]?.[dataKey] ??
          (pt[dataKey] == null ? '' : `${String(pt[dataKey])}${valueSuffix}`)
      ),
    ])
  );
  const table = [
    row([xKey, ...series.map((s) => s.label || s.dataKey)]),
    row([xKey, ...series].map(() => '---')),
    ...rows,
  ].join('\n');
  const desc = (chart.meta as { description?: string } | undefined)?.description?.trim();
  return desc ? `${desc}\n\n${table}` : table;
}

export function cleanChatGptContentReferences(
  input: string,
  metadata?: ChatGptMessageMetadata
): string {
  let output = normalizeCitationText(input);
  const refs = metadata?.content_references ?? [];
  const nonFootnote = [...refs]
    .filter((r) => r.type !== 'sources_footnote')
    .sort((a, b) => (b.matched_text?.length ?? 0) - (a.matched_text?.length ?? 0));

  const fileReps = new Set<string>();
  for (const ref of nonFootnote) {
    if (!ref.matched_text) continue;
    if (ref.type === 'client_defined_widget' && ref.data?.widget_type === 'code_block') continue;
    if (ref.type === 'url') continue;

    const matched = normalizeCitationText(ref.matched_text);
    if (!matched) continue;

    let replacement = '';
    if (
      ref.type === 'client_defined_widget' &&
      ref.data?.widget_type === 'charts_widget_v2'
    ) {
      replacement = formatChatGptChartWidget(
        ref.data.content as Record<string, unknown> | undefined
      );
    } else if (
      ref.type === 'client_defined_widget' &&
      ref.data?.widget_type === 'writing_block'
    ) {
      const body = typeof ref.data.content === 'string' ? ref.data.content.trim() : '';
      const subj = typeof ref.data.subject === 'string' ? ref.data.subject.trim() : '';
      replacement = subj
        ? `**${escapeMdText(subj)}**${body ? `\n\n${body}` : ''}`
        : body;
    } else if (ref.type === 'image_group' || ref.type === 'image_v2') {
      const imgs = (ref.images ?? [])
        .map((entry) => {
          const im = entry.image_result ?? entry;
          const src = im.content_url?.trim();
          if (!src) return '';
          const md = `![${escapeMdText(im.title?.trim() || 'Image')}](<${escapeMdUrl(src)}>)`;
          const page = im.url?.trim();
          return page ? `[${md}](<${escapeMdUrl(page)}>)` : md;
        })
        .filter(Boolean)
        .join('\n\n');
      replacement = imgs || (ref.alt ?? '').replace(/\[([^\]]*)\]\(\)/g, '$1');
    } else {
      const sources: ChatGptContentRefSource[] = [];
      for (const item of ref.items ?? []) {
        sources.push(item);
        sources.push(...(item.supporting_websites ?? []));
      }
      sources.push(...(ref.fallback_items ?? []));
      if (sources.length === 0 && ref.type === 'file' && ref.name) {
        sources.push({ title: ref.name });
      }
      if (sources.length === 0 && (ref.url || ref.title || ref.attribution)) {
        sources.push(ref);
      }
      if (sources.length === 0 && ref.safe_urls?.length) {
        for (const u of ref.safe_urls.filter(Boolean)) {
          sources.push({ title: u, url: u });
        }
      }
      const deduped: ChatGptContentRefSource[] = [];
      const seenKeys = new Set<string>();
      for (const s of sources) {
        const key = s.url?.trim() || s.attribution?.trim() || s.title?.trim() || '';
        if (key && !seenKeys.has(key)) {
          seenKeys.add(key);
          deduped.push(s);
        }
      }
      replacement =
        deduped.length > 0
          ? `(${deduped.map(formatChatGptSourceLink).join(', ')})`
          : (ref.alt ?? '').replace(/\[([^\]]*)\]\(\)/g, '$1');
    }

    output = output.split(matched).join(replacement);
    if (ref.type === 'file' && replacement) fileReps.add(replacement);
  }

  output = output.replace(
    /^:::writing\{([^}\n]*)\}[ \t]*\n([\s\S]*?)\n:::[ \t]*$/gm,
    (_, attrs: string, content: string) => {
      const subj = /(?:^|\s)subject="([^"]*)"/.exec(attrs)?.[1]?.trim();
      const body = content.trim();
      return subj
        ? `**${escapeMdText(subj)}**${body ? `\n\n${body}` : ''}`
        : body;
    }
  );

  for (const rep of fileReps) {
    const esc = rep.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    output = output.replace(new RegExp(`${esc}(?:\\s*${esc})+`, 'g'), rep);
  }

  output = output.replace(
    /\uE200url\uE202([^\uE200\uE201\uE202]*)\uE202([^\uE200\uE201\uE202]+)\uE201/g,
    (_, label: string, url: string) => formatChatGptSourceLink({ title: label, url })
  );
  output = output.replace(
    /\uE200entity\uE202([^\uE200\uE201]*)\uE201/g,
    (marker, data: string) => {
      try {
        const parsed = JSON.parse(data) as unknown;
        if (Array.isArray(parsed) && typeof parsed[1] === 'string') {
          return escapeMdText(parsed[1]);
        }
      } catch {
        // Keep marker
      }
      return marker;
    }
  );
  output = output.replace(/\uE200image_group\uE202[^\uE200\uE201]*\uE201/g, '');
  output = output.replace(/\uE200cite(?:\uE202[^\uE200\uE201]*)+\uE201/g, '');

  const citations = metadata?.citations ?? [];
  if (citations.length > 0) {
    const usedFootnotes = new Map<number, string>();
    output = output.replace(/【(\d+)†\(([^)]*)\)】/g, (match, idxStr: string) => {
      const idx = Number(idxStr);
      const cite = citations.find((c) => c.metadata?.extra?.cited_message_idx === idx);
      if (!cite) return match;
      usedFootnotes.set(idx, cite.metadata?.title?.trim() || 'No title');
      return `[^${idx}]`;
    });
    if (usedFootnotes.size > 0) {
      const footLines = Array.from(usedFootnotes.entries())
        .map(([idx, title]) => `[^${idx}]: ${title}`)
        .join('\n');
      output = `${output.trimEnd()}\n\n${footLines}`;
    }
  }

  const footnoteSources: ChatGptContentRefSource[] = [];
  for (const ref of refs) {
    if (ref.type !== 'sources_footnote') continue;
    const list =
      ref.sources?.length
        ? ref.sources
        : ref.items?.length
          ? ref.items
          : ref.fallback_items?.length
            ? ref.fallback_items
            : (ref.safe_urls ?? []).map((u) => ({ title: u, url: u }));
    footnoteSources.push(...list);
  }
  if (footnoteSources.length > 0) {
    const dedupedFoot: ChatGptContentRefSource[] = [];
    const seenFoot = new Set<string>();
    for (const s of footnoteSources) {
      const key = s.url?.trim() || s.attribution?.trim() || s.title?.trim() || '';
      if (key && !seenFoot.has(key)) {
        seenFoot.add(key);
        dedupedFoot.push(s);
      }
    }
    if (dedupedFoot.length > 0) {
      const srcSection = [
        '**Sources:**',
        '',
        ...dedupedFoot.map((s) => `- ${formatChatGptSourceLink(s)}`),
      ].join('\n');
      output = output.trimEnd() ? `${output.trimEnd()}\n\n${srcSection}` : srcSection;
    }
  }

  return output.replace(/[\uE200-\uE20F]/g, '');
}

function parseCanvasToolPayload(raw: string): Record<string, unknown> | null {
  const escapeControlChars = (txt: string): string => {
    let res = '';
    let inStr = false;
    for (let i = 0; i < txt.length; i += 1) {
      const ch = txt[i];
      if (inStr && ch === '\\') {
        res += ch + (txt[++i] ?? '');
        continue;
      }
      if (ch === '"') inStr = !inStr;
      if (inStr && ch === '\n') res += '\\n';
      else if (inStr && ch === '\r') res += '\\r';
      else if (inStr && ch === '\t') res += '\\t';
      else res += ch;
    }
    return res;
  };
  for (const candidate of [raw, escapeControlChars(raw)]) {
    try {
      const v = JSON.parse(candidate) as unknown;
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        return v as Record<string, unknown>;
      }
    } catch {
      // Retry escaped
    }
  }
  return null;
}

function formatCanvasMarkdown(doc: { title: string; type: string; content: string }, label: string): string {
  if (!doc.type.startsWith('code/')) {
    return `**${escapeMdText(label)}**\n\n${doc.content}`;
  }
  const rawLang = doc.type.slice('code/'.length);
  const lang = rawLang === 'react' ? 'jsx' : rawLang;
  const maxRun = (doc.content.match(/`+/g) ?? []).reduce((m, r) => Math.max(m, r.length), 0);
  const fence = '`'.repeat(Math.max(3, maxRun + 1));
  return `**${escapeMdText(label)}**\n\n${fence}${lang}\n${doc.content}\n${fence}`;
}

export function parseChatGptConversationJson(params: {
  jsonText: string;
  fallbackTitle?: string;
  fallbackUrl?: string;
  providerLabelOverride?: string;
  chainId?: string;
  hopNumber?: number;
  timestampMs?: number;
}): SavedTranscriptRecord | null {
  try {
    type ChatGptMappingNode = {
      id?: string;
      parent?: string | null;
      children?: string[];
      message?: {
        author?: { role?: string; name?: string };
        recipient?: string | null;
        channel?: string | null;
        metadata?: ChatGptMessageMetadata;
        content?: {
          content_type?: string;
          text?: string;
          language?: string;
          title?: string;
          parts?: Array<
            | string
            | {
                content_type?: string;
                text?: string;
                content?: string;
                asset_pointer?: string;
              }
          >;
        };
      } | null;
    };
    const root = JSON.parse(params.jsonText) as {
      title?: string;
      current_node?: string;
      mapping?: Record<string, ChatGptMappingNode>;
    };
    if (!root.mapping) return null;
    const startNodeId =
      root.current_node ||
      Object.entries(root.mapping).find(
        ([, node]) => !node.children || node.children.length === 0
      )?.[0];
    if (!startNodeId) return null;

    const orderedEntries: Array<{ id: string; node: ChatGptMappingNode }> = [];
    const visited = new Set<string>();
    let cursor: string | null | undefined = startNodeId;
    while (cursor && !visited.has(cursor)) {
      visited.add(cursor);
      const node: ChatGptMappingNode | undefined = root.mapping[cursor];
      if (!node) break;
      orderedEntries.push({ id: cursor, node });
      cursor = node.parent;
    }
    orderedEntries.reverse();

    const preambleIds = new Set<string>();
    for (let i = 0; i < orderedEntries.length - 1; i += 1) {
      const msg = orderedEntries[i].node.message;
      const nextMsg = orderedEntries[i + 1].node.message;
      const nextType = nextMsg?.content?.content_type?.toLowerCase();
      if (
        msg &&
        msg.recipient == null &&
        msg.author?.role?.toLowerCase() === 'assistant' &&
        msg.content?.content_type?.toLowerCase() === 'text' &&
        (nextType === 'thoughts' || nextType === 'reasoning_recap')
      ) {
        preambleIds.add(orderedEntries[i].id);
      }
    }

    // Replay Canvas tool replies on the active branch
    const canvasDocs = new Map<
      string,
      { title: string; type: string; version?: number; content?: string }
    >();
    const FULL_REWRITE_PATS = new Set([
      '.*',
      '(?s).*',
      '^.*$',
      '(?s)^.*$',
      '[\\s\\S]*',
      '^[\\s\\S]*$',
    ]);

    type ProcessedNode = {
      role: 'user' | 'assistant';
      recipient: string | null;
      channel: string | null;
      contentType: string;
      automationId: string | null;
      isCanvasBlock: boolean;
      parts: string[];
      metadata?: ChatGptMessageMetadata;
      attachments: string[];
    };

    const canvasReplacements = new Map<string, ProcessedNode>();
    for (const { id, node } of orderedEntries) {
      const reply = node.message;
      const toolName = reply?.author?.role === 'tool' ? reply.author.name : undefined;
      if (
        !reply ||
        (toolName !== 'canmore.create_textdoc' &&
          toolName !== 'canmore.update_textdoc' &&
          toolName !== 'canmore.comment_textdoc')
      ) {
        continue;
      }
      const callMsg = node.parent ? root.mapping[node.parent]?.message : undefined;
      const cMeta = reply.metadata?.canvas;
      if (!callMsg || callMsg.recipient !== toolName || !cMeta || cMeta.is_failure || !cMeta.textdoc_id) {
        continue;
      }
      const callRaw =
        callMsg.content?.content_type === 'code'
          ? (callMsg.content.text ?? '')
          : Array.isArray(callMsg.content?.parts)
            ? callMsg.content.parts.map((p) => (typeof p === 'string' ? p : '')).join('')
            : '';
      const callJson = parseCanvasToolPayload(callRaw);
      let block: string | null = null;
      if (toolName === 'canmore.create_textdoc') {
        const doc = {
          title:
            cMeta.title ||
            (typeof callJson?.name === 'string' ? callJson.name : '') ||
            'Canvas',
          type:
            cMeta.textdoc_type ||
            (typeof callJson?.type === 'string' ? callJson.type : '') ||
            'document',
          version: cMeta.version,
          content: typeof callJson?.content === 'string' ? callJson.content : '',
        };
        canvasDocs.set(cMeta.textdoc_id, doc);
        block = formatCanvasMarkdown(
          { title: doc.title, type: doc.type, content: doc.content },
          `Canvas Created: ${doc.title}`
        );
      } else {
        const doc = canvasDocs.get(cMeta.textdoc_id) ?? {
          title: cMeta.title || 'Canvas',
          type: cMeta.textdoc_type || 'document',
        };
        const known =
          doc.content !== undefined &&
          (cMeta.from_version == null ||
            doc.version == null ||
            cMeta.from_version === doc.version);
        doc.version = cMeta.version;
        canvasDocs.set(cMeta.textdoc_id, doc);
        if (toolName === 'canmore.comment_textdoc') {
          if (!known) doc.content = undefined;
        } else {
          const updates = Array.isArray(callJson?.updates)
            ? (callJson.updates as Array<{ pattern?: string; replacement?: string; multiple?: boolean }>)
            : [];
          if (updates.length > 0) {
            let nextContent = known ? doc.content : undefined;
            const reps: string[] = [];
            for (const upd of updates) {
              if (typeof upd.pattern !== 'string' || typeof upd.replacement !== 'string') continue;
              reps.push(upd.replacement);
              if (nextContent === undefined) {
                if (FULL_REWRITE_PATS.has(upd.pattern)) nextContent = upd.replacement;
              } else if (FULL_REWRITE_PATS.has(upd.pattern)) {
                nextContent = upd.replacement;
              } else {
                try {
                  const re = new RegExp(upd.pattern, upd.multiple ? 'sg' : 's');
                  nextContent = re.test(nextContent)
                    ? nextContent.replace(re, upd.replacement)
                    : undefined;
                } catch {
                  nextContent = undefined;
                }
              }
            }
            doc.content = nextContent;
            block =
              nextContent !== undefined
                ? formatCanvasMarkdown(
                    { title: doc.title, type: doc.type, content: nextContent },
                    `Canvas Updated: ${doc.title}`
                  )
                : reps
                    .map((r) =>
                      formatCanvasMarkdown(
                        { title: doc.title, type: doc.type, content: r },
                        `Canvas Updated: ${doc.title}`
                      )
                    )
                    .join('\n\n');
          }
        }
      }
      if (block) {
        canvasReplacements.set(id, {
          role: 'assistant',
          recipient: 'all',
          channel: callMsg.channel ?? null,
          contentType: 'text',
          automationId: null,
          isCanvasBlock: true,
          parts: [block],
          attachments: [],
        });
      }
    }

    const processed: ProcessedNode[] = [];
    for (const { id, node } of orderedEntries) {
      const canvasNode = canvasReplacements.get(id);
      if (canvasNode) {
        processed.push(canvasNode);
        continue;
      }

      const msg = node.message;
      if (!msg || !msg.content) continue;
      if (msg.metadata?.is_visually_hidden_from_conversation) continue;
      if (msg.metadata?.is_thinking_preamble_message) continue;
      if (preambleIds.has(id)) continue;
      if (msg.recipient != null && msg.recipient !== 'all') continue;

      const roleRaw = msg.author?.role?.toLowerCase();
      if (roleRaw === 'system') continue;
      const cType = (msg.content.content_type ?? 'text').toLowerCase();
      if (
        cType === 'thoughts' ||
        cType === 'reasoning_recap' ||
        cType === 'model_editable_context' ||
        cType === 'user_editable_context' ||
        cType === 'tether_browsing_code'
      ) {
        continue;
      }

      if (roleRaw === 'tool') {
        if (msg.author?.name === 'file_search') continue;
        const hasExecImg =
          cType === 'execution_output' &&
          Boolean(msg.metadata?.aggregate_result?.messages?.some((m) => m.message_type === 'image'));
        const hasMultiImg =
          cType === 'multimodal_text' &&
          Boolean(
            msg.content.parts?.some(
              (p) => typeof p === 'object' && p !== null && p.content_type === 'image_asset_pointer'
            )
          );
        if (!hasExecImg && !hasMultiImg) continue;
      } else if (roleRaw !== 'user' && roleRaw !== 'assistant') {
        continue;
      }

      const role: 'user' | 'assistant' = roleRaw === 'user' ? 'user' : 'assistant';
      const partsOut: string[] = [];
      const fallbackMd = msg.metadata?.model_dil_v2?.fallbackMarkdown;

      if (cType === 'text' && typeof fallbackMd === 'string' && fallbackMd.trim()) {
        partsOut.push(fallbackMd.replace(/<escape>([\s\S]*?)<\/escape>/g, '$1'));
      } else if (cType === 'code') {
        const codeStr = (msg.content.text ?? '').replace(/^\n+|\n+$/g, '');
        if (codeStr) {
          const maxRun = (codeStr.match(/`+/g) ?? []).reduce((m, r) => Math.max(m, r.length), 0);
          const fence = '`'.repeat(Math.max(3, maxRun + 1));
          partsOut.push(`${fence}${msg.content.language ?? ''}\n${codeStr}\n${fence}`);
        }
      } else if (cType === 'execution_output') {
        const imgMsgs = (msg.metadata?.aggregate_result?.messages ?? []).filter(
          (m) => m.message_type === 'image'
        );
        if (imgMsgs.length > 0) {
          partsOut.push(imgMsgs.map(() => '[image]').join('\n'));
        } else if (msg.content.text?.trim()) {
          partsOut.push(`Result:\n\`\`\`\n${msg.content.text.trim()}\n\`\`\``);
        }
      } else if (cType === 'tether_quote') {
        const q = msg.content.title || msg.content.text || '';
        if (q.trim()) partsOut.push(`> ${q.trim()}`);
      } else if (cType === 'tether_browsing_display') {
        const ml = msg.metadata?._cite_metadata?.metadata_list ?? [];
        if (ml.length > 0) {
          partsOut.push(
            ml
              .map((entry) =>
                entry.url
                  ? `> [${escapeMdText(entry.title || 'Source')}](<${escapeMdUrl(entry.url)}>)`
                  : `> ${entry.title || ''}`
              )
              .join('\n')
          );
        }
      } else if (Array.isArray(msg.content.parts)) {
        for (const part of msg.content.parts) {
          if (typeof part === 'string') {
            if (part.length > 0) partsOut.push(part);
          } else if (part && typeof part === 'object') {
            if (part.content_type === 'image_asset_pointer') {
              partsOut.push('[image]');
            } else if (part.content_type === 'audio_transcription' && part.text) {
              partsOut.push(`[audio] ${part.text}`);
            } else if (
              part.content_type !== 'audio_asset_pointer' &&
              part.content_type !== 'real_time_user_audio_video_asset_pointer' &&
              (part.text || part.content)
            ) {
              partsOut.push(String(part.text ?? part.content ?? ''));
            }
          }
        }
      } else if (typeof msg.content.text === 'string' && msg.content.text) {
        partsOut.push(msg.content.text);
      }

      const attachments = (msg.metadata?.attachments ?? [])
        .filter((a) => a.name && !a.mime_type?.startsWith('image/'))
        .map((a) => a.name!);

      if (!partsOut.join('').trim() && attachments.length === 0) continue;

      processed.push({
        role,
        recipient: msg.recipient ?? null,
        channel: msg.channel ?? null,
        contentType: cType,
        automationId: msg.metadata?.automation_id ?? null,
        isCanvasBlock: false,
        parts: partsOut,
        metadata: msg.metadata,
        attachments,
      });
    }

    // Merge continuation assistant nodes
    const merged: ProcessedNode[] = [];
    let prevEndedCanvas = false;
    for (const pNode of processed) {
      const prev = merged[merged.length - 1];
      if (
        prev &&
        prev.role === 'assistant' &&
        pNode.role === 'assistant' &&
        prev.recipient === 'all' &&
        pNode.recipient === 'all' &&
        prev.contentType === 'text' &&
        pNode.contentType === 'text' &&
        !pNode.automationId &&
        prev.parts.length > 0 &&
        pNode.parts.length > 0
      ) {
        const prevTail = prev.parts[prev.parts.length - 1] ?? '';
        const sep =
          prev.channel !== pNode.channel ||
          pNode.isCanvasBlock ||
          prevEndedCanvas ||
          /(?:^|\n):::[ \t]*$/.test(prevTail)
            ? '\n\n'
            : '';
        prevEndedCanvas = pNode.isCanvasBlock;
        prev.parts[prev.parts.length - 1] += sep + pNode.parts[0];
        prev.parts.push(...pNode.parts.slice(1));
        if (pNode.metadata) {
          prev.metadata ??= {};
          if (pNode.metadata.citations?.length) {
            prev.metadata.citations = [
              ...(prev.metadata.citations ?? []),
              ...pNode.metadata.citations,
            ];
          }
          if (pNode.metadata.content_references?.length) {
            prev.metadata.content_references = [
              ...(prev.metadata.content_references ?? []),
              ...pNode.metadata.content_references,
            ];
          }
        }
        if (pNode.attachments.length) {
          prev.attachments.push(...pNode.attachments);
        }
      } else {
        merged.push(pNode);
        prevEndedCanvas = pNode.isCanvasBlock;
      }
    }

    const messages: ExtractedMessage[] = [];
    for (const mNode of merged) {
      const rawJoined = mNode.parts
        .filter((p) => p.length > 0)
        .join(mNode.parts.length > 1 && mNode.recipient === 'all' ? '' : '\n\n');
      const cleaned =
        mNode.role === 'assistant'
          ? cleanChatGptContentReferences(rawJoined, mNode.metadata)
          : normalizeCitationText(rawJoined);
      const attBlock =
        mNode.attachments.length > 0
          ? mNode.attachments.map((name) => `- Attachment: ${name}`).join('\n')
          : '';
      const bodyText = attBlock
        ? cleaned.trim()
          ? `${cleaned.trimEnd()}\n\n${attBlock}`
          : attBlock
        : cleaned;
      const segments = splitMarkdownIntoSegments(bodyText);
      if (segments.length > 0) {
        messages.push({ role: mNode.role, segments });
      }
    }

    if (messages.length === 0) return null;
    return buildSessionApiRecord({
      providerId: 'chatgpt',
      defaultLabel: 'ChatGPT',
      providerLabelOverride: params.providerLabelOverride,
      sourceUrl: params.fallbackUrl ?? 'https://chatgpt.com',
      pageTitle: root.title?.trim() || params.fallbackTitle || 'ChatGPT',
      messages,
      chainId: params.chainId,
      hopNumber: params.hopNumber,
      timestampMs: params.timestampMs,
    });
  } catch {
    return null;
  }
}

export function parseClaudeConversationJson(params: {
  jsonText: string;
  fallbackTitle?: string;
  fallbackUrl?: string;
  providerLabelOverride?: string;
  chainId?: string;
  hopNumber?: number;
  timestampMs?: number;
}): SavedTranscriptRecord | null {
  try {
    type ClaudeChatMessage = {
      uuid?: string;
      index?: number;
      sender?: string;
      parent_message_uuid?: string;
      text?: string;
      content?: Array<{ type?: string; text?: string }>;
      attachments?: Array<{ file_name?: string }>;
    };
    const root = JSON.parse(params.jsonText) as {
      name?: string;
      current_leaf_message_uuid?: string;
      chat_messages?: ClaudeChatMessage[];
    };
    if (!Array.isArray(root.chat_messages)) return null;

    const byUuid = new Map<string, ClaudeChatMessage>();
    for (const msg of root.chat_messages) {
      if (msg.uuid) byUuid.set(msg.uuid, msg);
    }

    let ordered: ClaudeChatMessage[] = [];
    if (root.current_leaf_message_uuid && byUuid.has(root.current_leaf_message_uuid)) {
      const visited = new Set<string>();
      let cur: string | undefined = root.current_leaf_message_uuid;
      while (cur && !visited.has(cur) && byUuid.has(cur)) {
        visited.add(cur);
        const msg: ClaudeChatMessage = byUuid.get(cur)!;
        ordered.push(msg);
        const parent: string | undefined = msg.parent_message_uuid;
        cur =
          parent &&
          parent !== '00000000-0000-4000-8000-000000000000' &&
          byUuid.has(parent)
            ? parent
            : undefined;
      }
      ordered.reverse();
    } else {
      ordered = [...root.chat_messages].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    }

    const messages: ExtractedMessage[] = [];
    for (const item of ordered) {
      const sender = (item.sender ?? '').toLowerCase();
      const role =
        sender === 'human' || sender === 'user'
          ? 'user'
          : sender === 'assistant'
            ? 'assistant'
            : null;
      if (!role) continue;
      let bodyText =
        Array.isArray(item.content) && item.content.length > 0
          ? item.content
              .filter((b) => (b.type ?? 'text').toLowerCase() === 'text' && b.text)
              .map((b) =>
                (b.text ?? '').replace(/<antml:thinking[\s\S]*?<\/antml:thinking>/gi, '').trim()
              )
              .filter(Boolean)
              .join('\n\n')
          : (item.text ?? '').replace(/<antml:thinking[\s\S]*?<\/antml:thinking>/gi, '').trim();
      const attNames = (item.attachments ?? [])
        .map((a) => a.file_name?.trim())
        .filter((n): n is string => Boolean(n))
        .map((n) => `- Attachment: ${n}`)
        .join('\n');
      if (attNames) {
        bodyText = bodyText ? `${bodyText}\n\n${attNames}` : attNames;
      }
      const segments = splitMarkdownIntoSegments(bodyText);
      if (segments.length > 0) {
        messages.push({ role, segments });
      }
    }

    if (messages.length === 0) return null;
    return buildSessionApiRecord({
      providerId: 'claude',
      defaultLabel: 'Claude',
      providerLabelOverride: params.providerLabelOverride,
      sourceUrl: params.fallbackUrl ?? 'https://claude.ai',
      pageTitle: root.name?.trim() || params.fallbackTitle || 'Claude',
      messages,
      chainId: params.chainId,
      hopNumber: params.hopNumber,
      timestampMs: params.timestampMs,
    });
  } catch {
    return null;
  }
}

export function parseDeepSeekHistoryJson(params: {
  jsonText: string;
  fallbackTitle?: string;
  fallbackUrl?: string;
  providerLabelOverride?: string;
  chainId?: string;
  hopNumber?: number;
  timestampMs?: number;
}): SavedTranscriptRecord | null {
  try {
    type DeepSeekFile = {
      file_name?: string;
      name?: string;
      filename?: string;
      title?: string;
      content?: string;
    };
    type DeepSeekSearchResult = {
      url?: string;
      title?: string;
      site_name?: string;
      cite_index?: number;
    };
    type DeepSeekMsg = {
      message_id?: string | number;
      parent_id?: string | number | null;
      role?: string;
      content?: string;
      files?: DeepSeekFile[];
      fragments?: Array<{
        type?: string;
        content?: string;
        file_name?: string;
        name?: string;
        filename?: string;
        title?: string;
        files?: DeepSeekFile[];
        results?: DeepSeekSearchResult[];
      }>;
    };
    type DeepSeekBizData = {
      chat_session?: { title?: string; current_message_id?: string | number };
      chat_messages?: DeepSeekMsg[];
    };
    const root = JSON.parse(params.jsonText) as {
      code?: number;
      data?: {
        biz_code?: number;
        biz_data?: DeepSeekBizData;
        chat_session?: { title?: string; current_message_id?: string | number };
        chat_messages?: DeepSeekMsg[];
      };
      biz_data?: DeepSeekBizData;
      chat_messages?: DeepSeekMsg[];
    };
    if (root.code != null && root.code !== 0) return null;
    if (root.data?.biz_code != null && root.data.biz_code !== 0) return null;
    const biz = root.data?.biz_data ?? root.biz_data ?? root.data ?? root;
    const list = biz?.chat_messages;
    if (!Array.isArray(list)) return null;

    const sessionInfo = (biz as DeepSeekBizData)?.chat_session;
    let ordered = list;
    const rawCurId = sessionInfo?.current_message_id;
    if (rawCurId != null && String(rawCurId).trim() !== '') {
      const byId = new Map<string, DeepSeekMsg>();
      for (const item of list) {
        if (item.message_id != null) byId.set(String(item.message_id), item);
      }
      const curKey = String(rawCurId);
      if (byId.has(curKey)) {
        const branch: DeepSeekMsg[] = [];
        const visited = new Set<string>();
        let cur: string | undefined = curKey;
        while (cur && !visited.has(cur) && byId.has(cur)) {
          visited.add(cur);
          const item: DeepSeekMsg = byId.get(cur)!;
          branch.push(item);
          cur = item.parent_id != null ? String(item.parent_id) : undefined;
        }
        branch.reverse();
        ordered = branch;
      }
    }

    const messages: ExtractedMessage[] = [];
    for (const item of ordered) {
      const r = (item.role ?? '').toLowerCase();
      const role =
        r === 'user' || r === 'human'
          ? 'user'
          : r === 'assistant' || r === 'model'
            ? 'assistant'
            : null;
      if (!role) continue;

      const fileNames = new Set<string>();
      const collectFile = (f?: DeepSeekFile) => {
        if (!f) return;
        const name = f.file_name || f.name || f.filename || f.title || f.content;
        if (typeof name === 'string' && name.trim()) fileNames.add(name.trim());
      };
      for (const f of item.files ?? []) collectFile(f);

      const searchSources: Array<{
        citeIndex: number;
        title?: string;
        url: string;
        attribution?: string;
      }> = [];
      const bodyParts: string[] = [];

      if (Array.isArray(item.fragments) && item.fragments.length > 0) {
        for (const frag of item.fragments) {
          const ft = (frag.type ?? '').toUpperCase();
          if (ft === 'THINK') continue;
          if (ft === 'SEARCH') {
            (frag.results ?? []).forEach((resItem, rIdx) => {
              if (resItem?.url) {
                searchSources.push({
                  citeIndex: resItem.cite_index ?? rIdx + 1,
                  title: resItem.title,
                  url: resItem.url,
                  attribution: resItem.site_name,
                });
              }
            });
            continue;
          }
          if (ft === 'FILE') {
            if (Array.isArray(frag.files) && frag.files.length > 0) {
              frag.files.forEach(collectFile);
            } else {
              collectFile(frag);
            }
            continue;
          }
          if (frag.content?.trim()) {
            bodyParts.push(frag.content);
          }
        }
      }

      let bodyText = bodyParts.length > 0 ? bodyParts.join('\n\n') : (item.content ?? '');
      bodyText = bodyText.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();

      if (role === 'assistant' && searchSources.length > 0) {
        if (bodyText) {
          bodyText = bodyText.replace(/\[citation:(\d+)\]/gi, (full, numStr: string) => {
            const num = Number(numStr);
            const src =
              searchSources.find((s) => s.citeIndex === num) ?? searchSources[num - 1];
            return src ? `(${formatChatGptSourceLink(src)})` : full;
          });
        }
        const seenUrls = new Set<string>();
        const uniqSources = searchSources.filter((s) => {
          if (seenUrls.has(s.url)) return false;
          seenUrls.add(s.url);
          return true;
        });
        if (uniqSources.length > 0) {
          const srcBlock = [
            '**Sources:**',
            '',
            ...uniqSources.map((s) => `- ${formatChatGptSourceLink(s)}`),
          ].join('\n');
          bodyText = bodyText ? `${bodyText.trimEnd()}\n\n${srcBlock}` : srcBlock;
        }
      }

      if (fileNames.size > 0) {
        const attBlock = Array.from(fileNames)
          .map((n) => `- Attachment: ${n}`)
          .join('\n');
        bodyText = bodyText ? `${bodyText.trimEnd()}\n\n${attBlock}` : attBlock;
      }

      const segments = splitMarkdownIntoSegments(bodyText);
      if (segments.length > 0) {
        messages.push({ role, segments });
      }
    }

    if (messages.length === 0) return null;
    const rawSessionTitle = sessionInfo?.title?.trim();
    const sessionTitle =
      rawSessionTitle && rawSessionTitle !== 'Untitled Chat'
        ? rawSessionTitle
        : params.fallbackTitle || 'DeepSeek';

    return buildSessionApiRecord({
      providerId: 'deepseek',
      defaultLabel: 'DeepSeek',
      providerLabelOverride: params.providerLabelOverride,
      sourceUrl: params.fallbackUrl ?? 'https://chat.deepseek.com',
      pageTitle: sessionTitle,
      messages,
      chainId: params.chainId,
      hopNumber: params.hopNumber,
      timestampMs: params.timestampMs,
    });
  } catch {
    return null;
  }
}

export async function tryFetchSessionApiTranscript(params: {
  providerId: AiPresetId;
  sourceUrl: string;
  pageTitle: string;
  providerLabelOverride?: string;
  chainId?: string;
  hopNumber?: number;
  timestampMs?: number;
  fetchFn?: typeof fetch;
}): Promise<SavedTranscriptRecord | null> {
  const fetcher = params.fetchFn ?? (typeof fetch === 'function' ? fetch : null);
  if (!fetcher) return null;

  try {
    const parsedUrl = new URL(params.sourceUrl);
    const path = parsedUrl.pathname;

    if (params.providerId === 'chatgpt') {
      const isShare = path.startsWith('/share') && !/\/continue\/?$/.test(path);
      const match = path.match(
        /^\/(?:share(?:\/[a-z]+)?|c|g\/[a-z0-9-]+\/c)\/([a-zA-Z0-9-]+)/i
      );
      if (!match) return null;
      const sessionRes = await fetcher(`${parsedUrl.origin}/api/auth/session`, {
        credentials: 'include',
      });
      if (!sessionRes.ok) return null;
      const sessionJson = (await sessionRes.json()) as { accessToken?: string };
      const headers: Record<string, string> = sessionJson?.accessToken
        ? {
            Authorization: `Bearer ${sessionJson.accessToken}`,
            'X-Authorization': `Bearer ${sessionJson.accessToken}`,
          }
        : {};
      const endpoint = isShare
        ? `${parsedUrl.origin}/backend-api/share/${encodeURIComponent(match[1])}`
        : `${parsedUrl.origin}/backend-api/conversation/${encodeURIComponent(match[1])}`;
      const convRes = await fetcher(endpoint, { credentials: 'include', headers });
      if (!convRes.ok) return null;
      const convText = await convRes.text();
      return parseChatGptConversationJson({
        jsonText: convText,
        fallbackTitle: params.pageTitle,
        fallbackUrl: params.sourceUrl,
        providerLabelOverride: params.providerLabelOverride,
        chainId: params.chainId,
        hopNumber: params.hopNumber,
        timestampMs: params.timestampMs,
      });
    }

    if (params.providerId === 'claude') {
      const match = path.match(/^\/chat\/([a-zA-Z0-9-]+)/);
      if (!match) return null;
      const orgRes = await fetcher(`${parsedUrl.origin}/api/organizations`, {
        credentials: 'include',
      });
      if (!orgRes.ok) return null;
      const orgs = (await orgRes.json()) as Array<{
        uuid?: string;
        capabilities?: string[];
      }>;
      if (!Array.isArray(orgs) || orgs.length === 0) return null;
      const selected =
        orgs.find((o) => o.capabilities?.includes('chat')) ?? orgs[0];
      if (!selected?.uuid) return null;
      const convRes = await fetcher(
        `${parsedUrl.origin}/api/organizations/${encodeURIComponent(selected.uuid)}/chat_conversations/${encodeURIComponent(match[1])}?tree=True&rendering_mode=messages&render_all_tools=true`,
        { credentials: 'include' }
      );
      if (!convRes.ok) return null;
      const convText = await convRes.text();
      return parseClaudeConversationJson({
        jsonText: convText,
        fallbackTitle: params.pageTitle,
        fallbackUrl: params.sourceUrl,
        providerLabelOverride: params.providerLabelOverride,
        chainId: params.chainId,
        hopNumber: params.hopNumber,
        timestampMs: params.timestampMs,
      });
    }

    if (params.providerId === 'deepseek') {
      const match = path.match(/^\/a\/chat\/s\/([a-zA-Z0-9_-]+)/);
      if (!match) return null;
      const headers: Record<string, string> = { Accept: 'application/json' };
      try {
        const rawTok =
          typeof window !== 'undefined' && window.localStorage
            ? window.localStorage.getItem('userToken')
            : null;
        if (rawTok) {
          let tokVal = rawTok;
          try {
            const parsedTok = JSON.parse(rawTok) as { value?: string };
            if (parsedTok?.value) tokVal = parsedTok.value;
          } catch {
            // Use raw token string directly
          }
          if (tokVal) headers.Authorization = `Bearer ${tokVal}`;
        }
      } catch {
        // Ignore restricted storage
      }
      const res = await fetcher(
        `${parsedUrl.origin}/api/v0/chat/history_messages?chat_session_id=${encodeURIComponent(match[1])}&cache_version=0`,
        { credentials: 'include', headers }
      );
      if (!res.ok) return null;
      const bodyText = await res.text();
      return parseDeepSeekHistoryJson({
        jsonText: bodyText,
        fallbackTitle: params.pageTitle,
        fallbackUrl: params.sourceUrl,
        providerLabelOverride: params.providerLabelOverride,
        chainId: params.chainId,
        hopNumber: params.hopNumber,
        timestampMs: params.timestampMs,
      });
    }

    return null;
  } catch {
    return null;
  }
}

export function loadSavedTranscripts(): SavedTranscriptRecord[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_TRANSCRIPTS);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item) => ({
      ...item,
      rawTranscriptPath: item.rawTranscriptPath ?? item.internalFilePath,
      handoffFileName: item.handoffFileName ?? null,
      handoffBriefPath: item.handoffBriefPath ?? null,
      handoffBriefContent: item.handoffBriefContent ?? null,
      publicHandoffUri: item.publicHandoffUri ?? null,
      chunkCount: item.chunkCount ?? 1,
      compressionMode: item.compressionMode ?? null,
      chainId: item.chainId ?? `chain_${item.createdAtEpochMs ?? Date.now()}`,
      hopNumber: item.hopNumber ?? 1,
    }));
  } catch {
    return [];
  }
}

export function persistSavedTranscripts(records: SavedTranscriptRecord[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY_TRANSCRIPTS, JSON.stringify(records));
  } catch {
    // Ignore storage quota errors
  }
}

export const DEEP_SCROLL_HYDRATION_CONFIG = {
  maxIterations: 25,
  maxDurationMs: 18_000,
  minWaitMs: 1_800,
  requiredStableCycles: 3,
  fastExitMaxTurns: 6,
  fastExitMaxScrollTop: 5,
  turnSelector:
    'user-query, model-response, article[data-testid^="conversation-turn-"], [data-turn-key], [data-message-author-role], [data-turn], [data-testid="user-message"], .font-claude-message, .font-claude-response, .ds-markdown',
  spinnerSelector:
    '[role="progressbar"], mat-spinner, .loading, [aria-busy="true"], [data-chatgpt-conversation-selection-target] > div > [role="status"]',
} as const;

export const SINGLEFILE_INTERSECTION_HOOK_SCRIPT = `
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
`.trim();

export function buildScrollUpHydrationScript(maxDurationMs = 18_000): string {
  const safeMaxMs = Math.min(20_000, Math.max(1_000, Math.round(maxDurationMs)));
  return `(function() {
    try {
      var TURN_SELECTOR = ${JSON.stringify(DEEP_SCROLL_HYDRATION_CONFIG.turnSelector)};
      var SPINNER_SELECTOR = ${JSON.stringify(DEEP_SCROLL_HYDRATION_CONFIG.spinnerSelector)};
      var maxIterations = ${DEEP_SCROLL_HYDRATION_CONFIG.maxIterations};
      var minWaitMs = ${DEEP_SCROLL_HYDRATION_CONFIG.minWaitMs};
      var requiredStableCycles = ${DEEP_SCROLL_HYDRATION_CONFIG.requiredStableCycles};
      var maxMs = ${safeMaxMs};
      var hasIntersectionHook = Boolean(window.__multiAiIntersectionHookInstalled);
      if (typeof window.__multiAiTriggerAllIntersections === 'function') {
        window.__multiAiTriggerAllIntersections();
      }
      var promoteLazyResources = function() {
        document.querySelectorAll('[loading="lazy"]').forEach(function(el) { el.removeAttribute('loading'); });
        document.querySelectorAll('[data-src]').forEach(function(el) { if (!el.getAttribute('src')) el.setAttribute('src', el.getAttribute('data-src')); });
        document.querySelectorAll('[data-srcset]').forEach(function(el) { if (!el.getAttribute('srcset')) el.setAttribute('srcset', el.getAttribute('data-srcset')); });
        window.dispatchEvent(new Event('scroll'));
        window.dispatchEvent(new Event('resize'));
        window.dispatchEvent(new CustomEvent('single-file-lazy-loaded'));
      };
      var observerConfig = { childList: true, subtree: true, attributes: true, characterData: true };
      var renderedTurns = document.querySelectorAll(TURN_SELECTOR).length;
      var fastExit = (window.scrollY <= ${DEEP_SCROLL_HYDRATION_CONFIG.fastExitMaxScrollTop} && renderedTurns < ${DEEP_SCROLL_HYDRATION_CONFIG.fastExitMaxTurns});
      return JSON.stringify({
        fastExit: fastExit,
        immediate: fastExit,
        hasIntersectionHook: hasIntersectionHook,
        promoteLazyResources: true,
        resizeObserverNudge: true,
        reversedScrollerSupport: true,
        virtualizedSnapshotCapture: true,
        observerConfig: observerConfig,
        maxIterations: maxIterations,
        minWaitMs: minWaitMs,
        requiredStableCycles: requiredStableCycles,
        maxMs: maxMs,
        turnSelector: TURN_SELECTOR,
        spinnerSelector: SPINNER_SELECTOR
      });
    } catch (_) {
      return JSON.stringify({ maxIterations: 25, minWaitMs: 1800, fastExit: true });
    }
  })();`;
}



