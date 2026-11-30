export type AiPresetId = 'chatgpt' | 'claude' | 'gemini' | 'deepseek';

export type NavigationLayoutMode = 'bottom_bar' | 'top_tabs';

export interface AiPreset {
  id: AiPresetId;
  label: string;
  homeUrl: string;
  freshChatUrl: string;
  host: string;
  accentHex: string;
  welcomePrompt: string;
  samplePrompts: string[];
}

export const AI_PRESETS: AiPreset[] = [
  {
    id: 'chatgpt',
    label: 'ChatGPT',
    homeUrl: 'https://chatgpt.com',
    freshChatUrl: 'https://chatgpt.com/',
    host: 'chatgpt.com',
    accentHex: '#10A37F',
    welcomePrompt: 'What can I help with?',
    samplePrompts: [
      'Explain Compose AndroidView lifecycle',
      'Compare WebView CookieManager flags',
    ],
  },
  {
    id: 'claude',
    label: 'Claude',
    homeUrl: 'https://claude.ai',
    freshChatUrl: 'https://claude.ai/new',
    host: 'claude.ai',
    accentHex: '#D97757',
    welcomePrompt: 'How can Claude help you today?',
    samplePrompts: [
      'Review my Kotlin WebViewPool class',
      'Draft a Jetpack Compose TabRow layout',
    ],
  },
  {
    id: 'gemini',
    label: 'Gemini',
    homeUrl: 'https://gemini.google.com',
    freshChatUrl: 'https://gemini.google.com/app',
    host: 'gemini.google.com',
    accentHex: '#2563EB',
    welcomePrompt: 'Meet Gemini, your AI assistant',
    samplePrompts: [
      'Write a Room DAO for chat transcripts',
      'Explain MediaStore Downloads on Android 10+',
    ],
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    homeUrl: 'https://chat.deepseek.com',
    freshChatUrl: 'https://chat.deepseek.com/',
    host: 'chat.deepseek.com',
    accentHex: '#4F46E5',
    welcomePrompt: 'DeepSeek Web — Ready for your prompt',
    samplePrompts: [
      'Optimize WebView memory across 4 tabs',
      'Explain disallowed_useragent in Google OAuth',
    ],
  },
];

export const DEFAULT_ANDROID_WEBVIEW_UA =
  'Mozilla/5.0 (Linux; Android 15; Pixel 9 Build/AP3A.241005.015; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.104 Mobile Safari/537.36';

export const DESKTOP_CHROME_UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.6778.104 Safari/537.36';

export interface WebViewConfig {
  javaScriptEnabled: boolean;
  domStorageEnabled: boolean;
  acceptThirdPartyCookies: boolean;
  stripWvFlag: boolean;
  darkModeForWebsites: boolean;
}

export const DEFAULT_WEBVIEW_CONFIG: WebViewConfig = {
  javaScriptEnabled: true,
  domStorageEnabled: true,
  acceptThirdPartyCookies: true,
  stripWvFlag: true,
  darkModeForWebsites: true,
};

export const DEFAULT_WEBVIEW_HEADERS = {
  'X-Requested-With': '',
} as const;

export interface CodeBlockSnippet {
  language: string;
  code: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  codeBlocks?: CodeBlockSnippet[];
}

export const FIVE_HOURS_MS = 5 * 60 * 60 * 1000;

export interface WebViewErrorState {
  failingUrl: string;
  errorCode: number;
  description: string;
}

