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
    | 'local-deterministic'
    | 'live-api'
    | 'local-fallback'
    | null;
  chainId: string;
  hopNumber: number;
  usedHeuristicFallback?: boolean;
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

export function evaluateLongChatThreshold(params: {
  charCount: number;
  thresholdChars: number;
  nowMs: number;
  lastTriggeredAtMs: number;
  cooldownMs: number;
}): { triggered: boolean; charCount: number } {
  const { charCount, thresholdChars, nowMs, lastTriggeredAtMs, cooldownMs } = params;
  const effectiveCooldown = Math.max(cooldownMs, 60_000);
  if (nowMs - lastTriggeredAtMs < effectiveCooldown) {
    return { triggered: false, charCount };
  }
  if (charCount >= thresholdChars) {
    return { triggered: true, charCount };
  }
  return { triggered: false, charCount };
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
    '---',
    '',
  ];

  if (messages.length === 0) {
    lines.push('_No chat messages matched the configured CSS selectors on this page._');
  } else {
    messages.forEach((msg, index) => {
      lines.push(msg.role === 'user' ? '## User' : `## ${providerLabel}`);
      lines.push('');

      for (const segment of msg.segments) {
        if (segment.type === 'code') {
          const lang = segment.language.trim();
          lines.push(`\`\`\`${lang}`);
          lines.push(segment.content.replace(/\s+$/g, ''));
          lines.push('```');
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
    const match = className.match(/(?:language-|lang-)([a-zA-Z0-9_+-]+)/);
    if (match?.[1]) return match[1].toLowerCase();
    const dataLang =
      el.getAttribute('data-language') || el.getAttribute('data-lang');
    if (dataLang) return dataLang.toLowerCase();
  }
  return '';
}

function extractSegmentsFromElement(
  rootEl: Element,
  stripSelectors: string[]
): TranscriptSegment[] {
  const clone = rootEl.cloneNode(true) as Element;
  for (const selector of stripSelectors) {
    try {
      clone.querySelectorAll(selector).forEach((el) => el.remove());
    } catch {
      // Ignore invalid user-supplied selector
    }
  }

  const segments: TranscriptSegment[] = [];
  let textBuffer: string[] = [];

  const flushText = () => {
    const joined = textBuffer.join('').replace(/\n{3,}/g, '\n\n').trim();
    if (joined) {
      segments.push({ type: 'text', language: '', content: joined });
    }
    textBuffer = [];
  };

  const walk = (
    node: Node,
    listContext: { ordered: boolean; index: number } | null = null
  ) => {
    if (node.nodeType === 3) {
      textBuffer.push(node.nodeValue ?? '');
      return;
    }
    if (node.nodeType !== 1) return;

    const el = node as Element;
    const tag = el.tagName.toLowerCase();
    if (tag === 'pre') {
      flushText();
      const codeEl = el.querySelector('code');
      const language = detectLanguageFromElement(el, codeEl);
      const rawCode = (codeEl ? codeEl.textContent : el.textContent) ?? '';
      const code = rawCode.replace(/^\n+|\n+$/g, '');
      if (code.length > 0) {
        segments.push({ type: 'code', language, content: code });
      }
      return;
    }

    if (tag === 'code') {
      const inlineText = (el.textContent ?? '').trim();
      if (inlineText) {
        textBuffer.push(
          inlineText.includes('`') ? `\`\` ${inlineText} \`\`` : `\`${inlineText}\``
        );
      }
      return;
    }

    if (tag === 'br') {
      textBuffer.push('\n');
      return;
    }

    const headingMatch = tag.match(/^h([1-6])$/);
    if (headingMatch) {
      if (textBuffer.length > 0) textBuffer.push('\n');
      const level = Number(headingMatch[1]);
      textBuffer.push(`${'#'.repeat(level)} `);
      el.childNodes.forEach((child) => walk(child, listContext));
      textBuffer.push('\n\n');
      return;
    }

    if (tag === 'ul' || tag === 'ol') {
      if (textBuffer.length > 0) textBuffer.push('\n');
      let itemIndex = 0;
      el.childNodes.forEach((child) => {
        if (
          child.nodeType === 1 &&
          (child as Element).tagName.toLowerCase() === 'li'
        ) {
          itemIndex += 1;
          walk(child, { ordered: tag === 'ol', index: itemIndex });
        } else {
          walk(child, listContext);
        }
      });
      textBuffer.push('\n');
      return;
    }

    if (tag === 'li') {
      if (
        textBuffer.length > 0 &&
        textBuffer[textBuffer.length - 1] !== '\n'
      ) {
        textBuffer.push('\n');
      }
      const prefix = listContext?.ordered ? `${listContext.index}. ` : '- ';
      textBuffer.push(prefix);
      el.childNodes.forEach((child) => walk(child, listContext));
      textBuffer.push('\n');
      return;
    }

    const isBlock = /^(p|div|blockquote|section|article|tr)$/.test(tag);
    if (isBlock && textBuffer.length > 0) {
      textBuffer.push('\n');
    }

    el.childNodes.forEach((child) => walk(child, listContext));

    if (isBlock) {
      textBuffer.push('\n');
    }
  };

  walk(clone, null);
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
  if (
    el.hasAttribute('hidden') ||
    el.getAttribute('aria-hidden') === 'true' ||
    Boolean(
      el.closest(
        "nav, header, footer, aside, form, [role='alert'], [contenteditable='true']"
      )
    )
  ) {
    return true;
  }
  return false;
}

function inferHeuristicRole(el: Element, index: number): 'user' | 'assistant' {
  const attrText = [
    el.getAttribute('data-author') ?? '',
    el.getAttribute('data-role') ?? '',
    el.getAttribute('data-message-author-role') ?? '',
    el.getAttribute('data-testid') ?? '',
    typeof el.className === 'string' ? el.className : '',
    el.getAttribute('aria-label') ?? '',
  ]
    .join(' ')
    .toLowerCase();
  if (/\buser\b|human|prompt|question/.test(attrText)) return 'user';
  if (/assistant|model|claude|gpt|gemini|deepseek|bot|response/.test(attrText)) {
    return 'assistant';
  }
  return index % 2 === 0 ? 'user' : 'assistant';
}

function runHeuristicFallbackDomScraper(
  container: Element
): { el: Element; role: 'user' | 'assistant' }[] {
  const mainRoot = container.querySelector('main') ?? container;
  const candidates = Array.from(
    mainRoot.querySelectorAll('article, section, div, p, pre')
  );
  const leafTurnBlocks: Element[] = [];

  for (const cand of candidates) {
    if (isChromeOrHiddenElement(cand)) continue;
    const hasPre = Boolean(cand.querySelector('pre code, pre'));
    const rawText = (cand.textContent ?? '').trim();
    if (!hasPre && rawText.length < 18) continue;

    const nestedRichChildren = Array.from(
      cand.querySelectorAll('article, section, div, pre')
    ).filter((child) => {
      if (child === cand || isChromeOrHiddenElement(child)) return false;
      return (
        (child.textContent ?? '').trim().length >= 18 ||
        child.tagName.toLowerCase() === 'pre'
      );
    });
    if (nestedRichChildren.length > 3 && cand.tagName.toLowerCase() !== 'article') {
      continue;
    }
    leafTurnBlocks.push(cand);
  }

  const picked: Element[] = [];
  const results: { el: Element; role: 'user' | 'assistant' }[] = [];
  for (const block of leafTurnBlocks) {
    if (picked.some((prev) => prev.contains(block) || block.contains(prev))) {
      continue;
    }
    picked.push(block);
    results.push({ el: block, role: inferHeuristicRole(block, results.length) });
  }
  return results;
}

/**
 * Mirrors Android WebView.evaluateJavascript() DOM extraction directly against a mounted container.
 * Automatically triggers the universal `<main>` heuristic fallback DOM walker when configured selectors match 0 messages.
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
  const items: { el: Element; role: 'user' | 'assistant' }[] = [];
  let usedHeuristicFallback = false;

  const pushUnique = (el: Element, role: 'user' | 'assistant') => {
    if (seen.includes(el)) return;
    if (seen.some((ancestor) => ancestor.contains(el))) return;
    seen.push(el);
    items.push({ el, role });
  };

  querySafe(profile.userMessageSelector).forEach((el) => pushUnique(el, 'user'));
  querySafe(profile.assistantMessageSelector).forEach((el) =>
    pushUnique(el, 'assistant')
  );

  if (items.length === 0 && profile.messageTurnSelector.trim()) {
    querySafe(profile.messageTurnSelector).forEach((el) => {
      let isUser = false;
      try {
        isUser = Boolean(
          profile.userMessageSelector.trim() && el.matches(profile.userMessageSelector)
        );
      } catch {
        isUser = false;
      }
      pushUnique(el, isUser ? 'user' : 'assistant');
    });
  }

  if (items.length === 0) {
    const fallbackItems = runHeuristicFallbackDomScraper(container);
    if (fallbackItems.length > 0) {
      usedHeuristicFallback = true;
      fallbackItems.forEach((item) => pushUnique(item.el, item.role));
    }
  }

  items.sort((a, b) => {
    if (a.el === b.el) return 0;
    const pos = a.el.compareDocumentPosition(b.el);
    if (pos & 4) return -1;
    if (pos & 2) return 1;
    return 0;
  });

  let codeBlockCount = 0;
  const messages: ExtractedMessage[] = [];

  for (const item of items) {
    const segments = extractSegmentsFromElement(item.el, profile.stripSelectors);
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
    createdAtEpochMs: timestampMs,
  };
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