export function formatCooldownRemaining(
  cooldownUntilEpochMs: number | null,
  nowMs: number = Date.now()
): string | null {
  if (!cooldownUntilEpochMs) return null;
  const remainingMs = cooldownUntilEpochMs - nowMs;
  if (remainingMs <= 0) return null;
  const totalMinutes = Math.floor(remainingMs / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m`;
  return '<1m';
}

export function normalizeConversationChainKey(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) return ':__fresh__';
  let host = '';
  let path = '';
  try {
    const parsed = new URL(trimmed.includes('://') ? trimmed : `https://${trimmed}`);
    host = parsed.hostname.replace(/^www\./, '').toLowerCase();
    path = parsed.pathname || '/';
  } catch {
    const noScheme = trimmed.includes('://') ? trimmed.split('://')[1] ?? trimmed : trimmed;
    const slashIdx = noScheme.indexOf('/');
    host = (slashIdx === -1 ? noScheme : noScheme.slice(0, slashIdx))
      .split(/[?#]/)[0]
      .replace(/^www\./, '')
      .toLowerCase();
    path = slashIdx === -1 ? '/' : noScheme.slice(slashIdx);
  }
  path = path.split(/[?#]/)[0];
  const trimmedPath = path.length > 1 ? path.replace(/\/+$/, '') : path;
  const normalizedPath = trimmedPath || '/';
  const lowerPath = normalizedPath.toLowerCase();
  const isFresh =
    lowerPath === '' ||
    lowerPath === '/' ||
    lowerPath === '/app' ||
    lowerPath === '/new' ||
    lowerPath === '/chat' ||
    lowerPath === '/chat/new' ||
    lowerPath === '/c' ||
    lowerPath === '/a/chat/s' ||
    lowerPath === '/a/chat/new';
  return isFresh ? `${host}:/__fresh__` : `${host}:${normalizedPath}`;
}

export interface TabSession {
  tabId: string;
  presetId: AiPresetId;
  customLabel: string;
  instanceId: string;
  cookiePartitionKey: string;
  isDesktopMode: boolean;
  micVoiceModeActive: boolean;
  activeChainId: string | null;
  nextHopNumber: number;
  previousHandoffBrief: string | null;
  activeChainSourceKey: string | null;
  pendingChainContinuation: boolean;
  isInitialized: boolean;
  isPaused: boolean;
  isBusySummarizing: boolean;
  mountCount: number;
  reloadCount: number;
  history: string[];
  historyIndex: number;
  title: string;
  draftPrompt: string;
  attachedFileName: string | null;
  messages: ChatMessage[];
  signedInAccount: string | null;
  oauthError: string | null;
  quotaBannerReason: string | null;
  cooldownUntilEpochMs: number | null;
  connectionError: WebViewErrorState | null;
  scrollY: number;
  liveContextCharCount: number;
  restorableDraftText: string | null;
}

export const MAX_ACTIVE_WEBVIEWS = 2;

export interface TopicWorkspace {
  topicId: string;
  title: string;
  activeAccountSlotId: string;
  lastChatUrl: string;
  hopCount: number;
  activeChainId: string | null;
  latestHandoffBrief: string | null;
  rawTranscriptPath: string | null;
  updatedAtEpochMs: number;
}

export interface BrowserState {
  tabOrder: string[];
  activeTabId: string;
  activeTopicId: string;
  topics: TopicWorkspace[];
  lruActiveTabIds: string[];
  evictedCount: number;
  lastEvictedNotice: string | null;
  layoutMode: NavigationLayoutMode;
  config: WebViewConfig;
  tabs: Record<string, TabSession>;
}

export interface OAuthDiagnostic {
  canPassGoogleOAuth: boolean;
  canRunModernAiSpa: boolean;
  canPersistAuthCookies: boolean;
  hasWvFlag: boolean;
  effectiveUserAgent: string;
  blockingReason: string | null;
}

const STORAGE_KEY_SESSION_STATE = 'multi_ai_browser_datastore_session_v3';

const WV_SEGMENT_REGEX = /;\s*wv(?=\s*[;)])/gi;
const WV_LEADING_REGEX = /\(\s*wv\s*;\s*/gi;
const WV_SOLO_REGEX = /\(\s*wv\s*\)/gi;
const VERSION_TOKEN_REGEX = /\s+Version\/\d+(?:\.\d+)*/gi;
const WV_DETECT_REGEX = /(?:^|[\s(;])wv(?=[\s);]|$)/i;

export function containsWvFlag(userAgent: string): boolean {
  return WV_DETECT_REGEX.test(userAgent);
}

const CONTROL_CHARS_REGEX = /[\u0000\r\n]/g;

function stripControlChars(value: string): string {
  return value.replace(CONTROL_CHARS_REGEX, '').trim();
}

export function sanitizeUserAgentToChromeMobile(
  rawUa: string,
  stripWvFlag: boolean
): string {
  const cleanUa = stripControlChars(rawUa);
  if (!stripWvFlag) {
    return cleanUa;
  }

  return cleanUa
    .replace(WV_SEGMENT_REGEX, '')
    .replace(WV_LEADING_REGEX, '(')
    .replace(WV_SOLO_REGEX, '(Linux; Android 15; Pixel 9)')
    .replace(VERSION_TOKEN_REGEX, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function resolveEffectiveUserAgent(
  config: WebViewConfig,
  desktopMode: boolean = false,
  rawUa: string = DEFAULT_ANDROID_WEBVIEW_UA
): string {
  if (desktopMode) {
    return DESKTOP_CHROME_UA;
  }
  return sanitizeUserAgentToChromeMobile(rawUa, config.stripWvFlag);
}

function sanitizeDownloadFilename(raw: string): string {
  const noControl = stripControlChars(raw);
  const parts = noControl.split(/[/\\]/);
  const leaf = (parts[parts.length - 1] ?? '').trim();
  return leaf.replace(/^\.+/, '').trim();
}

export function resolveDownloadFileName(
  url: string,
  contentDisposition?: string | null,
  mimeType?: string | null
): string {
  if (contentDisposition && contentDisposition.trim().length > 0) {
    const extMatch = contentDisposition.match(/filename\*\s*=\s*(?:UTF-8|utf-8)?''([^;\r\n]+)/i);
    const rawExt = extMatch?.[1]?.trim().replace(/^["']|["']$/g, '');
    if (rawExt) {
      let decoded = rawExt;
      try {
        decoded = decodeURIComponent(rawExt);
      } catch {
        decoded = rawExt;
      }
      const sanitized = sanitizeDownloadFilename(decoded);
      if (sanitized.length > 0) return sanitized;
    }

    const plainMatch = contentDisposition.match(/(?:^|[;\s])filename\s*=\s*(?:"([^"\r\n]+)"|([^;\r\n]+))/i);
    const rawPlain = (plainMatch?.[1] || plainMatch?.[2] || '').trim();
    if (rawPlain) {
      let decoded = rawPlain;
      try {
        decoded = decodeURIComponent(rawPlain);
      } catch {
        decoded = rawPlain;
      }
      const sanitized = sanitizeDownloadFilename(decoded);
      if (sanitized.length > 0) return sanitized;
    }
  }

  try {
    const parsed = new URL(url);
    const seg = parsed.pathname.split('/').filter(Boolean).pop() ?? '';
    const cleaned = sanitizeDownloadFilename(decodeURIComponent(seg));
    if (cleaned.length > 0) return cleaned;
  } catch {
    // ignore URL parse error
  }
  if (mimeType?.includes('markdown')) return 'download.md';
  return 'download.bin';
}

export const BLOCKED_TRACKER_DOMAINS = [
  'google-analytics.com',
  'analytics.google.com',
  'googletagmanager.com',
  'doubleclick.net',
  'googlesyndication.com',
  'googleadservices.com',
  'connect.facebook.net',
  'hotjar.com',
  'clarity.ms',
  'fullstory.com',
  'mouseflow.com',
  'scorecardresearch.com',
  'quantserve.com',
] as const;

export function isLoopbackHost(host?: string | null): boolean {
  const clean = host?.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!clean) return false;
  return clean === 'localhost' || clean === '127.0.0.1' || clean === '::1' || clean === '10.0.2.2';
}

export function isBlockedCleartextSubresource(url?: string | null): boolean {
  if (!url || !url.trim()) return false;
  try {
    const parsed = new URL(url);
    if (parsed.protocol.toLowerCase() !== 'http:') return false;
    return !isLoopbackHost(parsed.hostname);
  } catch {
    return false;
  }
}

export function isBlockedThirdPartyTrackerHost(hostOrUrl?: string | null): boolean {
  if (!hostOrUrl || !hostOrUrl.trim()) return false;
  let host = hostOrUrl.trim().toLowerCase();
  if (host.includes('://')) {
    try {
      host = new URL(host).hostname.toLowerCase();
    } catch {
      return false;
    }
  }
  host = host.replace(/^www\./, '');
  if (!host) return false;
  return BLOCKED_TRACKER_DOMAINS.some((tracker) => host === tracker || host.endsWith(`.${tracker}`));
}

export function upgradeHttpToHttpsIfSafe(
  rawUrl: string,
  currentPageUrl?: string | null
): string | null {
  try {
    const trimmed = rawUrl.trim();
    const parsed = new URL(trimmed);
    if (parsed.protocol.toLowerCase() !== 'http:') return null;
    if (!parsed.hostname || isLoopbackHost(parsed.hostname)) return null;
    const upgraded = `https://${trimmed.slice(7)}`;
    if (currentPageUrl && currentPageUrl.toLowerCase() === upgraded.toLowerCase()) {
      return null;
    }
    return upgraded;
  } catch {
    return null;
  }
}

export function unwrapSafeGoogleRedirectUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (host !== 'google.com' || parsed.pathname.toLowerCase() !== '/url') return null;
    const candidate = (parsed.searchParams.get('q') ?? parsed.searchParams.get('url') ?? '').trim();
    if (!candidate) return null;
    const target = new URL(candidate);
    if (target.protocol.toLowerCase() === 'https:' && target.hostname) {
      return candidate;
    }
    return null;
  } catch {
    return null;
  }
}

export function evaluateOAuthCompatibility(
  config: WebViewConfig,
  rawUa: string = DEFAULT_ANDROID_WEBVIEW_UA,
  desktopMode: boolean = false
): OAuthDiagnostic {
  const effectiveUserAgent = resolveEffectiveUserAgent(config, desktopMode, rawUa);
  const hasWvFlag = containsWvFlag(effectiveUserAgent);

  let blockingReason: string | null = null;
  if (hasWvFlag) {
    blockingReason = 'Error 403: disallowed_useragent (Android "; wv" token detected by Google OAuth)';
  } else if (!config.javaScriptEnabled) {
    blockingReason = 'JavaScript is disabled; modern AI web apps and OAuth login forms cannot execute.';
  } else if (!config.domStorageEnabled) {
    blockingReason = 'DOM storage is disabled; localStorage/sessionStorage auth state cannot persist.';
  } else if (!config.acceptThirdPartyCookies) {
    blockingReason = 'Third-party cookies are blocked; cross-site OAuth session cookies will be dropped.';
  }

  return {
    canPassGoogleOAuth:
      !hasWvFlag &&
      config.javaScriptEnabled &&
      config.domStorageEnabled &&
      config.acceptThirdPartyCookies,
    canRunModernAiSpa: config.javaScriptEnabled && config.domStorageEnabled,
    canPersistAuthCookies: config.acceptThirdPartyCookies && config.domStorageEnabled,
    hasWvFlag,
    effectiveUserAgent,
    blockingReason,
  };
}

export const SHARED_OAUTH_DOMAINS = [
  'accounts.google.com',
  'google.com',
  '.google.com',
  'appleid.apple.com',
  'auth0.com',
  'login.microsoftonline.com',
] as const;

function cleanOAuthHost(domain: string): string {
  return domain
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .split('/')[0]
    .split(':')[0];
}

export function isSharedOAuthDomain(domain: string): boolean {
  const clean = cleanOAuthHost(domain);
  return (
    clean === 'google.com' ||
    clean === '.google.com' ||
    clean === 'accounts.google.com' ||
    clean === 'myaccount.google.com' ||
    clean === 'oauth.googleusercontent.com' ||
    clean === 'apis.google.com' ||
    clean === 'appleid.apple.com' ||
    clean === '.appleid.apple.com' ||
    clean === 'auth0.com' ||
    clean === '.auth0.com' ||
    clean.endsWith('.auth0.com') ||
    clean === 'login.microsoftonline.com' ||
    clean === 'login.live.com'
  );
}

export function resolveProviderCookieKey(domains: string[]): string | null {
  const primary = domains.find((d) => !isSharedOAuthDomain(d));
  if (!primary) return null;
  const host = cleanOAuthHost(primary).replace(/^\./, '');
  if (host === 'chat.openai.com' || host === 'chatgpt.com' || host.endsWith('.chatgpt.com')) {
    return 'chatgpt.com';
  }
  if (host.includes('gemini.google.com') || host.includes('aistudio.google.com')) {
    return 'gemini.google.com';
  }
  return host;
}

export function dedupeCookiePairs(cookieHeader: string): string[] {
  const deduped = new Map<string, string>();
  for (const segment of cookieHeader.split(';')) {
    const trimmed = segment.trim();
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx > 0) {
      const name = trimmed.slice(0, eqIdx).trim();
      if (name.length > 0) {
        deduped.set(name, `${name}=${trimmed.slice(eqIdx + 1)}`);
      }
    }
  }
  return Array.from(deduped.values());
}

export interface CookieSwapPlan {
  isSameProviderSwap: boolean;
  domainsToClear: string[];
  domainsToRestore: string[];
  preservedOAuthDomains: string[];
  shouldFlushBeforeLoad: boolean;
}

export function computeCookieSwapPlan(params: {
  previousTabId: string | null;
  previousDomains: string[];
  targetTabId: string;
  targetDomains: string[];
  lastSlotIdForTargetProvider?: string | null;
}): CookieSwapPlan {
  const {
    previousTabId,
    previousDomains,
    targetTabId,
    targetDomains,
    lastSlotIdForTargetProvider = null,
  } = params;
  const prevPrimary = previousDomains.filter((d) => !isSharedOAuthDomain(d));
  const nextPrimary = targetDomains.filter((d) => !isSharedOAuthDomain(d));
  const sameDomain =
    prevPrimary.length > 0 &&
    nextPrimary.length > 0 &&
    nextPrimary.some((d) =>
      prevPrimary.some((p) => cleanOAuthHost(p) === cleanOAuthHost(d))
    );
  const effectivePreviousSameProviderId =
    lastSlotIdForTargetProvider && lastSlotIdForTargetProvider.trim().length > 0
      ? lastSlotIdForTargetProvider
      : previousTabId && sameDomain
        ? previousTabId
        : null;
  const isSameProviderSwap =
    Boolean(effectivePreviousSameProviderId) && effectivePreviousSameProviderId !== targetTabId;

  if (!isSameProviderSwap) {
    return {
      isSameProviderSwap: false,
      domainsToClear: [],
      domainsToRestore: [],
      preservedOAuthDomains: [...SHARED_OAUTH_DOMAINS],
      shouldFlushBeforeLoad: true,
    };
  }

  const isGoogleSwap =
    targetDomains.some((d) =>
      ['gemini.google.com', 'aistudio.google.com'].some((g) =>
        cleanOAuthHost(d).includes(g)
      )
    ) &&
    (Boolean(lastSlotIdForTargetProvider) ||
      previousDomains.some((d) =>
        ['gemini.google.com', 'aistudio.google.com'].some((g) =>
          cleanOAuthHost(d).includes(g)
        )
      ));

  const scopedDomains = isGoogleSwap
    ? targetDomains.filter((d) => {
        const h = cleanOAuthHost(d);
        return (
          h !== 'appleid.apple.com' &&
          h !== 'auth0.com' &&
          !h.endsWith('.auth0.com') &&
          h !== 'login.microsoftonline.com' &&
          h !== 'login.live.com'
        );
      })
    : targetDomains.filter((d) => !isSharedOAuthDomain(d));

  return {
    isSameProviderSwap: true,
    domainsToClear: scopedDomains,
    domainsToRestore: scopedDomains,
    preservedOAuthDomains: isGoogleSwap
      ? ['appleid.apple.com', 'auth0.com', 'login.microsoftonline.com']
      : [...SHARED_OAUTH_DOMAINS],
    shouldFlushBeforeLoad: true,
  };
}

export function isOAuthReturnToProviderDomain(
  popupUrl: string,
  providerHomeUrl: string
): boolean {
  try {
    const parsed = new URL(popupUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    if (isSharedOAuthDomain(host)) return false;
    const providerHost = new URL(providerHomeUrl).hostname
      .toLowerCase()
      .replace(/^www\./, '');
    const matchesProvider =
      host === providerHost ||
      host.endsWith(`.${providerHost}`) ||
      (providerHost === 'chatgpt.com' &&
        (host === 'chat.openai.com' || host.endsWith('.chatgpt.com')));
    if (!matchesProvider) return false;
    const path = parsed.pathname.toLowerCase();
    const query = parsed.search.toLowerCase();
    const isIntermediateAuthStep =
      path.includes('/oauth') ||
      path.includes('/authorize') ||
      path.includes('/api/auth/callback') ||
      path.includes('/auth/login') ||
      path.endsWith('/login') ||
      (query.includes('code=') && path.includes('/callback'));
    return !isIntermediateAuthStep;
  } catch {
    return false;
  }
}

export function createTabSession(
  tabId: string,
  preset: AiPreset,
  customLabel: string,
  initialized: boolean
): TabSession {
  const cleanCookieKey = `slot_${preset.id}_${tabId.replace(/[^A-Za-z0-9_-]/g, '_')}`;
  return {
    tabId,
    presetId: preset.id,
    customLabel,
    instanceId: `wv-${tabId}`,
    cookiePartitionKey: cleanCookieKey,
    isDesktopMode: false,
    micVoiceModeActive: false,
    activeChainId: null,
    nextHopNumber: 1,
    previousHandoffBrief: null,
    activeChainSourceKey: normalizeConversationChainKey(preset.homeUrl),
    pendingChainContinuation: false,
    isInitialized: initialized,
    isPaused: false,
    isBusySummarizing: false,
    mountCount: initialized ? 1 : 0,
    reloadCount: 0,
    history: [preset.homeUrl],
    historyIndex: 0,
    title: customLabel,
    draftPrompt: '',
    attachedFileName: null,
    messages: [],
    signedInAccount: null,
    oauthError: null,
    quotaBannerReason: null,
    cooldownUntilEpochMs: null,
    connectionError: null,
    scrollY: 0,
    liveContextCharCount: 0,
    restorableDraftText: null,
  };
}

export function createInitialBrowserState(): BrowserState {
  const tabOrder: string[] = [];
  const tabs: Record<string, TabSession> = {};

  for (const preset of AI_PRESETS) {
    const tabId = `${preset.id}-1`;
    tabOrder.push(tabId);
    tabs[tabId] = createTabSession(
      tabId,
      preset,
      `${preset.label} #1`,
      tabId === 'chatgpt-1'
    );
  }

  return {
    tabOrder,
    activeTabId: 'chatgpt-1',
    activeTopicId: 'topic-a',
    topics: [
      {
        topicId: 'topic-a',
        title: 'Topic A',
        activeAccountSlotId: 'chatgpt-1',
        lastChatUrl: AI_PRESETS[0].homeUrl,
        hopCount: 1,
        activeChainId: null,
        latestHandoffBrief: null,
        rawTranscriptPath: null,
        updatedAtEpochMs: Date.now(),
      },
    ],
    lruActiveTabIds: ['chatgpt-1'],
    evictedCount: 0,
    lastEvictedNotice: null,
    layoutMode: 'bottom_bar',
    config: { ...DEFAULT_WEBVIEW_CONFIG },
    tabs,
  };
}

function applyLruActivation(
  tabs: Record<string, TabSession>,
  prevLru: string[],
  prevEvictedCount: number,
  targetTabId: string,
  protectedTabId?: string | null
): {
  nextTabs: Record<string, TabSession>;
  nextLru: string[];
  evictedCount: number;
  evictedNotice: string | null;
} {
  const target = tabs[targetTabId];
  if (!target) {
    return {
      nextTabs: tabs,
      nextLru: prevLru,
      evictedCount: prevEvictedCount,
      evictedNotice: null,
    };
  }

  const nextTabs: Record<string, TabSession> = { ...tabs };
  const wasInitialized = target.isInitialized;
  if (!wasInitialized) {
    const recoveredDraft =
      !target.draftPrompt.trim() ? loadUnsentDraftBackup(targetTabId) : null;
    nextTabs[targetTabId] = {
      ...target,
      isInitialized: true,
      isPaused: Boolean(protectedTabId && protectedTabId !== targetTabId && !target.isBusySummarizing),
      mountCount: target.mountCount + 1,
      restorableDraftText: recoveredDraft ?? target.restorableDraftText ?? null,
    };
  } else if (!protectedTabId || protectedTabId === targetTabId || target.isBusySummarizing) {
    nextTabs[targetTabId] = {
      ...target,
      isPaused: false,
    };
  }

  const nextLru = prevLru.filter((id) => id !== targetTabId && Boolean(nextTabs[id]));
  nextLru.push(targetTabId);

  let evictedCount = prevEvictedCount;
  let evictedNotice: string | null = null;

  while (nextLru.length > MAX_ACTIVE_WEBVIEWS) {
    const victimIdx = nextLru.findIndex(
      (id) => id !== targetTabId && id !== protectedTabId && !nextTabs[id]?.isBusySummarizing
    );
    const removeIdx = victimIdx >= 0 ? victimIdx : 0;
    const victimId = nextLru.splice(removeIdx, 1)[0];
    if (!victimId) break;
    const victimTab = nextTabs[victimId];
    if (victimTab && victimTab.isInitialized) {
      nextTabs[victimId] = {
        ...victimTab,
        isInitialized: false,
        isPaused: false,
        scrollY: 0,
      };
      evictedCount += 1;
      evictedNotice = `RAM Guard: evicted ${victimTab.customLabel} WebView (URL & cookies saved)`;
    }
  }

  const foregroundTabId = protectedTabId && nextTabs[protectedTabId] ? protectedTabId : targetTabId;
  for (const activeId of nextLru) {
    const slot = nextTabs[activeId];
    if (slot && slot.isInitialized) {
      nextTabs[activeId] = {
        ...slot,
        isPaused: activeId !== foregroundTabId && !slot.isBusySummarizing,
      };
    }
  }

  return { nextTabs, nextLru, evictedCount, evictedNotice };
}

export function shouldKeepWebViewActive(
  tabId: string,
  activeTabId: string | null,
  busySummarizingTabIds: ReadonlySet<string> | readonly string[]
): boolean {
  if (tabId === activeTabId) return true;
  return Array.isArray(busySummarizingTabIds)
    ? busySummarizingTabIds.includes(tabId)
    : (busySummarizingTabIds as ReadonlySet<string>).has(tabId);
}

export function setTabBusySummarizing(
  state: BrowserState,
  tabId: string,
  busy: boolean
): BrowserState {
  const target = state.tabs[tabId];
  if (!target) return state;
  return {
    ...state,
    tabs: {
      ...state.tabs,
      [tabId]: {
        ...target,
        isBusySummarizing: busy,
        isPaused: busy ? false : tabId !== state.activeTabId && target.isInitialized,
      },
    },
  };
}

export function touchLruPoolForBackgroundTab(
  state: BrowserState,
  backgroundTabId: string,
  protectedTabId: string
): BrowserState {
  if (!state.tabs[backgroundTabId]) return state;
  const { nextTabs, nextLru, evictedCount, evictedNotice } = applyLruActivation(
    state.tabs,
    state.lruActiveTabIds,
    state.evictedCount,
    backgroundTabId,
    protectedTabId
  );
  return {
    ...state,
    tabs: nextTabs,
    lruActiveTabIds: nextLru,
    evictedCount,
    lastEvictedNotice: evictedNotice ?? state.lastEvictedNotice,
  };
}

export function serializeBrowserSession(state: BrowserState): string {
  return JSON.stringify(state);
}

export function parsePersistedBrowserSession(rawJson: string): BrowserState | null {
  try {
    const parsed = JSON.parse(rawJson) as Partial<BrowserState>;
    if (!parsed || !Array.isArray(parsed.tabOrder) || !parsed.tabs) return null;

    const validOrder: string[] = [];
    const validTabs: Record<string, TabSession> = {};

    for (const tabId of parsed.tabOrder) {
      const rawTab = parsed.tabs[tabId];
      if (!rawTab) continue;
      const preset = AI_PRESETS.find((p) => p.id === rawTab.presetId);
      if (!preset) continue;
      validOrder.push(tabId);
      validTabs[tabId] = {
        ...createTabSession(
          tabId,
          preset,
          rawTab.customLabel || preset.label,
          tabId === parsed.activeTabId
        ),
        ...rawTab,
        tabId,
        presetId: preset.id,
        isInitialized: tabId === parsed.activeTabId,
        isPaused: false,
        isBusySummarizing: false,
        mountCount: tabId === parsed.activeTabId ? 1 : 0,
        reloadCount: 0,
        history:
          Array.isArray(rawTab.history) && rawTab.history.length > 0
            ? rawTab.history
            : [preset.homeUrl],
        historyIndex:
          typeof rawTab.historyIndex === 'number'
            ? Math.max(0, rawTab.historyIndex)
            : 0,
        isDesktopMode: Boolean(rawTab.isDesktopMode),
        micVoiceModeActive: false,
        activeChainId: rawTab.activeChainId ?? null,
        nextHopNumber:
          typeof rawTab.nextHopNumber === 'number' && rawTab.nextHopNumber >= 1
            ? rawTab.nextHopNumber
            : 1,
        previousHandoffBrief: rawTab.previousHandoffBrief ?? null,
        activeChainSourceKey:
          rawTab.activeChainSourceKey ??
          normalizeConversationChainKey(
            (Array.isArray(rawTab.history) && rawTab.history.length > 0
              ? rawTab.history[
                  typeof rawTab.historyIndex === 'number' ? Math.max(0, rawTab.historyIndex) : 0
                ]
              : preset.homeUrl) ?? preset.homeUrl
          ),
        pendingChainContinuation: Boolean(rawTab.pendingChainContinuation),
        cooldownUntilEpochMs:
          typeof rawTab.cooldownUntilEpochMs === 'number' &&
          rawTab.cooldownUntilEpochMs > 0
            ? rawTab.cooldownUntilEpochMs
            : null,
        connectionError: null,
        liveContextCharCount: Array.isArray(rawTab.messages)
          ? rawTab.messages.reduce(
              (sum, m) =>
                sum +
                (m.text?.length ?? 0) +
                (m.codeBlocks?.reduce((c, b) => c + (b.code?.length ?? 0), 0) ?? 0),
              0
            )
          : 0,
        restorableDraftText:
          !(rawTab.draftPrompt ?? '').trim() ? loadUnsentDraftBackup(tabId) : null,
      };
    }

    if (validOrder.length === 0) return null;
    const activeTabId = validTabs[parsed.activeTabId ?? '']
      ? (parsed.activeTabId as string)
      : validOrder[0];

    const fallbackTopic: TopicWorkspace = {
      topicId: 'topic-a',
      title: 'Topic A',
      activeAccountSlotId: activeTabId,
      lastChatUrl: getCurrentTabUrl(validTabs[activeTabId]),
      hopCount: validTabs[activeTabId].nextHopNumber,
      activeChainId: validTabs[activeTabId].activeChainId,
      latestHandoffBrief: validTabs[activeTabId].previousHandoffBrief,
      rawTranscriptPath: null,
      updatedAtEpochMs: Date.now(),
    };

    const topics: TopicWorkspace[] =
      Array.isArray(parsed.topics) && parsed.topics.length > 0
        ? parsed.topics.map((t) => ({
            topicId: t.topicId || 'topic-a',
            title: t.title || 'Topic A',
            activeAccountSlotId: validTabs[t.activeAccountSlotId]
              ? t.activeAccountSlotId
              : activeTabId,
            lastChatUrl: t.lastChatUrl || getPreset(validTabs[activeTabId].presetId).homeUrl,
            hopCount: typeof t.hopCount === 'number' && t.hopCount >= 1 ? t.hopCount : 1,
            activeChainId: t.activeChainId ?? null,
            latestHandoffBrief: t.latestHandoffBrief ?? null,
            rawTranscriptPath: t.rawTranscriptPath ?? null,
            updatedAtEpochMs:
              typeof t.updatedAtEpochMs === 'number' ? t.updatedAtEpochMs : Date.now(),
          }))
        : [fallbackTopic];

    const activeTopicId = topics.some((t) => t.topicId === parsed.activeTopicId)
      ? (parsed.activeTopicId as string)
      : topics[0].topicId;

    return {
      tabOrder: validOrder,
      activeTabId,
      activeTopicId,
      topics,
      lruActiveTabIds: [activeTabId],
      evictedCount: 0,
      lastEvictedNotice: null,
      layoutMode: parsed.layoutMode === 'top_tabs' ? 'top_tabs' : 'bottom_bar',
      config: {
        ...DEFAULT_WEBVIEW_CONFIG,
        ...(parsed.config ?? {}),
      },
      tabs: validTabs,
    };
  } catch {
    return null;
  }
}

export function loadPersistedBrowserSession(): BrowserState {
  if (typeof window === 'undefined') return createInitialBrowserState();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY_SESSION_STATE);
    if (!raw) return createInitialBrowserState();
    return parsePersistedBrowserSession(raw) ?? createInitialBrowserState();
  } catch {
    return createInitialBrowserState();
  }
}

export function persistBrowserSession(state: BrowserState): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      STORAGE_KEY_SESSION_STATE,
      serializeBrowserSession(state)
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function getPreset(id: AiPresetId): AiPreset {
  return AI_PRESETS.find((p) => p.id === id) ?? AI_PRESETS[0];
}

export function getCurrentTabUrl(tab: TabSession): string {
  return tab.history[tab.historyIndex] ?? getPreset(tab.presetId).homeUrl;
}

export function extractHost(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

export function getActiveTopicWorkspace(state: BrowserState): TopicWorkspace {
  return state.topics.find((t) => t.topicId === state.activeTopicId) ?? state.topics[0];
}

function updateActiveTopicFields(
  topics: TopicWorkspace[],
  activeTopicId: string,
  patch: Partial<TopicWorkspace>
): TopicWorkspace[] {
  return topics.map((t) =>
    t.topicId === activeTopicId
      ? {
          ...t,
          ...patch,
          updatedAtEpochMs: Date.now(),
        }
      : t
  );
}

export function createTopicWorkspace(
  state: BrowserState,
  rawTitle: string,
  initialSlotId?: string
): { nextState: BrowserState; createdTopicId: string } {
  const activeTab = state.tabs[state.activeTabId];
  const slotId =
    initialSlotId && state.tabs[initialSlotId] ? initialSlotId : state.activeTabId;
  const targetSlot = state.tabs[slotId] ?? activeTab;
  const preset = getPreset(targetSlot.presetId);
  const cleanTitle = rawTitle.trim() || `Topic ${String.fromCharCode(65 + state.topics.length)}`;
  let suffix = state.topics.length + 1;
  let candidateTopicId = `topic-${suffix}`;
  while (state.topics.some((t) => t.topicId === candidateTopicId)) {
    suffix += 1;
    candidateTopicId = `topic-${suffix}`;
  }

  // Save outgoing active topic state first
  const savedTopics = activeTab
    ? updateActiveTopicFields(state.topics, state.activeTopicId, {
        activeAccountSlotId: activeTab.tabId,
        lastChatUrl: getCurrentTabUrl(activeTab),
        hopCount: activeTab.nextHopNumber,
        activeChainId: activeTab.activeChainId,
        latestHandoffBrief: activeTab.previousHandoffBrief,
      })
    : state.topics;

  const newTopic: TopicWorkspace = {
    topicId: candidateTopicId,
    title: cleanTitle,
    activeAccountSlotId: slotId,
    lastChatUrl: preset.homeUrl,
    hopCount: 1,
    activeChainId: null,
    latestHandoffBrief: null,
    rawTranscriptPath: null,
    updatedAtEpochMs: Date.now(),
  };

  // Reset slot URL to fresh preset home for the newly created topic
  const resetTabs: Record<string, TabSession> = {
    ...state.tabs,
    [slotId]: {
      ...targetSlot,
      history: [...targetSlot.history.slice(0, targetSlot.historyIndex + 1), preset.homeUrl],
      historyIndex: targetSlot.history.slice(0, targetSlot.historyIndex + 1).length,
      title: `${targetSlot.customLabel} · ${cleanTitle}`,
      messages: [],
      draftPrompt: '',
      activeChainId: null,
      nextHopNumber: 1,
      previousHandoffBrief: null,
      activeChainSourceKey: normalizeConversationChainKey(preset.homeUrl),
      pendingChainContinuation: false,
      liveContextCharCount: 0,
      restorableDraftText: null,
    },
  };

  const { nextTabs, nextLru, evictedCount, evictedNotice } = applyLruActivation(
    resetTabs,
    state.lruActiveTabIds,
    state.evictedCount,
    slotId
  );

  return {
    createdTopicId: candidateTopicId,
    nextState: {
      ...state,
      activeTopicId: candidateTopicId,
      activeTabId: slotId,
      topics: [...savedTopics, newTopic],
      tabs: nextTabs,
      lruActiveTabIds: nextLru,
      evictedCount,
      lastEvictedNotice: evictedNotice ?? state.lastEvictedNotice,
    },
  };
}

export function switchTopicWorkspace(
  state: BrowserState,
  targetTopicId: string
): BrowserState {
  if (targetTopicId === state.activeTopicId) return state;
  const targetTopic = state.topics.find((t) => t.topicId === targetTopicId);
  if (!targetTopic) return state;

  const outgoingTab = state.tabs[state.activeTabId];
  const savedTopics = outgoingTab
    ? updateActiveTopicFields(state.topics, state.activeTopicId, {
        activeAccountSlotId: outgoingTab.tabId,
        lastChatUrl: getCurrentTabUrl(outgoingTab),
        hopCount: outgoingTab.nextHopNumber,
        activeChainId: outgoingTab.activeChainId,
        latestHandoffBrief: outgoingTab.previousHandoffBrief,
      })
    : state.topics;

  const resolvedSlotId = state.tabs[targetTopic.activeAccountSlotId]
    ? targetTopic.activeAccountSlotId
    : state.activeTabId;
  const targetSlot = state.tabs[resolvedSlotId];
  if (!targetSlot) return state;

  const currentUrl = getCurrentTabUrl(targetSlot);
  const targetUrl = targetTopic.lastChatUrl || getPreset(targetSlot.presetId).homeUrl;
  const nextHistory =
    currentUrl !== targetUrl
      ? [...targetSlot.history.slice(0, targetSlot.historyIndex + 1), targetUrl]
      : targetSlot.history;

  const preparedTabs: Record<string, TabSession> = {
    ...state.tabs,
    [resolvedSlotId]: {
      ...targetSlot,
      history: nextHistory,
      historyIndex: nextHistory.length - 1,
      activeChainId: targetTopic.activeChainId,
      nextHopNumber: targetTopic.hopCount,
      previousHandoffBrief: targetTopic.latestHandoffBrief,
      activeChainSourceKey: normalizeConversationChainKey(targetUrl),
      pendingChainContinuation: false,
    },
  };

  const { nextTabs, nextLru, evictedCount, evictedNotice } = applyLruActivation(
    preparedTabs,
    state.lruActiveTabIds,
    state.evictedCount,
    resolvedSlotId
  );

  return {
    ...state,
    activeTopicId: targetTopicId,
    activeTabId: resolvedSlotId,
    topics: savedTopics,
    tabs: nextTabs,
    lruActiveTabIds: nextLru,
    evictedCount,
    lastEvictedNotice: evictedNotice ?? state.lastEvictedNotice,
  };
}

export function syncActiveTopicOnTransfer(
  state: BrowserState,
  params: {
    targetTabId: string;
    targetUrl: string;
    chainId: string;
    hopCount: number;
    latestHandoffBrief: string;
    rawTranscriptPath: string;
  }
): BrowserState {
  return {
    ...state,
    topics: updateActiveTopicFields(state.topics, state.activeTopicId, {
      activeAccountSlotId: params.targetTabId,
      lastChatUrl: params.targetUrl,
      activeChainId: params.chainId,
      hopCount: params.hopCount,
      latestHandoffBrief: params.latestHandoffBrief,
      rawTranscriptPath: params.rawTranscriptPath,
    }),
  };
}

export function addAccountTab(
  state: BrowserState,
  presetId: AiPresetId,
  rawCustomLabel?: string
): { nextState: BrowserState; addedTabId: string } {
  const preset = getPreset(presetId);
  const existingForProvider = state.tabOrder.filter(
    (id) => state.tabs[id]?.presetId === presetId
  ).length;
  let nextNum = existingForProvider + 1;
  let candidateId = `${presetId}-${nextNum}`;
  while (state.tabs[candidateId]) {
    nextNum += 1;
    candidateId = `${presetId}-${nextNum}`;
  }
  const cleanLabel = rawCustomLabel?.trim() || `${preset.label} #${nextNum}`;
  const newTab = createTabSession(candidateId, preset, cleanLabel, false);

  const combinedTabs = {
    ...state.tabs,
    [candidateId]: newTab,
  };

  const { nextTabs, nextLru, evictedCount, evictedNotice } = applyLruActivation(
    combinedTabs,
    state.lruActiveTabIds,
    state.evictedCount,
    candidateId
  );

  return {
    addedTabId: candidateId,
    nextState: {
      ...state,
      tabOrder: [...state.tabOrder, candidateId],
      activeTabId: candidateId,
      topics: updateActiveTopicFields(state.topics, state.activeTopicId, {
        activeAccountSlotId: candidateId,
        lastChatUrl: preset.homeUrl,
      }),
      tabs: nextTabs,
      lruActiveTabIds: nextLru,
      evictedCount,
      lastEvictedNotice: evictedNotice ?? state.lastEvictedNotice,
    },
  };
}

export function removeAccountTab(
  state: BrowserState,
  tabId: string
): BrowserState {
  if (state.tabOrder.length <= 1 || !state.tabs[tabId]) return state;
  const nextOrder = state.tabOrder.filter((id) => id !== tabId);
  const rawTabs = { ...state.tabs };
  delete rawTabs[tabId];

  const nextActiveId =
    state.activeTabId === tabId ? nextOrder[0] : state.activeTabId;
  const { nextTabs, nextLru, evictedCount, evictedNotice } = applyLruActivation(
    rawTabs,
    state.lruActiveTabIds.filter((id) => id !== tabId),
    state.evictedCount,
    nextActiveId
  );

  return {
    ...state,
    tabOrder: nextOrder,
    activeTabId: nextActiveId,
    tabs: nextTabs,
    lruActiveTabIds: nextLru,
    evictedCount,
    lastEvictedNotice: evictedNotice ?? state.lastEvictedNotice,
  };
}

export function selectBrowserTab(
  state: BrowserState,
  targetTabId: string
): BrowserState {
  const existing = state.tabs[targetTabId];
  if (!existing) return state;

  const { nextTabs, nextLru, evictedCount, evictedNotice } = applyLruActivation(
    state.tabs,
    state.lruActiveTabIds,
    state.evictedCount,
    targetTabId
  );

  return {
    ...state,
    activeTabId: targetTabId,
    topics: updateActiveTopicFields(state.topics, state.activeTopicId, {
      activeAccountSlotId: targetTabId,
      lastChatUrl: getCurrentTabUrl(nextTabs[targetTabId]),
    }),
    tabs: nextTabs,
    lruActiveTabIds: nextLru,
    evictedCount,
    lastEvictedNotice: evictedNotice ?? state.lastEvictedNotice,
  };
}

export function toggleTabDesktopMode(
  state: BrowserState,
  tabId: string
): BrowserState {
  const tab = state.tabs[tabId];
  if (!tab) return state;
  return {
    ...state,
    tabs: {
      ...state.tabs,
      [tabId]: {
        ...tab,
        isDesktopMode: !tab.isDesktopMode,
        reloadCount: tab.reloadCount + 1,
      },
    },
  };
}

export function toggleTabMicVoiceMode(
  state: BrowserState,
  tabId: string
): BrowserState {
  const tab = state.tabs[tabId];
  if (!tab) return state;
  return {
    ...state,
    tabs: {
      ...state.tabs,
      [tabId]: {
        ...tab,
        micVoiceModeActive: !tab.micVoiceModeActive,
      },
    },
  };
}

export function assignRelayChainToTab(
  state: BrowserState,
  targetTabId: string,
  chainId: string,
  nextHopNumber: number,
  previousHandoffBrief: string
): BrowserState {
  const tab = state.tabs[targetTabId];
  if (!tab) return state;
  return {
    ...state,
    tabs: {
      ...state.tabs,
      [targetTabId]: {
        ...tab,
        activeChainId: chainId,
        nextHopNumber,
        previousHandoffBrief,
        activeChainSourceKey: normalizeConversationChainKey(getCurrentTabUrl(tab)),
        pendingChainContinuation: true,
      },
    },
  };
}

export function toggleNavLayout(state: BrowserState): BrowserState {
  return {
    ...state,
    layoutMode: state.layoutMode === 'bottom_bar' ? 'top_tabs' : 'bottom_bar',
  };
}

export function updateWebViewConfig(
  state: BrowserState,
  patch: Partial<WebViewConfig>
): BrowserState {
  return {
    ...state,
    config: {
      ...state.config,
      ...patch,
    },
  };
}

export function getDraftBackupStorageKey(tabId: string): string {
  return `__multiai_draft_backup_${tabId}`;
}

export function saveUnsentDraftBackup(tabId: string, draftPrompt: string): void {
  if (typeof window === 'undefined') return;
  try {
    const key = getDraftBackupStorageKey(tabId);
    if (draftPrompt.trim().length > 0) {
      window.localStorage.setItem(key, draftPrompt);
    } else {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function loadUnsentDraftBackup(tabId: string): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(getDraftBackupStorageKey(tabId));
    return raw && raw.trim().length > 0 ? raw : null;
  } catch {
    return null;
  }
}

export function clearUnsentDraftBackup(tabId: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(getDraftBackupStorageKey(tabId));
  } catch {
    // Ignore storage quota errors
  }
}

export function getLiveContextUsage(
  charCount: number,
  thresholdChars: number = 25_000
): { label: string; isAmberWarning: boolean; ratio: number } {
  const safeChars = Math.max(0, Math.round(charCount));
  const safeThreshold = Math.max(1_000, Math.round(thresholdChars));
  const ratio = safeChars / safeThreshold;
  return {
    label: `${Math.floor(safeChars / 1_000)}k / ${Math.floor(safeThreshold / 1_000)}k`,
    isAmberWarning: ratio >= 0.75,
    ratio,
  };
}

export function computeTabChatCharacterCount(tab: TabSession): number {
  return tab.messages.reduce(
    (sum, m) =>
      sum + m.text.length + (m.codeBlocks?.reduce((c, b) => c + b.code.length, 0) ?? 0),
    0
  );
}

export function findNextAvailableSameProviderSlot(
  state: BrowserState,
  sourceTabId: string,
  nowMs: number = Date.now()
): TabSession | null {
  const sourceTab = state.tabs[sourceTabId];
  if (!sourceTab) return null;
  for (const candidateId of state.tabOrder) {
    if (candidateId === sourceTabId) continue;
    const candidate = state.tabs[candidateId];
    if (!candidate) continue;
    if (candidate.presetId !== sourceTab.presetId) continue;
    if (candidate.cooldownUntilEpochMs && candidate.cooldownUntilEpochMs > nowMs) {
      continue;
    }
    return candidate;
  }
  return null;
}

export function updateTabDraft(
  state: BrowserState,
  tabId: string,
  draftPrompt: string
): BrowserState {
  const tab = state.tabs[tabId];
  if (!tab) return state;
  saveUnsentDraftBackup(tabId, draftPrompt);
  return {
    ...state,
    tabs: {
      ...state.tabs,
      [tabId]: {
        ...tab,
        draftPrompt,
      },
    },
  };
}

export function restoreTabDraft(
  state: BrowserState,
  tabId: string
): BrowserState {
  const tab = state.tabs[tabId];
  if (!tab || !tab.restorableDraftText) return state;
  saveUnsentDraftBackup(tabId, tab.restorableDraftText);
  return {
    ...state,
    tabs: {
      ...state.tabs,
      [tabId]: {
        ...tab,
        draftPrompt: tab.restorableDraftText,
        restorableDraftText: null,
      },
    },
  };
}

export function dismissTabDraftBackup(
  state: BrowserState,
  tabId: string
): BrowserState {
  const tab = state.tabs[tabId];
  if (!tab) return state;
  clearUnsentDraftBackup(tabId);
  return {
    ...state,
    tabs: {
      ...state.tabs,
      [tabId]: {
        ...tab,
        restorableDraftText: null,
      },
    },
  };
}

export function updateTabLiveContextCharCount(
  state: BrowserState,
  tabId: string,
  charCount: number
): BrowserState {
  const tab = state.tabs[tabId];
  if (!tab) return state;
  const normalized = Math.max(0, Math.round(charCount));
  if (tab.liveContextCharCount === normalized) return state;
  return {
    ...state,
    tabs: {
      ...state.tabs,
      [tabId]: {
        ...tab,
        liveContextCharCount: normalized,
      },
    },
  };
}

export function updateTabScroll(
  state: BrowserState,
  tabId: string,
  scrollY: number
): BrowserState {
  const tab = state.tabs[tabId];
  if (!tab) return state;
  return {
    ...state,
    tabs: {
      ...state.tabs,
      [tabId]: {
        ...tab,
        scrollY: Math.max(0, Math.round(scrollY)),
      },
    },
  };
}

export function navigateTab(
  state: BrowserState,
  tabId: string,
  url: string,
  title?: string
): BrowserState {
  const tab = state.tabs[tabId];
  if (!tab) return state;
  const currentUrl = getCurrentTabUrl(tab);
  const priorKey = tab.activeChainSourceKey ?? normalizeConversationChainKey(currentUrl);
  const nextKey = normalizeConversationChainKey(url);
  const preserveContinuation =
    tab.pendingChainContinuation &&
    priorKey.endsWith('/__fresh__') &&
    !nextKey.endsWith('/__fresh__');
  const shouldKeepChain = Boolean(
    tab.activeChainId && (priorKey === nextKey || preserveContinuation)
  );
  const truncatedHistory = tab.history.slice(0, tab.historyIndex + 1);
  const nextHistory = [...truncatedHistory, url];
  const activeTopic = getActiveTopicWorkspace(state);
  return {
    ...state,
    topics:
      activeTopic.activeAccountSlotId === tabId
        ? updateActiveTopicFields(state.topics, state.activeTopicId, {
            lastChatUrl: url,
            ...(shouldKeepChain
              ? {}
              : {
                  activeChainId: null,
                  hopCount: 1,
                  latestHandoffBrief: null,
                }),
          })
        : state.topics,
    tabs: {
      ...state.tabs,
      [tabId]: {
        ...tab,
        history: nextHistory,
        historyIndex: nextHistory.length - 1,
        title: title ?? tab.title,
        activeChainId: shouldKeepChain ? tab.activeChainId : null,
        nextHopNumber: shouldKeepChain ? tab.nextHopNumber : 1,
        previousHandoffBrief: shouldKeepChain ? tab.previousHandoffBrief : null,
        activeChainSourceKey: nextKey,
        pendingChainContinuation:
          shouldKeepChain && tab.pendingChainContinuation && nextKey.endsWith('/__fresh__'),
        oauthError: null,
        connectionError: null,
      },
    },
  };
}

export function goBackTab(state: BrowserState, tabId: string): BrowserState {
  const tab = state.tabs[tabId];
  if (!tab || tab.historyIndex <= 0) return state;
  return {
    ...state,
    tabs: {
      ...state.tabs,
      [tabId]: {
        ...tab,
        historyIndex: tab.historyIndex - 1,
        oauthError: null,
        connectionError: null,
      },
    },
  };
}

export function goForwardTab(state: BrowserState, tabId: string): BrowserState {
  const tab = state.tabs[tabId];
  if (!tab || tab.historyIndex >= tab.history.length - 1) return state;
  return {
    ...state,
    tabs: {
      ...state.tabs,
      [tabId]: {
        ...tab,
        historyIndex: tab.historyIndex + 1,
        oauthError: null,
        connectionError: null,
      },
    },
  };
}

export function reloadTab(state: BrowserState, tabId: string): BrowserState {
  const tab = state.tabs[tabId];
  if (!tab) return state;
  const draftToSave = tab.draftPrompt.trim() ? tab.draftPrompt : loadUnsentDraftBackup(tabId);
  if (draftToSave) {
    saveUnsentDraftBackup(tabId, draftToSave);
  }
  return {
    ...state,
    tabs: {
      ...state.tabs,
      [tabId]: {
        ...tab,
        reloadCount: tab.reloadCount + 1,
        draftPrompt: '',
        restorableDraftText: draftToSave,
        oauthError: null,
        connectionError: null,
      },
    },
  };
}

export function resetTabHome(state: BrowserState, tabId: string): BrowserState {
  const tab = state.tabs[tabId];
  if (!tab) return state;
  const preset = getPreset(tab.presetId);
  const nextHistory = [...tab.history.slice(0, tab.historyIndex + 1), preset.homeUrl];
  return {
    ...state,
    tabs: {
      ...state.tabs,
      [tabId]: {
        ...tab,
        history: nextHistory,
        historyIndex: nextHistory.length - 1,
        title: tab.customLabel,
        activeChainId: null,
        nextHopNumber: 1,
        previousHandoffBrief: null,
        activeChainSourceKey: normalizeConversationChainKey(preset.homeUrl),
        pendingChainContinuation: false,
        oauthError: null,
        connectionError: null,
      },
    },
  };
}

function buildSampleCodeSnippet(presetId: AiPresetId): CodeBlockSnippet {
  switch (presetId) {
    case 'chatgpt':
      return {
        language: 'kotlin',
        code: `webView.evaluateJavascript(script) { rawJson ->\n    val transcript = TranscriptExtractor.parseEvaluateJavascriptResult(rawJson, ...)\n}`,
      };
    case 'claude':
      return {
        language: 'kotlin',
        code: `sessionIsolationManager.switchActiveAccountSlot(prevId, prevDomains, targetTabId, nextDomains)`,
      };
    case 'gemini':
      return {
        language: 'kotlin',
        code: `@Entity(tableName = "chat_transcripts")\ndata class ChatTranscriptEntity(val chainId: String, val hopNumber: Int)`,
      };
    case 'deepseek':
      return {
        language: 'kotlin',
        code: `CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true)`,
      };
  }
}

export function sendTabMessage(
  state: BrowserState,
  tabId: string,
  rawText: string
): BrowserState {
  const text = rawText.trim();
  if (!text) return state;

  const tab = state.tabs[tabId];
  if (!tab || !state.config.javaScriptEnabled) {
    return state;
  }
  const preset = getPreset(tab.presetId);

  const userMsg: ChatMessage = {
    id: `${tabId}-u-${tab.messages.length + 1}`,
    role: 'user',
    text,
  };

  const assistantMsg: ChatMessage = {
    id: `${tabId}-a-${tab.messages.length + 2}`,
    role: 'assistant',
    text: `${tab.customLabel} (${tab.cookiePartitionKey}) received${tab.attachedFileName ? ` [with attached ${tab.attachedFileName}]` : ''} "${text.slice(0, 140)}${text.length > 140 ? '…' : ''}". Here is the corresponding Kotlin snippet:`,
    codeBlocks: [buildSampleCodeSnippet(tab.presetId)],
  };

  const currentUrl = getCurrentTabUrl(tab);
  const chatSlugUrl =
    currentUrl === preset.homeUrl || currentUrl === preset.freshChatUrl
      ? `${preset.homeUrl}/c/${tab.messages.length + 1}`
      : currentUrl;

  const priorKey = tab.activeChainSourceKey ?? normalizeConversationChainKey(currentUrl);
  const nextKey = normalizeConversationChainKey(chatSlugUrl);
  const preserveContinuation =
    tab.pendingChainContinuation &&
    priorKey.endsWith('/__fresh__') &&
    !nextKey.endsWith('/__fresh__');
  const shouldKeepChain = Boolean(
    tab.activeChainId && (priorKey === nextKey || preserveContinuation)
  );

  const nextHistory =
    chatSlugUrl !== currentUrl
      ? [...tab.history.slice(0, tab.historyIndex + 1), chatSlugUrl]
      : tab.history;

  const nextMessages = [...tab.messages, userMsg, assistantMsg];
  clearUnsentDraftBackup(tabId);
  return {
    ...state,
    tabs: {
      ...state.tabs,
      [tabId]: {
        ...tab,
        draftPrompt: '',
        restorableDraftText: null,
        attachedFileName: null,
        messages: nextMessages,
        liveContextCharCount: nextMessages.reduce(
          (sum, m) =>
            sum + m.text.length + (m.codeBlocks?.reduce((c, b) => c + b.code.length, 0) ?? 0),
          0
        ),
        history: nextHistory,
        historyIndex: nextHistory.length - 1,
        title: `${tab.customLabel} · Active Chat`,
        activeChainId: shouldKeepChain ? tab.activeChainId : null,
        nextHopNumber: shouldKeepChain ? tab.nextHopNumber : 1,
        previousHandoffBrief: shouldKeepChain ? tab.previousHandoffBrief : null,
        activeChainSourceKey: nextKey,
        pendingChainContinuation: false,
      },
    },
  };
}

export function attachFileToTab(
  state: BrowserState,
  tabId: string,
  fileName: string | null
): BrowserState {
  const tab = state.tabs[tabId];
  if (!tab) return state;
  return {
    ...state,
    tabs: {
      ...state.tabs,
      [tabId]: {
        ...tab,
        attachedFileName: fileName,
      },
    },
  };
}

export function startFreshChatTab(
  state: BrowserState,
  tabId: string
): BrowserState {
  const tab = state.tabs[tabId];
  if (!tab) return state;
  const preset = getPreset(tab.presetId);
  const nextHistory = [...tab.history.slice(0, tab.historyIndex + 1), preset.freshChatUrl];
  clearUnsentDraftBackup(tabId);
  return {
    ...state,
    activeTabId: tabId,
    tabs: {
      ...state.tabs,
      [tabId]: {
        ...tab,
        isInitialized: true,
        mountCount: tab.isInitialized ? tab.mountCount : tab.mountCount + 1,
        history: nextHistory,
        historyIndex: nextHistory.length - 1,
        title: `${tab.customLabel} · New Chat`,
        messages: [],
        draftPrompt: '',
        restorableDraftText: null,
        liveContextCharCount: 0,
        attachedFileName: null,
        activeChainId: null,
        nextHopNumber: 1,
        previousHandoffBrief: null,
        activeChainSourceKey: normalizeConversationChainKey(preset.freshChatUrl),
        pendingChainContinuation: false,
        oauthError: null,
      },
    },
  };
}

export function triggerGoogleOAuthFlow(
  state: BrowserState,
  tabId: string,
  customEmail?: string
): BrowserState {
  const tab = state.tabs[tabId];
  if (!tab) return state;
  const preset = getPreset(tab.presetId);
  const diagnostic = evaluateOAuthCompatibility(state.config, DEFAULT_ANDROID_WEBVIEW_UA, tab.isDesktopMode);

  if (!diagnostic.canPassGoogleOAuth) {
    const errorUrl = 'https://accounts.google.com/v3/signin/rejected?error=disallowed_useragent';
    const nextHistory = [...tab.history.slice(0, tab.historyIndex + 1), errorUrl];
    return {
      ...state,
      tabs: {
        ...state.tabs,
        [tabId]: {
          ...tab,
          history: nextHistory,
          historyIndex: nextHistory.length - 1,
          title: 'Sign in - Google Accounts',
          oauthError: diagnostic.blockingReason,
        },
      },
    };
  }

  const cleanSlug = tab.tabId.replace(/[^a-z0-9]/gi, '').toLowerCase();
  const resolvedEmail =
    customEmail?.trim() ||
    (tab.tabId.endsWith('-1') ? `dev+${cleanSlug}@work.com` : `alt+${cleanSlug}@personal.com`);

  const nextHistory = [...tab.history.slice(0, tab.historyIndex + 1), preset.homeUrl];
  return {
    ...state,
    tabs: {
      ...state.tabs,
      [tabId]: {
        ...tab,
        history: nextHistory,
        historyIndex: nextHistory.length - 1,
        title: tab.customLabel,
        signedInAccount: resolvedEmail,
        oauthError: null,
      },
    },
  };
}

export function injectSimulatedQuotaBanner(
  state: BrowserState,
  tabId: string,
  bannerText: string = "You've reached your limit for this model. Please try again later."
): BrowserState {
  const tab = state.tabs[tabId];
  if (!tab) return state;
  return {
    ...state,
    tabs: {
      ...state.tabs,
      [tabId]: {
        ...tab,
        quotaBannerReason: bannerText,
      },
    },
  };
}

export function clearSimulatedQuotaBanner(
  state: BrowserState,
  tabId: string
): BrowserState {
  const tab = state.tabs[tabId];
  if (!tab) return state;
  return {
    ...state,
    tabs: {
      ...state.tabs,
      [tabId]: {
        ...tab,
        quotaBannerReason: null,
      },
    },
  };
}

export function injectSimulatedLongChatMessages(
  state: BrowserState,
  tabId: string,
  minTargetChars: number = 26_000
): BrowserState {
  const tab = state.tabs[tabId];
  if (!tab) return state;
  const preset = getPreset(tab.presetId);
  const currentTotal = tab.messages.reduce(
    (sum, m) =>
      sum + m.text.length + (m.codeBlocks?.reduce((c, b) => c + b.code.length, 0) ?? 0),
    0
  );
  const needed = Math.max(2_000, minTargetChars - currentTotal + 1_200);
  const blockLine =
    'fun verifyPersistentTabState(tabId: String, pool: WebViewPool) { /* preserves DOM & cookies without reload */ }\n';
  const repeatedCode = blockLine.repeat(Math.ceil(needed / blockLine.length));

  const userMsg: ChatMessage = {
    id: `${tabId}-u-long-${tab.messages.length + 1}`,
    role: 'user',
    text: `Generate the complete multi-module Kotlin state audit log for ${tab.customLabel} (${preset.label}) exceeding 25k characters so we can test long-chat summarization.`,
  };
  const assistantMsg: ChatMessage = {
    id: `${tabId}-a-long-${tab.messages.length + 2}`,
    role: 'assistant',
    text: `Here is the extended ${tab.customLabel} engineering session trace (${repeatedCode.length.toLocaleString()} chars):`,
    codeBlocks: [{ language: 'kotlin', code: repeatedCode }],
  };

  const nextMessages = [...tab.messages, userMsg, assistantMsg];
  return {
    ...state,
    tabs: {
      ...state.tabs,
      [tabId]: {
        ...tab,
        messages: nextMessages,
        liveContextCharCount: nextMessages.reduce(
          (sum, m) =>
            sum + m.text.length + (m.codeBlocks?.reduce((c, b) => c + b.code.length, 0) ?? 0),
          0
        ),
        title: `${tab.customLabel} · Long Session`,
      },
    },
  };
}

export function markTabCooldown(
  state: BrowserState,
  tabId: string,
  durationMs: number = FIVE_HOURS_MS,
  nowMs: number = Date.now()
): BrowserState {
  const tab = state.tabs[tabId];
  if (!tab) return state;
  return {
    ...state,
    tabs: {
      ...state.tabs,
      [tabId]: {
        ...tab,
        cooldownUntilEpochMs: nowMs + durationMs,
      },
    },
  };
}

export function clearTabCooldown(
  state: BrowserState,
  tabId: string
): BrowserState {
  const tab = state.tabs[tabId];
  if (!tab) return state;
  return {
    ...state,
    tabs: {
      ...state.tabs,
      [tabId]: {
        ...tab,
        cooldownUntilEpochMs: null,
      },
    },
  };
}

export function setTabConnectionError(
  state: BrowserState,
  tabId: string,
  error: WebViewErrorState
): BrowserState {
  const tab = state.tabs[tabId];
  if (!tab) return state;
  return {
    ...state,
    tabs: {
      ...state.tabs,
      [tabId]: {
        ...tab,
        connectionError: error,
      },
    },
  };
}

export function clearTabConnectionError(
  state: BrowserState,
  tabId: string
): BrowserState {
  const tab = state.tabs[tabId];
  if (!tab) return state;
  return {
    ...state,
    tabs: {
      ...state.tabs,
      [tabId]: {
        ...tab,
        connectionError: null,
      },
    },
  };
}
