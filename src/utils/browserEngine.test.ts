import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  AI_PRESETS,
  DEFAULT_ANDROID_WEBVIEW_UA,
  DEFAULT_WEBVIEW_HEADERS,
  DESKTOP_CHROME_UA,
  FIVE_HOURS_MS,
  MAX_ACTIVE_WEBVIEWS,
  addAccountTab,
  assignRelayChainToTab,
  attachFileToTab,
  clearTabCooldown,
  clearUnsentDraftBackup,
  computeCookieSwapPlan,
  computeTabChatCharacterCount,
  containsWvFlag,
  createInitialBrowserState,
  createTopicWorkspace,
  dedupeCookiePairs,
  dismissTabDraftBackup,
  evaluateOAuthCompatibility,
  findNextAvailableSameProviderSlot,
  formatCooldownRemaining,
  getActiveTopicWorkspace,
  getCurrentTabUrl,
  getDraftBackupStorageKey,
  getLiveContextUsage,
  goBackTab,
  goForwardTab,
  injectSimulatedLongChatMessages,
  isBlockedCleartextSubresource,
  isBlockedThirdPartyTrackerHost,
  isOAuthReturnToProviderDomain,
  isSharedOAuthDomain,
  loadUnsentDraftBackup,
  markTabCooldown,
  navigateTab,
  normalizeConversationChainKey,
  parsePersistedBrowserSession,
  reloadTab,
  removeAccountTab,
  resetTabHome,
  resolveDownloadFileName,
  resolveEffectiveUserAgent,
  resolveProviderCookieKey,
  restoreTabDraft,
  sanitizeUserAgentToChromeMobile,
  saveUnsentDraftBackup,
  selectBrowserTab,
  sendTabMessage,
  serializeBrowserSession,
  setTabBusySummarizing,
  setTabConnectionError,
  shouldKeepWebViewActive,
  startFreshChatTab,
  switchTopicWorkspace,
  syncActiveTopicOnTransfer,
  toggleNavLayout,
  toggleTabDesktopMode,
  toggleTabMicVoiceMode,
  touchLruPoolForBackgroundTab,
  triggerGoogleOAuthFlow,
  unwrapSafeGoogleRedirectUrl,
  updateTabDraft,
  updateTabLiveContextCharCount,
  updateWebViewConfig,
  upgradeHttpToHttpsIfSafe,
} from './browserEngine';
import {
  DEFAULT_QUOTA_TRIGGERS,
  DEEP_SCROLL_HYDRATION_CONFIG,
  LONG_CHAT_STEP_INCREMENT_CHARS,
  SINGLEFILE_INTERSECTION_HOOK_SCRIPT,
  buildChatMarkdownDownloadFilename,
  buildScrollUpHydrationScript,
  buildTimestampFilename,
  evaluateLongChatThreshold,
  evaluateQuotaCandidates,
  extractTranscriptFromDomContainer,
  formatTranscriptMarkdown,
  matchQuotaPattern,
  parseChatGptConversationJson,
  parseClaudeConversationJson,
  parseDeepSeekHistoryJson,
  parseScraperConfigJson,
  resolveScraperProfile,
  splitMarkdownIntoSegments,
  tryFetchSessionApiTranscript,
} from './transcriptExtractor';
import {
  DEFAULT_COMPRESSION_SETTINGS,
  HANDOFF_SECTION_HEADERS,
  QUICK_PROVIDER_PRESETS,
  ZERO_INFO_LOSS_SYSTEM_PROMPT,
  buildCombinedChainInput,
  buildHandoffFilename,
  buildWebTabSummarizerPrompt,
  compressTranscriptWithSettings,
  estimateTokenCount,
  evaluateWebTabResponseCompletion,
  formatWebTabDiagnosticSummary,
  hasFiveSectionHeadings,
  isEchoedSentPrompt,
  isLoopbackUrl,
  normalizeSectionHeadings,
  sanitizeCompressionSettings,
  sanitizeTranscriptNoise,
  splitMarkdownIntoChunks,
  testExternalApiConnection,
  validateAndRepairExternalSummary,
  wrapWithSafeCodeFence,
} from './compressionEngine';
import {
  RAW_MD_AUTO_SUGGEST_CHAR_LIMIT,
  attachMarkdownFileToDomContainer,
  buildRawFileProviderUri,
  buildTransferPrompt,
  injectPromptIntoDomContainer,
  isCompatibleFileInput,
  isFileChooserCompatibleWithMarkdown,
  isPromptInputReadyInDom,
  isStrictQuotaProvider,
  shouldDefaultAttachRawMd,
  stripExternalLinks,
} from './handoffInjector';
import { buildZipBytes } from './zipBuilder';

test('preset registry contains the exact 4 requested AI URLs', () => {
  const map = Object.fromEntries(AI_PRESETS.map((p) => [p.id, p.homeUrl]));
  assert.deepEqual(map, {
    chatgpt: 'https://chatgpt.com',
    claude: 'https://claude.ai',
    gemini: 'https://gemini.google.com',
    deepseek: 'https://chat.deepseek.com',
  });
});

test('User-Agent sanitizer strips wv flag and switches between Mobile and Desktop Chrome UA', () => {
  assert.equal(containsWvFlag(DEFAULT_ANDROID_WEBVIEW_UA), true);
  const cleaned = sanitizeUserAgentToChromeMobile(DEFAULT_ANDROID_WEBVIEW_UA, true);
  assert.equal(containsWvFlag(cleaned), false);
  assert.equal(cleaned.includes('Version/4.0'), false);
  assert.equal(cleaned.includes('Chrome/131.0.6778.104 Mobile Safari/537.36'), true);

  const desktopUa = resolveEffectiveUserAgent(
    createInitialBrowserState().config,
    true,
    DEFAULT_ANDROID_WEBVIEW_UA
  );
  assert.equal(desktopUa, DESKTOP_CHROME_UA);
  assert.equal(containsWvFlag(desktopUa), false);
  assert.ok(desktopUa.includes('X11; Linux x86_64'));
});

test('OAuth compatibility fails with disallowed_useragent if wv flag is kept', () => {
  const initial = createInitialBrowserState();
  const withWv = updateWebViewConfig(initial, { stripWvFlag: false });
  const diag = evaluateOAuthCompatibility(withWv.config);
  assert.equal(diag.canPassGoogleOAuth, false);
  assert.equal(diag.hasWvFlag, true);
  assert.ok(diag.blockingReason?.includes('disallowed_useragent'));

  const failedSignIn = triggerGoogleOAuthFlow(withWv, 'chatgpt-1');
  assert.ok(failedSignIn.tabs['chatgpt-1'].oauthError?.includes('disallowed_useragent'));
  assert.equal(failedSignIn.tabs['chatgpt-1'].signedInAccount, null);
});

test('multi-account profile slots isolate cookie partitions, signed-in accounts, and chat state across same provider', () => {
  let state = createInitialBrowserState();
  state = triggerGoogleOAuthFlow(state, 'claude-1', 'alice@work.com');
  assert.equal(state.tabs['claude-1'].signedInAccount, 'alice@work.com');

  const added = addAccountTab(state, 'claude', 'Claude #2 (Personal)');
  state = added.nextState;
  assert.equal(added.addedTabId, 'claude-2');
  assert.equal(state.activeTabId, 'claude-2');
  assert.notEqual(
    state.tabs['claude-1'].cookiePartitionKey,
    state.tabs['claude-2'].cookiePartitionKey
  );
  assert.equal(state.tabs['claude-2'].signedInAccount, null);

  state = triggerGoogleOAuthFlow(state, 'claude-2', 'bob@personal.com');
  assert.equal(state.tabs['claude-2'].signedInAccount, 'bob@personal.com');
  assert.equal(state.tabs['claude-1'].signedInAccount, 'alice@work.com');

  // Toggle Desktop UA and mic voice mode only on claude-2
  state = toggleTabDesktopMode(state, 'claude-2');
  state = toggleTabMicVoiceMode(state, 'claude-2');
  assert.equal(state.tabs['claude-2'].isDesktopMode, true);
  assert.equal(state.tabs['claude-2'].micVoiceModeActive, true);
  assert.equal(state.tabs['claude-1'].isDesktopMode, false);

  // Removing claude-2 switches back safely and keeps at least one tab
  state = removeAccountTab(state, 'claude-2');
  assert.equal(state.tabs['claude-2'], undefined);
  assert.equal(state.tabs['claude-1'].signedInAccount, 'alice@work.com');
});

test('DataStore-mirrored session serialization persists open tabs, custom labels, last URLs, Desktop UA, and relay chain state', () => {
  let state = createInitialBrowserState();
  const added = addAccountTab(state, 'claude', 'Claude #2 (Work)');
  state = added.nextState;
  state = navigateTab(state, 'claude-2', 'https://claude.ai/chat/hop-session-42', 'Claude Hop');
  state = toggleTabDesktopMode(state, 'claude-2');
  state = assignRelayChainToTab(state, 'claude-2', 'chain_100', 2, '## 1. Core Objective\nBuild relay');
  state = toggleNavLayout(state);

  const raw = serializeBrowserSession(state);
  const restored = parsePersistedBrowserSession(raw);
  assert.ok(restored);
  assert.equal(restored.activeTabId, 'claude-2');
  assert.equal(restored.layoutMode, 'top_tabs');
  assert.equal(restored.tabOrder.includes('claude-2'), true);
  assert.equal(restored.tabs['claude-2'].customLabel, 'Claude #2 (Work)');
  assert.equal(
    getCurrentTabUrl(restored.tabs['claude-2']),
    'https://claude.ai/chat/hop-session-42'
  );
  assert.equal(restored.tabs['claude-2'].isDesktopMode, true);
  assert.equal(restored.tabs['claude-2'].activeChainId, 'chain_100');
  assert.equal(restored.tabs['claude-2'].nextHopNumber, 2);
  assert.ok(restored.tabs['claude-2'].previousHandoffBrief?.includes('Build relay'));
});

test('switching tabs persists active chats, drafts, and mount count with zero reloads', () => {
  let state = createInitialBrowserState();
  state = updateTabDraft(state, 'chatgpt-1', 'Unsent prompt draft');
  state = sendTabMessage(state, 'chatgpt-1', 'Hello from ChatGPT tab');
  state = updateTabDraft(state, 'chatgpt-1', 'Follow-up draft');

  state = selectBrowserTab(state, 'claude-1');
  assert.equal(state.activeTabId, 'claude-1');
  assert.equal(state.tabs['claude-1'].isInitialized, true);
  assert.equal(state.tabs['claude-1'].mountCount, 1);
  assert.equal(state.tabs['claude-1'].reloadCount, 0);

  state = sendTabMessage(state, 'claude-1', 'Review Kotlin WebViewPool');

  state = selectBrowserTab(state, 'chatgpt-1');
  assert.equal(state.activeTabId, 'chatgpt-1');
  assert.equal(state.tabs['chatgpt-1'].mountCount, 1);
  assert.equal(state.tabs['chatgpt-1'].reloadCount, 0);
  assert.equal(state.tabs['chatgpt-1'].draftPrompt, 'Follow-up draft');
  assert.equal(state.tabs['chatgpt-1'].messages.length, 2);

  state = reloadTab(state, 'chatgpt-1');
  assert.equal(state.tabs['chatgpt-1'].reloadCount, 1);
  assert.equal(state.tabs['claude-1'].reloadCount, 0);
});

test('per-tab Back and Forward history work independently across tabs', () => {
  let state = createInitialBrowserState();
  state = navigateTab(state, 'gemini-1', 'https://gemini.google.com/app/abc123', 'Gemini Chat');
  assert.equal(getCurrentTabUrl(state.tabs['gemini-1']), 'https://gemini.google.com/app/abc123');

  state = goBackTab(state, 'gemini-1');
  assert.equal(getCurrentTabUrl(state.tabs['gemini-1']), 'https://gemini.google.com');

  state = goForwardTab(state, 'gemini-1');
  assert.equal(getCurrentTabUrl(state.tabs['gemini-1']), 'https://gemini.google.com/app/abc123');
});

test('multi-hop relay chain merges previous handoff brief with new transcript turns losslessly', async () => {
  const hop1Brief = [
    '## 1. Core Objective & Current Goal',
    '- Build persistent Kotlin WebViewPool.kt and SessionIsolationManager.kt',
    '',
    '## 2. Locked Decisions & Constraints',
    '- Must preserve CookieManager partitioning across slots.',
    '',
    '## 3. Exact Technical State (Code, File Paths, Variables, APIs)',
    '- Referenced files, classes, & URLs: `SessionIsolationManager.kt`, `WebViewPool.kt`',
    '',
    '## 4. Unresolved Bugs / Edge Cases',
    '- Verify blob: URL download bridge on Android 10+.',
    '',
    '## 5. Immediate Next Action',
    'Continue on Claude #2.',
  ].join('\n');

  const hop2Transcript = `## User\n\nAdd SessionStateRepository.kt for DataStore persistence.\n\n---\n\n## Claude #2\n\n\`\`\`kotlin\nclass SessionStateRepository(context: Context)\n\`\`\``;

  const combined = buildCombinedChainInput({
    markdown: hop2Transcript,
    previousHandoffBrief: hop1Brief,
    chainId: 'chain_alpha',
    hopNumber: 2,
  });
  assert.ok(combined.includes('PREVIOUS HANDOFF BRIEF (CHAIN chain_alpha · HOP 1)'));
  assert.ok(combined.includes('NEW CONVERSATION TURNS (HOP 2)'));

  let receivedPrompt = '';
  const res = await compressTranscriptWithSettings({
    markdown: hop2Transcript,
    providerLabel: 'Claude #2',
    sourceUrl: 'https://claude.ai/chat/2',
    settings: DEFAULT_COMPRESSION_SETTINGS,
    previousHandoffBrief: hop1Brief,
    chainId: 'chain_alpha',
    hopNumber: 2,
    webTabSummarize: async (_tabId, promptText) => {
      receivedPrompt = promptText;
      return [
        '## 1. Core Objective & Current Goal',
        'Hop #2: Continue building persistent browser.',
        '## 2. Locked Decisions & Constraints',
        'Must preserve CookieManager partitioning across slots.',
        '## 3. Exact Technical State (Code, File Paths, Variables, APIs)',
        'SessionIsolationManager.kt, SessionStateRepository.kt',
        '## 4. Unresolved Bugs / Edge Cases',
        'Verify blob: URL download bridge on Android 10+.',
        '## 5. Immediate Next Action',
        'Wire DataStore flow in MainActivity.',
      ].join('\n\n');
    },
  });

  assert.equal(res.compressionMode, 'web-tab-summarizer');
  assert.ok(receivedPrompt.includes('SessionIsolationManager.kt'));
  assert.ok(receivedPrompt.includes('SessionStateRepository.kt'));
  assert.ok(res.handoffBriefText.includes('SessionIsolationManager.kt'));
  assert.ok(res.handoffBriefText.includes('SessionStateRepository.kt'));
  assert.ok(res.handoffBriefText.includes('Verify blob: URL download bridge'));
});

test('scraper_profiles.json parses all 4 AI providers with quotaTriggers, inputSelectors, and fileInputSelector', () => {
  const jsonPath = path.resolve(process.cwd(), 'app/src/main/assets/scraper_profiles.json');
  const raw = fs.readFileSync(jsonPath, 'utf-8');
  const config = parseScraperConfigJson(raw);
  assert.equal(config.profiles.length, 4);

  const chatgpt = resolveScraperProfile(config, 'chatgpt', 'https://chatgpt.com');
  const claude = resolveScraperProfile(config, 'claude', 'https://claude.ai');
  const gemini = resolveScraperProfile(config, 'gemini', 'https://gemini.google.com');
  const deepseek = resolveScraperProfile(config, 'deepseek', 'https://chat.deepseek.com');

  assert.ok(chatgpt.inputSelectors.includes('#prompt-textarea'));
  assert.ok(claude.inputSelectors.includes("div.ProseMirror[contenteditable='true']"));
  assert.ok(gemini.inputSelectors.includes("rich-textarea div[contenteditable='true']"));
  assert.ok(deepseek.inputSelectors.includes('textarea#chat-input'));
  assert.equal(claude.fileInputSelector, "input[type='file']");

  assert.ok(gemini.quotaTriggers.textPatterns.includes("You've reached your limit"));
  assert.ok(deepseek.quotaTriggers.bannerSelectors.length >= 2);
});

test('quota detector ignores chat message prose and enforces cooldown window', () => {
  assert.equal(
    matchQuotaPattern('Error: Message cap reached for GPT-4o', DEFAULT_QUOTA_TRIGGERS.textPatterns),
    'Message cap reached'
  );

  const chatDiscussion = evaluateQuotaCandidates({
    candidates: [
      {
        text: "Let's discuss why 'You've reached your limit' and 'quota exceeded' happen.",
        isInsideChatMessage: true,
        matchesBannerSelector: false,
      },
    ],
    triggers: DEFAULT_QUOTA_TRIGGERS,
    nowMs: 100_000,
    lastTriggeredAtMs: 0,
  });
  assert.equal(chatDiscussion.triggered, false);

  const firstAlert = evaluateQuotaCandidates({
    candidates: [
      {
        text: "You've reached your limit. Please try again later.",
        isInsideChatMessage: false,
        matchesBannerSelector: true,
      },
    ],
    triggers: DEFAULT_QUOTA_TRIGGERS,
    nowMs: 100_000,
    lastTriggeredAtMs: 0,
  });
  assert.equal(firstAlert.triggered, true);
  assert.equal(firstAlert.reason, "You've reached your limit");

  const withinCooldown = evaluateQuotaCandidates({
    candidates: [
      {
        text: 'Too many requests',
        isInsideChatMessage: false,
        matchesBannerSelector: true,
      },
    ],
    triggers: DEFAULT_QUOTA_TRIGGERS,
    nowMs: 110_000,
    lastTriggeredAtMs: 100_000,
  });
  assert.equal(withinCooldown.triggered, false);
});

test('transcriptExtractor formats chronological messages and triple-backtick code blocks', () => {
  const ts = Date.UTC(2026, 10, 24, 17, 14, 44);
  const fileName = buildTimestampFilename(ts);
  assert.match(fileName, /^chat_transcript_\d{8}_\d{6}\.md$/);

  const md = formatTranscriptMarkdown({
    providerLabel: 'DeepSeek',
    sourceUrl: 'https://chat.deepseek.com/a/chat/s/1',
    pageTitle: 'DeepSeek Session',
    timestampMs: ts,
    messages: [
      {
        role: 'user',
        segments: [{ type: 'text', language: '', content: 'Show Room entity syntax.' }],
      },
      {
        role: 'assistant',
        segments: [
          { type: 'text', language: '', content: 'Use @Entity as follows:' },
          {
            type: 'code',
            language: 'kotlin',
            content: '@Entity(tableName = "chat_transcripts")\ndata class ChatTranscriptEntity(val id: Long)',
          },
        ],
      },
    ],
  });

  assert.ok(
    md.includes(
      '> **Note:** Messages are listed in chronological order starting with the user\'s opening prompt (Turn 1 = User, Turn 2 = AI, etc., unless consecutive messages were sent).'
    )
  );
  assert.ok(md.includes('### Turn 1'));
  assert.ok(md.includes('### Turn 2'));
  assert.ok(md.includes('```kotlin\n@Entity(tableName = "chat_transcripts")'));
  assert.ok(md.indexOf('### Turn 1') < md.indexOf('### Turn 2'));
});

test('compressionEngine enforces strict 5-section Zero-Information-Loss prompt and map-reduce chunking', async () => {
  for (const heading of HANDOFF_SECTION_HEADERS) {
    assert.ok(ZERO_INFO_LOSS_SYSTEM_PROMPT.includes(heading), `Missing heading: ${heading}`);
  }

  const ts = Date.UTC(2026, 10, 24, 17, 14, 44);
  assert.match(buildHandoffFilename(ts), /^handoff_brief_\d{8}_\d{6}\.txt$/);

  const longTranscript = Array.from({ length: 6 }, (_, i) =>
    `## User\n\nStep ${i}: implement CompressionService.kt and ChatTranscriptEntity.kt\n\n---\n\n## ChatGPT\n\n\`\`\`kotlin\nval chunk${i} = "preserved_symbol_${i}"\n\`\`\``
  ).join('\n---\n');

  const chunks = splitMarkdownIntoChunks(longTranscript, 500);
  assert.ok(chunks.length > 1, 'Expected transcript to split into multiple chunks');

  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    fetchCalls += 1;
    const body = JSON.parse(String(init?.body ?? '{}')) as {
      messages?: Array<{ content?: string }>;
    };
    const userMsg = body.messages?.[1]?.content ?? '';
    const isReducePhase = userMsg.includes('Synthesize the following chronological chunk extractions');
    const content = isReducePhase
      ? [
          '## 1. Core Objective & Current Goal',
          'Implement CompressionService.kt and ChatTranscriptEntity.kt.',
          '## 2. Locked Decisions & Constraints',
          'Keep strict 5-section output.',
          '## 3. Exact Technical State (Code, File Paths, Variables, APIs)',
          'CompressionService.kt, ChatTranscriptEntity.kt',
          '## 4. Unresolved Bugs / Edge Cases',
          'None.',
          '## 5. Immediate Next Action',
          'Verify Room DAO tests.',
        ].join('\n\n')
      : 'Chunk notes: CompressionService.kt and ChatTranscriptEntity.kt';
    return new Response(JSON.stringify({ choices: [{ message: { content } }] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    const result = await compressTranscriptWithSettings({
      markdown: longTranscript,
      providerLabel: 'ChatGPT',
      sourceUrl: 'https://chatgpt.com',
      settings: {
        ...DEFAULT_COMPRESSION_SETTINGS,
        summarizationMode: 'external_api',
        apiKey: 'sk-test-map-reduce',
        chunkSizeChars: 500,
      },
    });

    assert.equal(result.compressionMode, 'live-api');
    assert.equal(result.usedMapReduce, true);
    assert.equal(result.chunkCount, chunks.length);
    assert.equal(fetchCalls, chunks.length + 1);
    for (const heading of HANDOFF_SECTION_HEADERS) {
      assert.ok(result.handoffBriefText.includes(heading), `Brief missing ${heading}`);
    }
    assert.ok(result.handoffBriefText.includes('CompressionService.kt'));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('startFreshChatTab and attachFileToTab update target tab history and file attachments cleanly', () => {
  let state = createInitialBrowserState();
  state = startFreshChatTab(state, 'claude-1');
  assert.equal(state.activeTabId, 'claude-1');
  assert.equal(getCurrentTabUrl(state.tabs['claude-1']), 'https://claude.ai/new');
  assert.equal(state.tabs['claude-1'].mountCount, 1);

  state = attachFileToTab(state, 'claude-1', 'chat_transcript_20261124_120000.md');
  assert.equal(state.tabs['claude-1'].attachedFileName, 'chat_transcript_20261124_120000.md');

  state = sendTabMessage(state, 'claude-1', 'Continue from brief');
  assert.equal(state.tabs['claude-1'].attachedFileName, null);
  assert.ok(state.tabs['claude-1'].messages[1].text.includes('chat_transcript_20261124_120000.md'));
});

test('handoffInjector builds wrapper prompt, FileProvider URI, and dispatches input/change/keyup events without submit', () => {
  const uri = buildRawFileProviderUri('/data/user/0/com.multiai.browser/files/transcripts/chat_transcript_20261124_120000.md');
  assert.equal(
    uri,
    'content://com.multiai.browser.fileprovider/transcripts/chat_transcript_20261124_120000.md'
  );

  const briefOnly = buildTransferPrompt({
    handoffBriefContent: '## 1. Core Objective & Current Goal\nPort browser.',
    sourceProviderLabel: 'ChatGPT',
    rawTranscriptFileName: 'chat_transcript_20261124_120000.md',
    attachRawMd: false,
  });
  assert.ok(briefOnly.includes('Brief-Only Mode'));
  assert.equal(briefOnly.includes('chat_transcript_20261124_120000.md'), false);

  const wrapped = buildTransferPrompt({
    handoffBriefContent: '## 1. Core Objective & Current Goal\nPort browser.',
    sourceProviderLabel: 'ChatGPT',
    rawTranscriptFileName: 'chat_transcript_20261124_120000.md',
    attachRawMd: true,
  });
  assert.ok(wrapped.includes('transferred from ChatGPT'));
  assert.ok(wrapped.includes('chat_transcript_20261124_120000.md'));
  assert.ok(wrapped.includes('## 1. Core Objective & Current Goal'));

  const jsonPath = path.resolve(process.cwd(), 'app/src/main/assets/scraper_profiles.json');
  const config = parseScraperConfigJson(fs.readFileSync(jsonPath, 'utf-8'));
  const claudeProfile = resolveScraperProfile(config, 'claude');

  const dispatchedEvents: string[] = [];
  const fakeProseMirror = {
    tagName: 'DIV',
    textContent: '',
    disabled: false,
    dispatchEvent(evt: Event) {
      dispatchedEvents.push(evt.type);
      return true;
    },
  };
  const fakeContainer = {
    ownerDocument: null,
    querySelector(selector: string) {
      return selector === "div.ProseMirror[contenteditable='true']"
        ? fakeProseMirror
        : null;
    },
  } as unknown as Element;

  assert.equal(isPromptInputReadyInDom(fakeContainer, claudeProfile), true);
  const res = injectPromptIntoDomContainer({
    container: fakeContainer,
    profile: claudeProfile,
    promptText: wrapped,
  });

  assert.equal(res.injected, true);
  assert.equal(res.matchedSelector, "div.ProseMirror[contenteditable='true']");
  assert.equal(fakeProseMirror.textContent, wrapped);
  assert.deepEqual(dispatchedEvents, ['input', 'change', 'keyup']);
});

test('longChatThreshold watcher parses 25k default, triggers once over threshold, and respects cooldown', () => {
  const jsonPath = path.resolve(process.cwd(), 'app/src/main/assets/scraper_profiles.json');
  const config = parseScraperConfigJson(fs.readFileSync(jsonPath, 'utf-8'));
  for (const profile of config.profiles) {
    assert.equal(profile.quotaTriggers.longChatThresholdChars, 25_000);
  }

  const below = evaluateLongChatThreshold({
    charCount: 12_400,
    thresholdChars: 25_000,
    nowMs: 100_000,
    lastTriggeredAtMs: 0,
    cooldownMs: 30_000,
  });
  assert.equal(below.triggered, false);

  const above = evaluateLongChatThreshold({
    charCount: 26_150,
    thresholdChars: 25_000,
    nowMs: 100_000,
    lastTriggeredAtMs: 0,
    cooldownMs: 30_000,
  });
  assert.equal(above.triggered, true);
  assert.equal(above.charCount, 26_150);

  const initial = createInitialBrowserState();
  const longState = injectSimulatedLongChatMessages(initial, 'chatgpt-1', 26_000);
  const totalSimulatedChars = longState.tabs['chatgpt-1'].messages.reduce(
    (sum, m) =>
      sum + m.text.length + (m.codeBlocks?.reduce((c, b) => c + b.code.length, 0) ?? 0),
    0
  );
  assert.ok(totalSimulatedChars >= 26_000);
});

test('zipBuilder produces valid PKZIP binary signatures', () => {
  const bytes = buildZipBytes([
    { path: 'settings.gradle.kts', content: 'rootProject.name = "MultiAiBrowser"\n' },
    { path: 'app/src/main/MainActivity.kt', content: 'class MainActivity {}' },
  ]);
  assert.equal(bytes[0], 0x50);
  assert.equal(bytes[1], 0x4b);
  assert.equal(bytes[2], 0x03);
  assert.equal(bytes[3], 0x04);
  assert.ok(bytes.length > 100);
});

test('Topic Workspaces decouple topics from account slots, restore URLs/slots on switch, and sync on transfer', () => {
  let state = createInitialBrowserState();
  assert.equal(getActiveTopicWorkspace(state).title, 'Topic A');

  // Topic A works on chatgpt-1 with a specific URL
  state = navigateTab(state, 'chatgpt-1', 'https://chatgpt.com/c/topic-a-thread', 'Topic A Chat');

  // Create Topic B on claude-1
  const created = createTopicWorkspace(state, 'Topic B', 'claude-1');
  state = created.nextState;
  assert.equal(state.activeTopicId, created.createdTopicId);
  assert.equal(state.activeTabId, 'claude-1');
  state = navigateTab(state, 'claude-1', 'https://claude.ai/chat/topic-b-thread', 'Topic B Chat');

  // Switch back to Topic A -> restores chatgpt-1 and Topic A URL
  state = switchTopicWorkspace(state, 'topic-a');
  assert.equal(state.activeTopicId, 'topic-a');
  assert.equal(state.activeTabId, 'chatgpt-1');
  assert.equal(getCurrentTabUrl(state.tabs['chatgpt-1']), 'https://chatgpt.com/c/topic-a-thread');

  // Transfer Topic A to gemini-1 Hop #2 -> Topic A records new activeAccountSlotId, hopCount, and URL
  state = selectBrowserTab(state, 'gemini-1');
  state = startFreshChatTab(state, 'gemini-1');
  state = assignRelayChainToTab(
    state,
    'gemini-1',
    'chain_topic_a',
    2,
    '## 1. Core Objective & Current Goal\n- Topic A brief'
  );
  state = syncActiveTopicOnTransfer(state, {
    targetTabId: 'gemini-1',
    targetUrl: getCurrentTabUrl(state.tabs['gemini-1']),
    chainId: 'chain_topic_a',
    hopCount: 2,
    latestHandoffBrief: '## 1. Core Objective & Current Goal\n- Topic A brief',
    rawTranscriptPath: '/data/user/0/com.multiai.browser/files/transcripts/chat_a.md',
  });

  // Switch to Topic B, then back to Topic A -> lands on gemini-1 Hop #2
  state = switchTopicWorkspace(state, created.createdTopicId);
  assert.equal(state.activeTabId, 'claude-1');
  assert.equal(getCurrentTabUrl(state.tabs['claude-1']), 'https://claude.ai/chat/topic-b-thread');

  state = switchTopicWorkspace(state, 'topic-a');
  assert.equal(state.activeTabId, 'gemini-1');
  assert.equal(getActiveTopicWorkspace(state).hopCount, 2);
  assert.equal(getActiveTopicWorkspace(state).activeAccountSlotId, 'gemini-1');

  // Persistence round-trip preserves all topic workspaces
  const restored = parsePersistedBrowserSession(serializeBrowserSession(state));
  assert.ok(restored);
  assert.equal(restored.topics.length, 2);
  assert.equal(restored.topics[0].hopCount, 2);
  assert.equal(restored.topics[0].activeAccountSlotId, 'gemini-1');
});

test('Real-AI Summarizer defaults to Cookie-Safe Web-Tab AI and rejects empty/malformed responses without local fallback', async () => {
  assert.equal(DEFAULT_COMPRESSION_SETTINGS.summarizationMode, 'web_tab');
  assert.equal(DEFAULT_COMPRESSION_SETTINGS.summarizerTabId, 'deepseek-1');
  assert.equal(DEFAULT_COMPRESSION_SETTINGS.baseUrl, 'https://api.kilo.ai/api/gateway');
  assert.equal(DEFAULT_COMPRESSION_SETTINGS.modelName, 'kilo/auto');

  const multiTurnTranscript = [
    '## User\n\nPrompt 1: inspect TopicEntity.kt\n\n---\n\n## Claude\n\nAssistant 1 early reply',
    '## User\n\nPrompt 2: verify WebViewPool.kt\n\n---\n\n## Claude\n\n```kotlin\nconst val MAX_ACTIVE_WEBVIEWS = 2\n```',
  ].join('\n---\n');

  let calledTabId = '';
  let capturedPrompt = '';
  const validWebTabRes = await compressTranscriptWithSettings({
    markdown: multiTurnTranscript,
    providerLabel: 'Claude #1',
    sourceUrl: 'https://claude.ai/chat/99',
    settings: DEFAULT_COMPRESSION_SETTINGS,
    webTabSummarize: async (tabId, promptText) => {
      calledTabId = tabId;
      capturedPrompt = promptText;
      return [
        '## 1. Core Objective & Current Goal',
        'Inspect TopicEntity.kt and WebViewPool.kt.',
        '## 2. Locked Decisions & Constraints',
        'Preserve MAX_ACTIVE_WEBVIEWS = 2.',
        '## 3. Exact Technical State (Code, File Paths, Variables, APIs)',
        'TopicEntity.kt, WebViewPool.kt',
        '## 4. Unresolved Bugs / Edge Cases',
        'None.',
        '## 5. Immediate Next Action',
        'Verify persistence.',
      ].join('\n\n');
    },
  });

  assert.equal(calledTabId, 'deepseek-1');
  assert.ok(capturedPrompt.includes('TopicEntity.kt'));
  assert.equal(validWebTabRes.compressionMode, 'web-tab-summarizer');
  assert.ok(validWebTabRes.handoffBriefText.includes('### Verbatim Tail Window'));
  assert.ok(validWebTabRes.handoffBriefText.includes('const val MAX_ACTIVE_WEBVIEWS = 2'));

  // Empty response or missing delegate throws explicit error instead of faking a local brief
  await assert.rejects(
    () =>
      compressTranscriptWithSettings({
        markdown: multiTurnTranscript,
        providerLabel: 'Claude #1',
        sourceUrl: 'https://claude.ai/chat/99',
        settings: DEFAULT_COMPRESSION_SETTINGS,
        webTabSummarize: async () => '   ',
      }),
    /empty response/i
  );

  await assert.rejects(
    () =>
      compressTranscriptWithSettings({
        markdown: multiTurnTranscript,
        providerLabel: 'Claude #1',
        sourceUrl: 'https://claude.ai/chat/99',
        settings: DEFAULT_COMPRESSION_SETTINGS,
        webTabSummarize: async () => 'Unstructured reply without the 5 headings',
      }),
    /5 required handoff sections/i
  );
});

test('LRU WebView Pool caps active WebViews at 2, preserves evicted URL & auth, and restores seamlessly', () => {
  assert.equal(MAX_ACTIVE_WEBVIEWS, 2);
  let state = createInitialBrowserState();
  assert.deepEqual(state.lruActiveTabIds, ['chatgpt-1']);

  // Sign in & navigate chatgpt-1
  state = triggerGoogleOAuthFlow(state, 'chatgpt-1', 'user1@example.com');
  state = navigateTab(state, 'chatgpt-1', 'https://chatgpt.com/c/persisted-1', 'Persisted 1');

  // Switch to claude-1 -> pool has 2 active WebViews
  state = selectBrowserTab(state, 'claude-1');
  assert.deepEqual(state.lruActiveTabIds, ['chatgpt-1', 'claude-1']);
  assert.equal(state.tabs['chatgpt-1'].isInitialized, true);
  assert.equal(state.tabs['claude-1'].isInitialized, true);
  assert.equal(state.evictedCount, 0);

  // Switch to gemini-1 (3rd slot) -> oldest (chatgpt-1) is evicted from RAM while URL & auth stay intact
  state = selectBrowserTab(state, 'gemini-1');
  assert.equal(state.lruActiveTabIds.length, 2);
  assert.deepEqual(state.lruActiveTabIds, ['claude-1', 'gemini-1']);
  assert.equal(state.tabs['chatgpt-1'].isInitialized, false);
  assert.equal(state.evictedCount, 1);
  assert.equal(getCurrentTabUrl(state.tabs['chatgpt-1']), 'https://chatgpt.com/c/persisted-1');
  assert.equal(state.tabs['chatgpt-1'].signedInAccount, 'user1@example.com');

  // Background Web-Tab touch protects active source tab (gemini-1) and caps pool at 2
  state = touchLruPoolForBackgroundTab(state, 'deepseek-1', 'gemini-1');
  assert.equal(state.lruActiveTabIds.length, 2);
  assert.ok(state.lruActiveTabIds.includes('gemini-1'));
  assert.ok(state.lruActiveTabIds.includes('deepseek-1'));
  assert.equal(state.tabs['claude-1'].isInitialized, false);

  // Switch back to chatgpt-1 -> re-initializes cleanly at saved URL & auth partition
  state = selectBrowserTab(state, 'chatgpt-1');
  assert.equal(state.tabs['chatgpt-1'].isInitialized, true);
  assert.equal(state.tabs['chatgpt-1'].mountCount, 2);
  assert.equal(getCurrentTabUrl(state.tabs['chatgpt-1']), 'https://chatgpt.com/c/persisted-1');
  assert.equal(state.tabs['chatgpt-1'].signedInAccount, 'user1@example.com');
});

test('Quota-aware transfer toggle defaults OFF for strict-quota Claude and only auto-suggests ON under 12k chars', () => {
  assert.equal(RAW_MD_AUTO_SUGGEST_CHAR_LIMIT, 12_000);
  assert.equal(isStrictQuotaProvider('claude'), true);
  assert.equal(isStrictQuotaProvider('gemini'), false);

  // Strict-quota providers like Claude ALWAYS default OFF even on short transcripts
  assert.equal(shouldDefaultAttachRawMd(4_200, true), false);
  assert.equal(shouldDefaultAttachRawMd(18_000, true), false);

  // Non-strict targets auto-suggest ON only when < 12,000 chars
  assert.equal(shouldDefaultAttachRawMd(4_200, false), true);
  assert.equal(shouldDefaultAttachRawMd(11_999, false), true);
  assert.equal(shouldDefaultAttachRawMd(12_000, false), false);
  assert.equal(shouldDefaultAttachRawMd(26_000, false), false);
  assert.equal(shouldDefaultAttachRawMd(0, false), false);
});

test('External AI mode requires API key for remote hosts, allows loopback proxies, and throws explicit HTTP errors', async () => {
  assert.ok(ZERO_INFO_LOSS_SYSTEM_PROMPT.includes('High-Density Lossless State Transfer'));
  assert.ok(ZERO_INFO_LOSS_SYSTEM_PROMPT.includes('>90%'));
  assert.ok(ZERO_INFO_LOSS_SYSTEM_PROMPT.includes('[CONTEXT COMPACTION — VERIFIED STATE]'));
  assert.ok(ZERO_INFO_LOSS_SYSTEM_PROMPT.includes('STRIP ONLY conversational pleasantries'));
  assert.ok(ZERO_INFO_LOSS_SYSTEM_PROMPT.includes('100% of active code blocks'));
  assert.ok(ZERO_INFO_LOSS_SYSTEM_PROMPT.includes('exact file paths'));
  assert.ok(ZERO_INFO_LOSS_SYSTEM_PROMPT.includes('data schemas'));

  assert.equal(isLoopbackUrl('http://127.0.0.1:8080/v1'), true);
  assert.equal(isLoopbackUrl('http://localhost:11434/v1'), true);
  assert.equal(isLoopbackUrl('https://api.kilo.ai/api/gateway'), false);

  const sampleTranscript = [
    '## User\n\nImplement TopicEntity schema in TopicEntity.kt.',
    '## Claude #1\n\n```kotlin\n@Entity(tableName = "topics")\ndata class TopicEntity(val topicId: String)\n```',
  ].join('\n---\n');

  // Remote host without API key MUST fail explicitly (never fall back locally)
  await assert.rejects(
    () =>
      compressTranscriptWithSettings({
        markdown: sampleTranscript,
        providerLabel: 'Claude #1',
        sourceUrl: 'https://claude.ai/chat/101',
        settings: sanitizeCompressionSettings({
          summarizationMode: 'external_api',
          baseUrl: 'https://api.kilo.ai/api/gateway',
          apiKey: '',
          modelName: 'kilo/auto',
        }),
      }),
    /Missing API key/i
  );

  // HTTP 401 surfaces explicit endpoint error (no silent fallback)
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response('Invalid API key', { status: 401 })) as typeof fetch;
  try {
    await assert.rejects(
      () =>
        compressTranscriptWithSettings({
          markdown: sampleTranscript,
          providerLabel: 'Claude #1',
          sourceUrl: 'https://claude.ai/chat/101',
          settings: sanitizeCompressionSettings({
            summarizationMode: 'external_api',
            baseUrl: 'https://api.kilo.ai/api/gateway',
            apiKey: 'bad-key',
            modelName: 'kilo/auto',
          }),
        }),
      /401/
    );
  } finally {
    globalThis.fetch = originalFetch;
  }

  // Loopback proxy works without an API key
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: HANDOFF_SECTION_HEADERS.map((h) => `${h}\n- Preserved TopicEntity.kt`).join('\n\n'),
            },
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    )) as typeof fetch;
  try {
    const localProxyRes = await compressTranscriptWithSettings({
      markdown: sampleTranscript,
      providerLabel: 'Claude #1',
      sourceUrl: 'https://claude.ai/chat/101',
      settings: sanitizeCompressionSettings({
        summarizationMode: 'external_api',
        baseUrl: 'http://127.0.0.1:11434/v1',
        apiKey: '',
        modelName: 'qwen2.5-coder',
      }),
    });
    assert.equal(localProxyRes.compressionMode, 'live-api');
    assert.ok(localProxyRes.handoffBriefText.includes('TopicEntity.kt'));
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Account Cooldown Timers mark 5h countdown, format remaining time, persist across reload, and clear cleanly', () => {
  const baseNow = 1_700_000_000_000;
  let state = createInitialBrowserState();
  assert.equal(formatCooldownRemaining(null, baseNow), null);

  state = markTabCooldown(state, 'claude-1', FIVE_HOURS_MS, baseNow);
  assert.equal(
    state.tabs['claude-1'].cooldownUntilEpochMs,
    baseNow + FIVE_HOURS_MS
  );
  assert.equal(
    formatCooldownRemaining(state.tabs['claude-1'].cooldownUntilEpochMs, baseNow + 60_000),
    '4h 59m'
  );
  assert.equal(
    formatCooldownRemaining(state.tabs['claude-1'].cooldownUntilEpochMs, baseNow + FIVE_HOURS_MS + 1000),
    null
  );

  // Round-trip via session serializer preserves active cooldown timestamp
  const restored = parsePersistedBrowserSession(serializeBrowserSession(state));
  assert.ok(restored);
  assert.equal(
    restored.tabs['claude-1'].cooldownUntilEpochMs,
    baseNow + FIVE_HOURS_MS
  );

  state = clearTabCooldown(state, 'claude-1');
  assert.equal(state.tabs['claude-1'].cooldownUntilEpochMs, null);
  assert.equal(formatCooldownRemaining(state.tabs['claude-1'].cooldownUntilEpochMs, baseNow), null);
});

test('Live scraper_profiles.json parser rejects malformed JSON and accepts customized CSS selectors', () => {
  assert.throws(() => parseScraperConfigJson('{not valid json'), SyntaxError);
  assert.throws(() => parseScraperConfigJson('{"version":1,"profiles":[]}'), /non-empty profiles array/);

  const customJson = fs.readFileSync(
    path.resolve(process.cwd(), 'app/src/main/assets/scraper_profiles.json'),
    'utf-8'
  ).replace('[data-message-author-role=\'user\']', '.custom-user-bubble');
  const parsed = parseScraperConfigJson(customJson);
  const chatgpt = resolveScraperProfile(parsed, 'chatgpt');
  assert.ok(chatgpt.userMessageSelector.includes('.custom-user-bubble'));
});

test('Universal heuristic <main> fallback scraper extracts conversation turns and <pre><code> when selectors fail', () => {
  interface FakeNode {
    nodeType: number;
    nodeValue?: string;
    tagName?: string;
    className?: string;
    attrs: Record<string, string>;
    parent: FakeNode | null;
    childNodes: FakeNode[];
    docOrder: number;
  }

  let orderCounter = 0;
  const makeNode = (
    nodeType: number,
    opts: {
      tagName?: string;
      text?: string;
      attrs?: Record<string, string>;
      className?: string;
      children?: FakeNode[];
    }
  ): FakeNode => {
    const node: FakeNode = {
      nodeType,
      nodeValue: nodeType === 3 ? (opts.text ?? '') : undefined,
      tagName: opts.tagName,
      className: opts.className ?? opts.attrs?.class ?? '',
      attrs: opts.attrs ?? {},
      parent: null,
      childNodes: opts.children ?? [],
      docOrder: orderCounter++,
    };
    for (const c of node.childNodes) {
      c.parent = node;
    }
    return node;
  };

  const text = (v: string) => makeNode(3, { text: v });
  const el = (
    tagName: string,
    attrs: Record<string, string>,
    children: FakeNode[]
  ) => makeNode(1, { tagName: tagName.toUpperCase(), attrs, children });

  const matchesSimpleSelector = (n: FakeNode, sel: string): boolean => {
    const trimmed = sel.trim();
    if (!trimmed || n.nodeType !== 1) return false;
    const tag = (n.tagName ?? '').toLowerCase();
    if (trimmed === 'main') return tag === 'main';
    if (trimmed === 'code') return tag === 'code';
    if (trimmed === 'pre') return tag === 'pre';
    if (trimmed === 'pre code') return tag === 'code' && n.parent?.tagName?.toLowerCase() === 'pre';
    if (trimmed === "[role='alert']") return n.attrs.role === 'alert';
    if (trimmed === "[contenteditable='true']") return n.attrs.contenteditable === 'true';
    if (/^[a-z0-9]+$/.test(trimmed)) return tag === trimmed;
    return false;
  };

  const wrapElement = (node: FakeNode): Element => {
    const collectText = (cur: FakeNode): string => {
      if (cur.nodeType === 3) return cur.nodeValue ?? '';
      return cur.childNodes.map(collectText).join('');
    };
    const walkDescendants = (cur: FakeNode, acc: FakeNode[]) => {
      for (const c of cur.childNodes) {
        if (c.nodeType === 1) {
          acc.push(c);
          walkDescendants(c, acc);
        }
      }
    };
    const matchSelectorList = (cur: FakeNode, selectorList: string): boolean =>
      selectorList.split(',').some((s) => matchesSimpleSelector(cur, s));

    const api = {
      get nodeType() {
        return node.nodeType;
      },
      get nodeValue() {
        return node.nodeValue ?? null;
      },
      get tagName() {
        return node.tagName ?? 'DIV';
      },
      get className() {
        return node.className ?? '';
      },
      get textContent() {
        return collectText(node);
      },
      get childNodes() {
        return node.childNodes.map((c) => wrapElement(c));
      },
      getAttribute(name: string) {
        return node.attrs[name] ?? null;
      },
      hasAttribute(name: string) {
        return Object.prototype.hasOwnProperty.call(node.attrs, name);
      },
      closest(selectorList: string) {
        let cur: FakeNode | null = node;
        while (cur) {
          if (matchSelectorList(cur, selectorList)) return wrapElement(cur);
          cur = cur.parent;
        }
        return null;
      },
      matches(selectorList: string) {
        return matchSelectorList(node, selectorList);
      },
      contains(other: unknown) {
        const target = (other as { __raw?: FakeNode })?.__raw;
        let cur: FakeNode | null | undefined = target;
        while (cur) {
          if (cur === node) return true;
          cur = cur.parent;
        }
        return false;
      },
      compareDocumentPosition(other: unknown) {
        const target = (other as { __raw?: FakeNode })?.__raw;
        if (!target) return 0;
        return node.docOrder < target.docOrder ? 4 : node.docOrder > target.docOrder ? 2 : 0;
      },
      querySelector(selectorList: string) {
        const desc: FakeNode[] = [];
        walkDescendants(node, desc);
        const found = desc.find((d) => matchSelectorList(d, selectorList));
        return found ? wrapElement(found) : null;
      },
      querySelectorAll(selectorList: string) {
        const desc: FakeNode[] = [];
        walkDescendants(node, desc);
        return desc.filter((d) => matchSelectorList(d, selectorList)).map(wrapElement);
      },
      cloneNode() {
        return api;
      },
      remove() {
        // no-op for clean mock tree
      },
      __raw: node,
    };
    return api as unknown as Element;
  };

  const root = el('div', {}, [
    el('nav', {}, [el('p', {}, [text('Sidebar navigation link history')])]),
    el('main', {}, [
      el('div', { hidden: '' }, [text('Hidden banner should not be scraped')]),
      el('article', { 'data-author': 'user' }, [
        el('p', {}, [text('How do I fix broken WebView selectors without rebuilding?')]),
      ]),
      el('article', { 'data-author': 'assistant' }, [
        el('p', {}, [text('Use ScraperConfigRepository override in filesDir:')]),
        el('pre', {}, [
          el('code', { class: 'language-kotlin' }, [
            text('val file = File(context.filesDir, "scraper_profiles.json")'),
          ]),
        ]),
      ]),
    ]),
  ]);

  const brokenProfile = {
    providerId: 'claude' as const,
    displayName: 'Claude',
    hostPatterns: ['claude.ai'],
    messageTurnSelector: '.broken-nonexistent-turn',
    userMessageSelector: '.broken-nonexistent-user',
    assistantMessageSelector: '.broken-nonexistent-assistant',
    codeBlockSelector: 'pre code',
    stripSelectors: [],
    inputSelectors: ['textarea'],
    fileInputSelector: null,
    quotaTriggers: DEFAULT_QUOTA_TRIGGERS,
  };

  const record = extractTranscriptFromDomContainer({
    container: wrapElement(root),
    profile: brokenProfile,
    sourceUrl: 'https://claude.ai/chat/fallback',
    pageTitle: 'Fallback Test',
    timestampMs: Date.UTC(2026, 10, 25, 12, 0, 0),
  });

  assert.equal(record.usedHeuristicFallback, true);
  assert.equal(record.messageCount, 2);
  assert.equal(record.codeBlockCount, 1);
  assert.equal(record.markdownContent.includes('Sidebar navigation link history'), false);
  assert.equal(record.markdownContent.includes('Hidden banner should not be scraped'), false);
  assert.ok(record.markdownContent.includes('How do I fix broken WebView selectors without rebuilding?'));
  assert.ok(record.markdownContent.includes('```kotlin\nval file = File(context.filesDir, "scraper_profiles.json")\n```'));
});

test('WebView error recovery tracks connectionError and clears automatically on reload or navigation', () => {
  let state = createInitialBrowserState();
  state = setTabConnectionError(state, 'chatgpt-1', {
    failingUrl: 'https://chatgpt.com',
    errorCode: -2,
    description: 'ERR_INTERNET_DISCONNECTED',
  });
  assert.equal(state.tabs['chatgpt-1'].connectionError?.errorCode, -2);

  state = reloadTab(state, 'chatgpt-1');
  assert.equal(state.tabs['chatgpt-1'].connectionError, null);
  assert.equal(state.tabs['chatgpt-1'].reloadCount, 1);

  state = setTabConnectionError(state, 'chatgpt-1', {
    failingUrl: 'https://chatgpt.com',
    errorCode: -6,
    description: 'ERR_CONNECTION_REFUSED',
  });
  state = navigateTab(state, 'chatgpt-1', 'https://chatgpt.com/new', 'ChatGPT Home');
  assert.equal(state.tabs['chatgpt-1'].connectionError, null);
});

test('Markdown export preserves headings, ordered/unordered lists, inline code, and Chat_<Provider>_<Timestamp>.md filename', () => {
  const ts = Date.UTC(2026, 10, 25, 9, 5, 3);
  const chatName = buildChatMarkdownDownloadFilename('Gemini #1', ts);
  assert.match(chatName, /^Chat_Gemini_1_\d{8}_\d{6}\.md$/);

  const makeNode = (
    nodeType: number,
    opts: { tagName?: string; text?: string; attrs?: Record<string, string>; children?: unknown[] }
  ) => {
    const node: Record<string, unknown> = {
      nodeType,
      nodeValue: nodeType === 3 ? (opts.text ?? '') : undefined,
      tagName: opts.tagName,
      attrs: opts.attrs ?? {},
      childNodes: opts.children ?? [],
      className: opts.attrs?.class ?? '',
    };
    return node;
  };
  const wrap = (raw: Record<string, unknown>): Element => {
    const collect = (n: Record<string, unknown>): string => {
      if (n.nodeType === 3) return String(n.nodeValue ?? '');
      return (n.childNodes as Record<string, unknown>[]).map(collect).join('');
    };
    const api = {
      get nodeType() {
        return raw.nodeType;
      },
      get nodeValue() {
        return raw.nodeValue ?? null;
      },
      get tagName() {
        return raw.tagName ?? 'DIV';
      },
      get className() {
        return raw.className ?? '';
      },
      get textContent() {
        return collect(raw);
      },
      get childNodes() {
        return (raw.childNodes as Record<string, unknown>[]).map(wrap);
      },
      getAttribute(k: string) {
        return (raw.attrs as Record<string, string>)[k] ?? null;
      },
      compareDocumentPosition() {
        return 4;
      },
      contains() {
        return false;
      },
      querySelector(sel: string) {
        return this.querySelectorAll(sel)[0] ?? null;
      },
      querySelectorAll(sel: string) {
        const out: Element[] = [];
        const walkAll = (cur: Record<string, unknown>) => {
          for (const c of cur.childNodes as Record<string, unknown>[]) {
            if (c.nodeType === 1) {
              const t = String(c.tagName ?? '').toLowerCase();
              const attrs = c.attrs as Record<string, string>;
              if (
                (sel === '[data-author="user"]' && attrs['data-author'] === 'user') ||
                (sel === '[data-author="assistant"]' && attrs['data-author'] === 'assistant') ||
                (sel === 'code' && t === 'code')
              ) {
                out.push(wrap(c));
              }
              walkAll(c);
            }
          }
        };
        walkAll(raw);
        return out;
      },
      cloneNode() {
        return api;
      },
    };
    return api as unknown as Element;
  };

  const domTree = makeNode(1, {
    tagName: 'DIV',
    children: [
      makeNode(1, {
        tagName: 'DIV',
        attrs: { 'data-author': 'user' },
        children: [makeNode(1, { tagName: 'P', children: [makeNode(3, { text: 'Summarize Gradle fixes' })] })],
      }),
      makeNode(1, {
        tagName: 'DIV',
        attrs: { 'data-author': 'assistant' },
        children: [
          makeNode(1, { tagName: 'H2', children: [makeNode(3, { text: 'Checklist' })] }),
          makeNode(1, {
            tagName: 'UL',
            children: [
              makeNode(1, {
                tagName: 'LI',
                children: [
                  makeNode(3, { text: 'Add ' }),
                  makeNode(1, { tagName: 'CODE', children: [makeNode(3, { text: 'gradle-8.9-bin.zip' })] }),
                ],
              }),
              makeNode(1, {
                tagName: 'LI',
                children: [makeNode(3, { text: 'Enable unit test defaults' })],
              }),
            ],
          }),
          makeNode(1, {
            tagName: 'OL',
            children: [
              makeNode(1, { tagName: 'LI', children: [makeNode(3, { text: 'Step one' })] }),
              makeNode(1, { tagName: 'LI', children: [makeNode(3, { text: 'Step two' })] }),
            ],
          }),
          makeNode(1, {
            tagName: 'PRE',
            children: [
              makeNode(1, {
                tagName: 'CODE',
                attrs: { class: 'language-kotlin' },
                children: [makeNode(3, { text: 'isReturnDefaultValues = true' })],
              }),
            ],
          }),
        ],
      }),
    ],
  });

  const record = extractTranscriptFromDomContainer({
    container: wrap(domTree),
    profile: {
      providerId: 'gemini',
      displayName: 'Gemini',
      hostPatterns: ['gemini.google.com'],
      messageTurnSelector: '[data-author]',
      userMessageSelector: '[data-author="user"]',
      assistantMessageSelector: '[data-author="assistant"]',
      codeBlockSelector: 'pre code',
      stripSelectors: [],
      inputSelectors: ['textarea'],
      fileInputSelector: null,
      quotaTriggers: DEFAULT_QUOTA_TRIGGERS,
    },
    sourceUrl: 'https://gemini.google.com/app',
    pageTitle: 'CI Build Fixes',
    timestampMs: ts,
  });

  assert.ok(record.markdownContent.includes('# CI Build Fixes'));
  assert.ok(record.markdownContent.includes('- **Provider**: Gemini'));
  assert.ok(record.markdownContent.includes('## Checklist'));
  assert.ok(record.markdownContent.includes('- Add `gradle-8.9-bin.zip`'));
  assert.ok(record.markdownContent.includes('- Enable unit test defaults'));
  assert.ok(record.markdownContent.includes('1. Step one'));
  assert.ok(record.markdownContent.includes('2. Step two'));
  assert.ok(record.markdownContent.includes('```kotlin\nisReturnDefaultValues = true\n```'));
});

test('Android build config, Gradle wrapper, insets, and SAF Markdown files are synchronized', () => {
  const wrapperProps = fs.readFileSync(
    path.resolve(process.cwd(), 'gradle/wrapper/gradle-wrapper.properties'),
    'utf-8'
  );
  assert.ok(wrapperProps.includes('gradle-8.9-bin.zip'));

  const appGradle = fs.readFileSync(
    path.resolve(process.cwd(), 'app/build.gradle.kts'),
    'utf-8'
  );
  assert.ok(appGradle.includes('isReturnDefaultValues = true'));
  assert.ok(appGradle.includes('org.json:json:20240303'));

  const browserBars = fs.readFileSync(
    path.resolve(process.cwd(), 'app/src/main/java/com/multiai/browser/ui/components/BrowserBars.kt'),
    'utf-8'
  );
  assert.ok(browserBars.includes('@file:OptIn(ExperimentalMaterial3Api::class)'));
  assert.ok(browserBars.includes('statusBarsPadding()'));
  assert.ok(browserBars.includes('Icons.Rounded.MoreVert'));
  assert.ok(browserBars.includes('Extract & Transfer to Another AI'));
  assert.ok(browserBars.includes('Quick Summary (Current Chat)'));
  assert.ok(browserBars.includes('Download Chat as Markdown (.md)'));
  assert.ok(browserBars.includes('Mark Account Cooldown (5h)'));

  const browserScreen = fs.readFileSync(
    path.resolve(process.cwd(), 'app/src/main/java/com/multiai/browser/ui/BrowserScreen.kt'),
    'utf-8'
  );
  assert.ok(browserScreen.includes('imePadding()'));
  assert.ok(browserScreen.includes('WindowInsets.ime'));
  assert.equal(browserScreen.includes('ExtendedFloatingActionButton'), false);

  const mainActivity = fs.readFileSync(
    path.resolve(process.cwd(), 'app/src/main/java/com/multiai/browser/MainActivity.kt'),
    'utf-8'
  );
  assert.ok(mainActivity.includes('CreateDocument("text/markdown")'));

  const manifest = fs.readFileSync(
    path.resolve(process.cwd(), 'app/src/main/AndroidManifest.xml'),
    'utf-8'
  );
  assert.ok(manifest.includes('android:windowSoftInputMode="adjustResize"'));

  const libsToml = fs.readFileSync(
    path.resolve(process.cwd(), 'gradle/libs.versions.toml'),
    'utf-8'
  );
  assert.ok(libsToml.includes('org.jetbrains.kotlin.plugin.compose'));
  assert.equal(libsToml.includes('androidx.compose.ui.plugin.compose'), false);
});

test('transcriptExtractor prioritizes role attributes, preserves multi-block turns, excludes boilerplate, and groups semantic fallback', () => {
  interface MockNode {
    nodeType: 1 | 3;
    tagName?: string;
    attrs?: Record<string, string>;
    text?: string;
    childNodes: MockNode[];
    parent?: MockNode;
    el?: Element;
  }

  const allPreorder: MockNode[] = [];
  const mkText = (text: string): MockNode => ({ nodeType: 3, text, childNodes: [] });
  const mkEl = (
    tagName: string,
    attrs: Record<string, string> = {},
    children: MockNode[] = []
  ): MockNode => {
    const node: MockNode = {
      nodeType: 1,
      tagName: tagName.toUpperCase(),
      attrs,
      childNodes: children,
    };
    children.forEach((c) => {
      c.parent = node;
    });
    return node;
  };

  const assignLinks = (n: MockNode) => {
    if (n.nodeType === 1) allPreorder.push(n);
    n.childNodes.forEach((c) => {
      c.parent = n;
      assignLinks(c);
    });
  };

  const splitClasses = (node: MockNode) =>
    (node.attrs?.class ?? '').split(/\s+/).filter(Boolean);

  const matchesSingle = (node: MockNode, sel: string): boolean => {
    const s = sel.trim();
    if (!s || node.nodeType !== 1) return false;
    const tag = (node.tagName ?? '').toLowerCase();
    const attrs = node.attrs ?? {};
    if (s === '[data-message-author-role]') return 'data-message-author-role' in attrs;
    const eqAttr = s.match(/^\[([a-zA-Z0-9_-]+)=['"]([^'"]+)['"]\]$/);
    if (eqAttr) return attrs[eqAttr[1]] === eqAttr[2];
    if (s.startsWith('.')) return splitClasses(node).includes(s.slice(1));
    if (s.startsWith("[class*='message']")) {
      return (attrs.class ?? '').includes('message');
    }
    return /^[a-z0-9-]+$/i.test(s) && tag === s.toLowerCase();
  };

  const matchesSelectorList = (node: MockNode, selList: string): boolean =>
    selList
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean)
      .some((part) => matchesSingle(node, part));

  const getText = (n: MockNode): string =>
    n.nodeType === 3 ? (n.text ?? '') : n.childNodes.map(getText).join('');

  const containsNode = (a: MockNode, b: MockNode): boolean => {
    if (a === b) return true;
    let cur: MockNode | undefined = b.parent;
    while (cur) {
      if (cur === a) return true;
      cur = cur.parent;
    }
    return false;
  };

  const wrapNode = (raw: MockNode): Element => {
    if (raw.el) return raw.el;
    const element = {
      get nodeType() {
        return raw.nodeType;
      },
      get tagName() {
        return raw.tagName ?? '';
      },
      get className() {
        return raw.attrs?.class ?? '';
      },
      get nodeValue() {
        return raw.text ?? '';
      },
      get textContent() {
        return getText(raw);
      },
      get childNodes() {
        return raw.childNodes.map(wrapNode);
      },
      get children() {
        return raw.childNodes.filter((c) => c.nodeType === 1).map(wrapNode);
      },
      hasAttribute(name: string) {
        return Boolean(raw.attrs && name in raw.attrs);
      },
      getAttribute(name: string) {
        return raw.attrs?.[name] ?? null;
      },
      matches(selector: string) {
        return matchesSelectorList(raw, selector);
      },
      closest(selector: string) {
        let cur: MockNode | undefined = raw;
        while (cur) {
          if (cur.nodeType === 1 && matchesSelectorList(cur, selector)) {
            return wrapNode(cur);
          }
          cur = cur.parent;
        }
        return null;
      },
      contains(other: Element) {
        const otherRaw = (other as unknown as { __raw: MockNode }).__raw;
        return containsNode(raw, otherRaw);
      },
      compareDocumentPosition(other: Element) {
        const otherRaw = (other as unknown as { __raw: MockNode }).__raw;
        const i1 = allPreorder.indexOf(raw);
        const i2 = allPreorder.indexOf(otherRaw);
        if (i1 < i2) return 4;
        if (i1 > i2) return 2;
        return 0;
      },
      querySelector(selector: string) {
        const found = element.querySelectorAll(selector);
        return found[0] ?? null;
      },
      querySelectorAll(selector: string) {
        const out: Element[] = [];
        const walk = (cur: MockNode) => {
          for (const child of cur.childNodes) {
            if (child.nodeType === 1) {
              if (matchesSelectorList(child, selector)) out.push(wrapNode(child));
              walk(child);
            }
          }
        };
        walk(raw);
        return out;
      },
      cloneNode(deep?: boolean): Element {
        const cloneRaw = (n: MockNode): MockNode => {
          const copy: MockNode = {
            nodeType: n.nodeType,
            tagName: n.tagName,
            attrs: n.attrs ? { ...n.attrs } : undefined,
            text: n.text,
            childNodes: deep ? n.childNodes.map(cloneRaw) : [],
          };
          copy.childNodes.forEach((c) => {
            c.parent = copy;
          });
          return copy;
        };
        return wrapNode(cloneRaw(raw));
      },
      remove() {
        if (!raw.parent) return;
        raw.parent.childNodes = raw.parent.childNodes.filter((c) => c !== raw);
        raw.parent = undefined;
      },
      __raw: raw,
    };
    raw.el = element as unknown as Element;
    return raw.el;
  };

  const config = parseScraperConfigJson(
    fs.readFileSync(path.resolve(process.cwd(), 'app/src/main/assets/scraper_profiles.json'), 'utf-8')
  );

  // 1. ChatGPT DOM: multi-paragraph/bullet assistant response + footer + login banner
  allPreorder.length = 0;
  const chatGptRoot = mkEl('DIV', {}, [
    mkEl('HEADER', {}, [mkEl('A', {}, [mkText('Log in')]), mkEl('A', {}, [mkText('Sign up for free')])]),
    mkEl('MAIN', {}, [
      mkEl('DIV', {}, [mkText("You'll get smarter responses and can upload files. Log in or sign up")]),
      mkEl('DIV', { 'data-message-author-role': 'user' }, [
        mkEl('P', {}, [mkText('List 2 fixes for Log in bug and multi-paragraph output.')]),
      ]),
      mkEl('DIV', { 'data-message-author-role': 'assistant' }, [
        mkEl('P', {}, [mkText('Here are both fixes in one reply:')]),
        mkEl('UL', {}, [
          mkEl('LI', {}, [mkText('Keep [data-message-author-role] as a single turn.')]),
          mkEl('LI', {}, [mkText('Strip footer and contentinfo elements.')]),
        ]),
        mkEl('PRE', {}, [
          mkEl('CODE', { class: 'language-ts' }, [mkText('const role = el.getAttribute("data-message-author-role");')]),
        ]),
      ]),
      mkEl('DIV', { role: 'contentinfo' }, [mkText('ChatGPT is AI and can make mistakes. Check important info.')]),
    ]),
    mkEl('FOOTER', {}, [mkText('ChatGPT can make mistakes.')]),
  ]);
  assignLinks(chatGptRoot);

  const chatGptRes = extractTranscriptFromDomContainer({
    container: wrapNode(chatGptRoot),
    profile: resolveScraperProfile(config, 'chatgpt'),
    sourceUrl: 'https://chatgpt.com/c/123',
    pageTitle: 'ChatGPT Multi-Paragraph Test',
    timestampMs: 1764004484000,
  });

  assert.equal(chatGptRes.messageCount, 2);
  assert.equal(chatGptRes.usedHeuristicFallback, false);
  assert.ok(chatGptRes.markdownContent.includes('List 2 fixes for Log in bug'));
  assert.ok(chatGptRes.markdownContent.includes('Here are both fixes in one reply:'));
  assert.ok(chatGptRes.markdownContent.includes('- Keep [data-message-author-role] as a single turn.'));
  assert.ok(chatGptRes.markdownContent.includes('- Strip footer and contentinfo elements.'));
  assert.equal(chatGptRes.markdownContent.includes('ChatGPT is AI and can make mistakes'), false);
  assert.equal(chatGptRes.markdownContent.includes("You'll get smarter responses"), false);
  assert.equal(chatGptRes.markdownContent.includes('Sign up for free'), false);

  // 2. Claude, Gemini, DeepSeek selectors
  for (const [providerId, dom] of [
    [
      'claude',
      mkEl('MAIN', {}, [
        mkEl('DIV', { 'data-testid': 'user-message' }, [mkEl('P', {}, [mkText('Claude user turn')])]),
        mkEl('DIV', { class: 'font-claude-message' }, [
          mkEl('P', {}, [mkText('Claude paragraph 1')]),
          mkEl('P', {}, [mkText('Claude paragraph 2')]),
        ]),
      ]),
    ],
    [
      'gemini',
      mkEl('MAIN', {}, [
        mkEl('USER-QUERY', {}, [mkEl('P', {}, [mkText('Gemini user query')])]),
        mkEl('DIV', { class: 'model-response-container' }, [
          mkEl('P', {}, [mkText('Gemini response bullet intro')]),
          mkEl('UL', {}, [mkEl('LI', {}, [mkText('Bullet A')]), mkEl('LI', {}, [mkText('Bullet B')])]),
        ]),
      ]),
    ],
    [
      'deepseek',
      mkEl('MAIN', {}, [
        mkEl('DIV', { class: 'fbb737a4' }, [mkText('DeepSeek user turn')]),
        mkEl('DIV', { class: 'ds-markdown' }, [
          mkEl('P', {}, [mkText('DeepSeek multi-line answer')]),
          mkEl('P', {}, [mkText('Second paragraph stays in same turn')]),
        ]),
      ]),
    ],
  ] as const) {
    allPreorder.length = 0;
    assignLinks(dom);
    const out = extractTranscriptFromDomContainer({
      container: wrapNode(dom),
      profile: resolveScraperProfile(config, providerId),
      sourceUrl: `https://${providerId}.example/chat`,
      pageTitle: `${providerId} test`,
      timestampMs: 1764004484000,
    });
    assert.equal(out.messageCount, 2, `${providerId} should extract exactly 2 turns without splitting paragraphs`);
  }

  // 3. Semantic fallback when 0 role elements exist: must group multi-block turns & exclude disclaimer
  allPreorder.length = 0;
  const fallbackDom = mkEl('MAIN', {}, [
    mkEl('DIV', { class: 'thread-wrapper' }, [
      mkEl('DIV', { class: 'turn-block' }, [
        mkEl('P', {}, [mkText('How do I fix insets?')]),
      ]),
      mkEl('DIV', { class: 'turn-block' }, [
        mkEl('DIV', { class: 'prose' }, [
          mkEl('P', {}, [mkText('Apply two modifiers:')]),
          mkEl('UL', {}, [
            mkEl('LI', {}, [mkText('statusBarsPadding()')]),
            mkEl('LI', {}, [mkText('imePadding()')]),
          ]),
        ]),
        mkEl('DIV', { class: 'code-wrap' }, [
          mkEl('PRE', {}, [mkEl('CODE', { class: 'language-kotlin' }, [mkText('Modifier.statusBarsPadding().imePadding()')])]),
        ]),
      ]),
      mkEl('DIV', { class: 'disclaimer' }, [mkText('ChatGPT is AI and can make mistakes.')]),
    ]),
  ]);
  assignLinks(fallbackDom);

  const fallbackRes = extractTranscriptFromDomContainer({
    container: wrapNode(fallbackDom),
    profile: resolveScraperProfile(config, 'chatgpt'),
    sourceUrl: 'https://chatgpt.com/fallback',
    pageTitle: 'Fallback Grouped Test',
    timestampMs: 1764004484000,
  });

  assert.equal(fallbackRes.usedHeuristicFallback, true);
  assert.equal(fallbackRes.messageCount, 2);
  assert.ok(fallbackRes.markdownContent.includes('Apply two modifiers:'));
  assert.ok(fallbackRes.markdownContent.includes('- imePadding()'));
  assert.ok(fallbackRes.markdownContent.includes('Modifier.statusBarsPadding().imePadding()'));
  assert.equal(fallbackRes.markdownContent.includes('ChatGPT is AI and can make mistakes'), false);
});

test('ChatGPT /uc/ guest 4-turn extraction captures user prompts without 1. ####, upsells, or <main> fallback', () => {
  interface MockNode {
    nodeType: 1 | 3;
    tagName?: string;
    attrs?: Record<string, string>;
    text?: string;
    childNodes: MockNode[];
    parent?: MockNode;
    el?: Element;
  }

  const allPreorder: MockNode[] = [];
  const mkText = (text: string): MockNode => ({ nodeType: 3, text, childNodes: [] });
  const mkEl = (
    tagName: string,
    attrs: Record<string, string> = {},
    children: MockNode[] = []
  ): MockNode => {
    const node: MockNode = {
      nodeType: 1,
      tagName: tagName.toUpperCase(),
      attrs,
      childNodes: children,
    };
    children.forEach((c) => {
      c.parent = node;
    });
    return node;
  };
  const assignLinks = (n: MockNode) => {
    if (n.nodeType === 1) allPreorder.push(n);
    n.childNodes.forEach((c) => {
      c.parent = n;
      assignLinks(c);
    });
  };

  const splitClasses = (node: MockNode) =>
    (node.attrs?.class ?? '').split(/\s+/).filter(Boolean);

  const matchesCompound = (node: MockNode, compound: string): boolean => {
    const tokenRe = /([a-zA-Z0-9-]+)|(\.[a-zA-Z0-9_-]+)|(\[[^\]]+\])/g;
    const tokens = compound.trim().match(tokenRe);
    if (!tokens || tokens.length === 0) return false;
    const tag = (node.tagName ?? '').toLowerCase();
    const attrs = node.attrs ?? {};
    return tokens.every((tok) => {
      if (tok.startsWith('.')) {
        return splitClasses(node).includes(tok.slice(1));
      }
      if (tok.startsWith('[')) {
        const prefixMatch = tok.match(/^\[([a-zA-Z0-9_-]+)\^=['"]([^'"]+)['"]\]$/);
        if (prefixMatch) {
          return (attrs[prefixMatch[1]] ?? '').startsWith(prefixMatch[2]);
        }
        const subMatch = tok.match(/^\[([a-zA-Z0-9_-]+)\*=['"]([^'"]+)['"]\]$/);
        if (subMatch) {
          return (attrs[subMatch[1]] ?? '').includes(subMatch[2]);
        }
        const eqMatch = tok.match(/^\[([a-zA-Z0-9_-]+)=['"]([^'"]+)['"]\]$/);
        if (eqMatch) {
          return attrs[eqMatch[1]] === eqMatch[2];
        }
        const bareMatch = tok.match(/^\[([a-zA-Z0-9_-]+)\]$/);
        if (bareMatch) {
          return bareMatch[1] in attrs;
        }
        return false;
      }
      return tag === tok.toLowerCase();
    });
  };

  const matchesSelectorList = (node: MockNode, selList: string): boolean =>
    selList
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean)
      .some((part) => matchesCompound(node, part));

  const getText = (n: MockNode): string =>
    n.nodeType === 3 ? (n.text ?? '') : n.childNodes.map(getText).join('');

  const containsNode = (a: MockNode, b: MockNode): boolean => {
    if (a === b) return true;
    let cur: MockNode | undefined = b.parent;
    while (cur) {
      if (cur === a) return true;
      cur = cur.parent;
    }
    return false;
  };

  const wrapNode = (raw: MockNode): Element => {
    if (raw.el) return raw.el;
    const element = {
      get nodeType() {
        return raw.nodeType;
      },
      get tagName() {
        return raw.tagName ?? '';
      },
      get className() {
        return raw.attrs?.class ?? '';
      },
      get nodeValue() {
        return raw.text ?? '';
      },
      get textContent() {
        return getText(raw);
      },
      get childNodes() {
        return raw.childNodes.map(wrapNode);
      },
      get children() {
        return raw.childNodes.filter((c) => c.nodeType === 1).map(wrapNode);
      },
      hasAttribute(name: string) {
        return Boolean(raw.attrs && name in raw.attrs);
      },
      getAttribute(name: string) {
        return raw.attrs?.[name] ?? null;
      },
      matches(selector: string) {
        return matchesSelectorList(raw, selector);
      },
      closest(selector: string) {
        let cur: MockNode | undefined = raw;
        while (cur) {
          if (cur.nodeType === 1 && matchesSelectorList(cur, selector)) {
            return wrapNode(cur);
          }
          cur = cur.parent;
        }
        return null;
      },
      contains(other: Element) {
        const otherRaw = (other as unknown as { __raw: MockNode }).__raw;
        return containsNode(raw, otherRaw);
      },
      compareDocumentPosition(other: Element) {
        const otherRaw = (other as unknown as { __raw: MockNode }).__raw;
        const i1 = allPreorder.indexOf(raw);
        const i2 = allPreorder.indexOf(otherRaw);
        if (i1 < i2) return 4;
        if (i1 > i2) return 2;
        return 0;
      },
      querySelector(selector: string) {
        return element.querySelectorAll(selector)[0] ?? null;
      },
      querySelectorAll(selector: string) {
        const out: Element[] = [];
        const walk = (cur: MockNode) => {
          for (const child of cur.childNodes) {
            if (child.nodeType === 1) {
              if (matchesSelectorList(child, selector)) out.push(wrapNode(child));
              walk(child);
            }
          }
        };
        walk(raw);
        return out;
      },
      cloneNode(deep?: boolean): Element {
        const cloneRaw = (n: MockNode): MockNode => {
          const copy: MockNode = {
            nodeType: n.nodeType,
            tagName: n.tagName,
            attrs: n.attrs ? { ...n.attrs } : undefined,
            text: n.text,
            childNodes: deep ? n.childNodes.map(cloneRaw) : [],
          };
          copy.childNodes.forEach((c) => {
            c.parent = copy;
          });
          return copy;
        };
        return wrapNode(cloneRaw(raw));
      },
      remove() {
        if (!raw.parent) return;
        raw.parent.childNodes = raw.parent.childNodes.filter((c) => c !== raw);
        raw.parent = undefined;
      },
      __raw: raw,
    };
    raw.el = element as unknown as Element;
    return raw.el;
  };

  // Simulated ChatGPT /uc/ guest view DOM matching real failure pattern:
  // 4 <article data-testid="conversation-turn-N">, sr-only h5/h6 labels, no data-message-author-role on turns 1-4,
  // right-aligned user bubble + .whitespace-pre-wrap, .markdown.prose assistant body, UI buttons & upsells
  const ucDom = mkEl('DIV', {}, [
    mkEl('MAIN', {}, [
      mkEl('ARTICLE', { 'data-testid': 'conversation-turn-1' }, [
        mkEl('H5', { class: 'sr-only' }, [mkText('You said:')]),
        mkEl('DIV', { class: 'user-message-bubble-color' }, [
          mkEl('DIV', { class: 'whitespace-pre-wrap' }, [mkText('hi')]),
        ]),
      ]),
      mkEl('ARTICLE', { 'data-testid': 'conversation-turn-2' }, [
        mkEl('H6', { class: 'sr-only' }, [mkText('ChatGPT said:')]),
        mkEl('DIV', { class: 'markdown prose' }, [
          mkEl('P', {}, [mkText('Hello! How can I help you today?')]),
        ]),
        mkEl('BUTTON', { 'data-testid': 'copy-turn-action-button' }, [mkText('Copy')]),
      ]),
      mkEl('ARTICLE', { 'data-testid': 'conversation-turn-3' }, [
        mkEl('H5', { class: 'sr-only' }, [mkText('You said:')]),
        mkEl('DIV', { class: 'user-message-bubble-color' }, [
          mkEl('DIV', { class: 'whitespace-pre-wrap' }, [
            mkText('can you give me a introduce your self in 50 words'),
          ]),
        ]),
      ]),
      mkEl('ARTICLE', { 'data-testid': 'conversation-turn-4' }, [
        mkEl('H6', { class: 'sr-only' }, [mkText('ChatGPT said:')]),
        mkEl('DIV', {}, [mkText('Writing')]),
        mkEl('DIV', { class: 'markdown prose' }, [
          mkEl('P', {}, [
            mkText(
              "I'm ChatGPT, an AI language model created by OpenAI to assist with writing, coding, learning, and problem-solving."
            ),
          ]),
        ]),
        mkEl('BUTTON', { 'data-testid': 'copy-turn-action-button' }, [mkText('Copy')]),
        mkEl('DIV', {}, [
          mkEl('P', {}, [mkText('Get better writing help')]),
          mkEl('P', {}, [mkText('Log in for more personalized help')]),
        ]),
      ]),
      mkEl('DIV', { role: 'contentinfo' }, [
        mkText('ChatGPT is AI and can make mistakes. Check important info.'),
      ]),
    ]),
  ]);
  assignLinks(ucDom);

  const config = parseScraperConfigJson(
    fs.readFileSync(path.resolve(process.cwd(), 'app/src/main/assets/scraper_profiles.json'), 'utf-8')
  );
  const ucResult = extractTranscriptFromDomContainer({
    container: wrapNode(ucDom),
    profile: resolveScraperProfile(config, 'chatgpt', 'https://chatgpt.com/uc/68a9-test'),
    sourceUrl: 'https://chatgpt.com/uc/68a9-test',
    pageTitle: 'ChatGPT Guest Chat',
    timestampMs: 1764004484000,
  });

  assert.equal(ucResult.messageCount, 4);
  assert.equal(ucResult.usedHeuristicFallback, false);
  assert.ok(
    ucResult.markdownContent.includes(
      '> **Note:** Messages are listed in chronological order starting with the user\'s opening prompt (Turn 1 = User, Turn 2 = AI, etc., unless consecutive messages were sent).'
    )
  );
  assert.ok(ucResult.markdownContent.includes('### Turn 1\n\nhi'));
  assert.ok(ucResult.markdownContent.includes('### Turn 2'));
  assert.ok(ucResult.markdownContent.includes('Hello! How can I help you today?'));
  assert.ok(
    ucResult.markdownContent.includes(
      '### Turn 3\n\ncan you give me a introduce your self in 50 words'
    )
  );
  assert.ok(ucResult.markdownContent.includes('### Turn 4'));
  assert.ok(
    ucResult.markdownContent.includes("I'm ChatGPT, an AI language model created by OpenAI")
  );
  assert.equal(ucResult.markdownContent.includes('####'), false);
  assert.equal(ucResult.markdownContent.includes('You said:'), false);
  assert.equal(ucResult.markdownContent.includes('ChatGPT said:'), false);
  assert.equal(ucResult.markdownContent.includes('Get better writing help'), false);
  assert.equal(ucResult.markdownContent.includes('Log in for more personalized help'), false);
  assert.equal(ucResult.markdownContent.includes('ChatGPT is AI and can make mistakes'), false);
});

test('WebView Dark Mode defaults to true, persists across sessions, and syncs across Android + Gradle files', () => {
  const initialState = createInitialBrowserState();
  assert.equal(initialState.config.darkModeForWebsites, true);

  const disabled = updateWebViewConfig(initialState, { darkModeForWebsites: false });
  assert.equal(disabled.config.darkModeForWebsites, false);
  const restored = parsePersistedBrowserSession(serializeBrowserSession(disabled));
  assert.equal(restored?.config.darkModeForWebsites, false);

  const libsToml = fs.readFileSync(path.resolve(process.cwd(), 'gradle/libs.versions.toml'), 'utf-8');
  assert.ok(libsToml.includes('webkit = "1.12.1"'));
  assert.ok(libsToml.includes('androidx-webkit'));
  assert.ok(libsToml.includes('org.jetbrains.kotlin.plugin.compose'));

  const appGradle = fs.readFileSync(path.resolve(process.cwd(), 'app/build.gradle.kts'), 'utf-8');
  assert.ok(appGradle.includes('implementation(libs.androidx.webkit)'));

  const webViewPool = fs.readFileSync(
    path.resolve(process.cwd(), 'app/src/main/java/com/multiai/browser/webview/WebViewPool.kt'),
    'utf-8'
  );
  assert.ok(webViewPool.includes('WebSettingsCompat.setAlgorithmicDarkeningAllowed'));
  assert.ok(webViewPool.includes('WebViewFeature.ALGORITHMIC_DARKENING'));
  assert.ok(webViewPool.includes('#121212'));
  assert.ok(webViewPool.includes('buildDarkModeInjectionScript'));

  const settingsScreen = fs.readFileSync(
    path.resolve(process.cwd(), 'app/src/main/java/com/multiai/browser/ui/SettingsScreen.kt'),
    'utf-8'
  );
  assert.ok(settingsScreen.includes('Dark Mode for Websites'));

  const sessionRepo = fs.readFileSync(
    path.resolve(
      process.cwd(),
      'app/src/main/java/com/multiai/browser/data/settings/SessionStateRepository.kt'
    ),
    'utf-8'
  );
  assert.ok(sessionRepo.includes('darkModeForWebsites'));
});

test('Multi-turn wrapper prevention splits outer wrappers and deterministic compressor parses ### Turn N cleanly', async () => {
  interface MockNode {
    nodeType: 1 | 3;
    tagName?: string;
    attrs?: Record<string, string>;
    text?: string;
    childNodes: MockNode[];
    parent?: MockNode;
    el?: Element;
  }

  const allPreorder: MockNode[] = [];
  const mkText = (text: string): MockNode => ({ nodeType: 3, text, childNodes: [] });
  const mkEl = (
    tagName: string,
    attrs: Record<string, string> = {},
    children: MockNode[] = []
  ): MockNode => {
    const node: MockNode = {
      nodeType: 1,
      tagName: tagName.toUpperCase(),
      attrs,
      childNodes: children,
    };
    children.forEach((c) => {
      c.parent = node;
    });
    return node;
  };
  const assignLinks = (n: MockNode) => {
    if (n.nodeType === 1) allPreorder.push(n);
    n.childNodes.forEach((c) => {
      c.parent = n;
      assignLinks(c);
    });
  };
  const matchesCompound = (node: MockNode, compound: string): boolean => {
    const tokens = compound.trim().match(/([a-zA-Z0-9-]+)|(\.[a-zA-Z0-9_-]+)|(\[[^\]]+\])/g);
    if (!tokens || tokens.length === 0) return false;
    const tag = (node.tagName ?? '').toLowerCase();
    const attrs = node.attrs ?? {};
    return tokens.every((tok) => {
      if (tok.startsWith('.')) return (attrs.class ?? '').split(/\s+/).includes(tok.slice(1));
      if (tok.startsWith('[')) {
        const prefixMatch = tok.match(/^\[([a-zA-Z0-9_-]+)\^=['"]([^'"]+)['"]\]$/);
        if (prefixMatch) return (attrs[prefixMatch[1]] ?? '').startsWith(prefixMatch[2]);
        const eqMatch = tok.match(/^\[([a-zA-Z0-9_-]+)=['"]([^'"]+)['"]\]$/);
        if (eqMatch) return attrs[eqMatch[1]] === eqMatch[2];
        const bareMatch = tok.match(/^\[([a-zA-Z0-9_-]+)\]$/);
        if (bareMatch) return bareMatch[1] in attrs;
        return false;
      }
      return tag === tok.toLowerCase();
    });
  };
  const matchesSelectorList = (node: MockNode, selList: string): boolean =>
    selList.split(',').map((p) => p.trim()).filter(Boolean).some((p) => matchesCompound(node, p));
  const getText = (n: MockNode): string =>
    n.nodeType === 3 ? (n.text ?? '') : n.childNodes.map(getText).join('');
  const containsNode = (a: MockNode, b: MockNode): boolean => {
    if (a === b) return true;
    let cur: MockNode | undefined = b.parent;
    while (cur) {
      if (cur === a) return true;
      cur = cur.parent;
    }
    return false;
  };
  const wrapNode = (raw: MockNode): Element => {
    if (raw.el) return raw.el;
    const element = {
      get nodeType() { return raw.nodeType; },
      get tagName() { return raw.tagName ?? ''; },
      get className() { return raw.attrs?.class ?? ''; },
      get nodeValue() { return raw.text ?? ''; },
      get textContent() { return getText(raw); },
      get childNodes() { return raw.childNodes.map(wrapNode); },
      get children() { return raw.childNodes.filter((c) => c.nodeType === 1).map(wrapNode); },
      hasAttribute(name: string) { return Boolean(raw.attrs && name in raw.attrs); },
      getAttribute(name: string) { return raw.attrs?.[name] ?? null; },
      matches(selector: string) { return matchesSelectorList(raw, selector); },
      closest(selector: string) {
        let cur: MockNode | undefined = raw;
        while (cur) {
          if (cur.nodeType === 1 && matchesSelectorList(cur, selector)) return wrapNode(cur);
          cur = cur.parent;
        }
        return null;
      },
      contains(other: Element) { return containsNode(raw, (other as unknown as { __raw: MockNode }).__raw); },
      compareDocumentPosition(other: Element) {
        const i1 = allPreorder.indexOf(raw);
        const i2 = allPreorder.indexOf((other as unknown as { __raw: MockNode }).__raw);
        return i1 < i2 ? 4 : i1 > i2 ? 2 : 0;
      },
      querySelector(selector: string) { return element.querySelectorAll(selector)[0] ?? null; },
      querySelectorAll(selector: string) {
        const out: Element[] = [];
        const walk = (cur: MockNode) => {
          for (const child of cur.childNodes) {
            if (child.nodeType === 1) {
              if (matchesSelectorList(child, selector)) out.push(wrapNode(child));
              walk(child);
            }
          }
        };
        walk(raw);
        return out;
      },
      cloneNode(deep?: boolean): Element {
        const cloneRaw = (n: MockNode): MockNode => {
          const copy: MockNode = {
            nodeType: n.nodeType,
            tagName: n.tagName,
            attrs: n.attrs ? { ...n.attrs } : undefined,
            text: n.text,
            childNodes: deep ? n.childNodes.map(cloneRaw) : [],
          };
          copy.childNodes.forEach((c) => { c.parent = copy; });
          return copy;
        };
        return wrapNode(cloneRaw(raw));
      },
      remove() {
        if (!raw.parent) return;
        raw.parent.childNodes = raw.parent.childNodes.filter((c) => c !== raw);
        raw.parent = undefined;
      },
      __raw: raw,
    };
    raw.el = element as unknown as Element;
    return raw.el;
  };

  // Outer wrapper tagged with data-turn must NEVER merge 4 inner conversation-turn articles into 1 turn
  const wrappedThread = mkEl('DIV', {}, [
    mkEl('MAIN', {}, [
      mkEl('DIV', { 'data-turn': 'thread-wrapper' }, [
        mkEl('ARTICLE', { 'data-testid': 'conversation-turn-1' }, [
          mkEl('DIV', { 'data-message-author-role': 'user' }, [mkEl('P', {}, [mkText('Prompt A')])]),
        ]),
        mkEl('ARTICLE', { 'data-testid': 'conversation-turn-2' }, [
          mkEl('DIV', { 'data-message-author-role': 'assistant' }, [mkEl('P', {}, [mkText('Answer A')])]),
        ]),
        mkEl('ARTICLE', { 'data-testid': 'conversation-turn-3' }, [
          mkEl('DIV', { 'data-message-author-role': 'user' }, [mkEl('P', {}, [mkText('Prompt B')])]),
        ]),
        mkEl('ARTICLE', { 'data-testid': 'conversation-turn-4' }, [
          mkEl('DIV', { 'data-message-author-role': 'assistant' }, [mkEl('P', {}, [mkText('Answer B')])]),
        ]),
      ]),
    ]),
  ]);
  assignLinks(wrappedThread);

  const config = parseScraperConfigJson(
    fs.readFileSync(path.resolve(process.cwd(), 'app/src/main/assets/scraper_profiles.json'), 'utf-8')
  );
  const extracted = extractTranscriptFromDomContainer({
    container: wrapNode(wrappedThread),
    profile: resolveScraperProfile(config, 'chatgpt'),
    sourceUrl: 'https://chatgpt.com/c/wrapped',
    pageTitle: 'Wrapped Thread Test',
    timestampMs: 1764004484000,
  });

  assert.equal(extracted.messageCount, 4);
  assert.ok(extracted.markdownContent.includes('### Turn 1\n\nPrompt A'));
  assert.ok(extracted.markdownContent.includes('### Turn 2\n\nAnswer A'));
  assert.ok(extracted.markdownContent.includes('### Turn 3\n\nPrompt B'));
  assert.ok(extracted.markdownContent.includes('### Turn 4\n\nAnswer B'));

  // Real AI web_tab + external_api parse ### Turn N transcripts and preserve Verbatim Tail Window
  const numberedTranscript = [
    '### Turn 1\n\nPrompt 1: inspect TopicEntity.kt',
    '### Turn 2\n\nAssistant 1 early reply',
    '### Turn 3\n\nPrompt 2: update SessionIsolationManager.kt',
    '### Turn 4\n\nAssistant 2 reply',
    '### Turn 5\n\nPrompt 3: preserve accounts.google.com',
    '### Turn 6\n\nAssistant 3 reply',
    '### Turn 7\n\nPrompt 4: verify WebViewPool.kt',
    '### Turn 8\n\nAssistant 4 reply',
    '### Turn 9\n\nPrompt 5: final constraint must keep data-mode',
    '### Turn 10\n\nAssistant 5 latest reply\n\n```kotlin\nAppCompatDelegate.setDefaultNightMode(AppCompatDelegate.MODE_NIGHT_YES)\n```',
  ].join('\n\n---\n\n');

  const compressed = await compressTranscriptWithSettings({
    markdown: numberedTranscript,
    providerLabel: 'ChatGPT',
    sourceUrl: 'https://chatgpt.com/c/wrapped',
    settings: DEFAULT_COMPRESSION_SETTINGS,
    webTabSummarize: async () =>
      [
        '## 1. Core Objective & Current Goal',
        'Verify SessionIsolationManager.kt and WebViewPool.kt.',
        '## 2. Locked Decisions & Constraints',
        'Final constraint must keep data-mode and accounts.google.com.',
        '## 3. Exact Technical State (Code, File Paths, Variables, APIs)',
        'TopicEntity.kt, SessionIsolationManager.kt, WebViewPool.kt',
        '## 4. Unresolved Bugs / Edge Cases',
        'None.',
        '## 5. Immediate Next Action',
        'Run build check.',
      ].join('\n\n'),
  });
  assert.ok(compressed.handoffBriefText.includes('### Verbatim Tail Window'));
  assert.ok(compressed.handoffBriefText.includes('Assistant 5 latest reply'));
  assert.ok(compressed.handoffBriefText.includes('AppCompatDelegate.setDefaultNightMode'));
});

test('Android Google Sign-In cookie preservation, cookie-free summarization, and AppCompat dark mode are synchronized', () => {
  const libsToml = fs.readFileSync(path.resolve(process.cwd(), 'gradle/libs.versions.toml'), 'utf-8');
  assert.ok(libsToml.includes('appcompat = "1.7.0"'));
  assert.ok(libsToml.includes('androidx-appcompat'));

  const appGradle = fs.readFileSync(path.resolve(process.cwd(), 'app/build.gradle.kts'), 'utf-8');
  assert.ok(appGradle.includes('implementation(libs.androidx.appcompat)'));

  const mainActivity = fs.readFileSync(
    path.resolve(process.cwd(), 'app/src/main/java/com/multiai/browser/MainActivity.kt'),
    'utf-8'
  );
  assert.ok(mainActivity.includes('AppCompatDelegate.setDefaultNightMode'));
  assert.ok(mainActivity.includes('applyNightMode'));

  const sessionMgr = fs.readFileSync(
    path.resolve(process.cwd(), 'app/src/main/java/com/multiai/browser/webview/SessionIsolationManager.kt'),
    'utf-8'
  );
  assert.ok(sessionMgr.includes('isSameProviderDomain'));
  assert.ok(sessionMgr.includes('accounts.google.com'));
  assert.ok(sessionMgr.includes('switchActiveAccountSlotAsync'));
  assert.ok(sessionMgr.includes('suspendCancellableCoroutine'));

  const webViewPool = fs.readFileSync(
    path.resolve(process.cwd(), 'app/src/main/java/com/multiai/browser/webview/WebViewPool.kt'),
    'utf-8'
  );
  assert.ok(webViewPool.includes('getOrCreateAsync'));
  assert.ok(webViewPool.includes('activateSlotIsolationAsync'));
  assert.ok(webViewPool.includes('configureCookies'));
  assert.ok(webViewPool.includes('data-mode'));
  assert.ok(webViewPool.includes('AppCompatDelegate.setDefaultNightMode'));

  const compressionService = fs.readFileSync(
    path.resolve(process.cwd(), 'app/src/main/java/com/multiai/browser/scraper/CompressionService.kt'),
    'utf-8'
  );
  assert.ok(compressionService.includes('CookieJar.NO_COOKIES'));
  assert.ok(compressionService.includes('[CONTEXT COMPACTION — VERIFIED STATE]'));
  assert.ok(compressionService.includes('VERBATIM_TAIL_TURNS = 6'));

  const browserVm = fs.readFileSync(
    path.resolve(process.cwd(), 'app/src/main/java/com/multiai/browser/ui/BrowserViewModel.kt'),
    'utf-8'
  );
  assert.ok(browserVm.includes('getOrCreateAsync'));
  assert.ok(browserVm.includes('webTabDelegate = webTabDelegate'));
  assert.ok(browserVm.includes('buildScrollUpHydrationScript(18_000L)'));
  assert.ok(browserVm.includes('withTimeoutOrNull(18_500L)'));
});

test('Long-chat threshold enforces +25,000 char increment gating and mutes while suppressed', () => {
  assert.equal(LONG_CHAT_STEP_INCREMENT_CHARS, 25_000);

  // Initial trigger at 26,000 chars succeeds
  const first = evaluateLongChatThreshold({
    charCount: 26_000,
    thresholdChars: 25_000,
    nowMs: 100_000,
    lastTriggeredAtMs: 0,
    cooldownMs: 30_000,
    lastAlertedCharCount: 0,
  });
  assert.equal(first.triggered, true);
  assert.equal(first.nextLastAlertedCharCount, 26_000);

  // Suppressed during compression/modal state -> muted even if cooldown elapsed
  const suppressed = evaluateLongChatThreshold({
    charCount: 55_000,
    thresholdChars: 25_000,
    nowMs: 500_000,
    lastTriggeredAtMs: 100_000,
    cooldownMs: 30_000,
    lastAlertedCharCount: 26_000,
    suppressed: true,
  });
  assert.equal(suppressed.triggered, false);
  assert.equal(suppressed.nextLastAlertedCharCount, 26_000);

  // Duplicate check at 28,000 chars AFTER cooldown is blocked because < 26,000 + 25,000 (51,000)
  const blockedDuplicate = evaluateLongChatThreshold({
    charCount: 28_000,
    thresholdChars: 25_000,
    nowMs: 300_000,
    lastTriggeredAtMs: 100_000,
    cooldownMs: 30_000,
    lastAlertedCharCount: 26_000,
  });
  assert.equal(blockedDuplicate.triggered, false);
  assert.equal(blockedDuplicate.nextLastAlertedCharCount, 26_000);

  // Fires again once chat grows by +25,000 chars (>= 51,000) and cooldown elapsed
  const nextStep = evaluateLongChatThreshold({
    charCount: 51_200,
    thresholdChars: 25_000,
    nowMs: 300_000,
    lastTriggeredAtMs: 100_000,
    cooldownMs: 30_000,
    lastAlertedCharCount: 26_000,
  });
  assert.equal(nextStep.triggered, true);
  assert.equal(nextStep.nextLastAlertedCharCount, 51_200);
});

test('attachMarkdownFileToDomContainer dispatches synthetic paste and updates input[type=file] with text/markdown File', () => {
  const config = parseScraperConfigJson(
    fs.readFileSync(path.resolve(process.cwd(), 'app/src/main/assets/scraper_profiles.json'), 'utf-8')
  );
  const claudeProfile = resolveScraperProfile(config, 'claude');

  const editorEvents: Array<{ type: string; hasFiles: boolean; firstName: string | null }> = [];
  const fileInputEvents: string[] = [];

  const fakeEditor = {
    disabled: false,
    focus() {},
    dispatchEvent(evt: Event & { clipboardData?: { files?: Array<{ name: string; type: string }> } }) {
      const files = evt.clipboardData?.files ?? [];
      editorEvents.push({
        type: evt.type,
        hasFiles: files.length > 0,
        firstName: files[0]?.name ?? null,
      });
      return true;
    },
  };

  const fakeFileInput: {
    files: Array<{ name: string; type: string }> | null;
    dispatchEvent: (evt: Event) => boolean;
  } = {
    files: null,
    dispatchEvent(evt: Event) {
      fileInputEvents.push(evt.type);
      return true;
    },
  };

  const fakeContainer = {
    ownerDocument: null,
    querySelector(selector: string) {
      return selector === "div.ProseMirror[contenteditable='true']" ? fakeEditor : null;
    },
    querySelectorAll(selector: string) {
      return selector.includes("input[type='file']") ? [fakeFileInput] : [];
    },
  } as unknown as Element;

  const result = attachMarkdownFileToDomContainer({
    container: fakeContainer,
    profile: claudeProfile,
    fileName: 'chat_transcript_20261126.md',
    fileContent: '# Claude Export\n\n### Turn 1\n\nHello',
  });

  assert.equal(result.attached, true);
  assert.equal(result.pasted, true);
  assert.equal(result.inputMatched, true);
  assert.equal(editorEvents[0]?.type, 'paste');
  assert.equal(editorEvents[0]?.hasFiles, true);
  assert.equal(editorEvents[0]?.firstName, 'chat_transcript_20261126.md');
  assert.equal(fakeFileInput.files?.[0]?.name, 'chat_transcript_20261126.md');
  assert.deepEqual(fileInputEvents, ['input', 'change']);
});

test('Quick Provider Presets expose 6 real-AI presets (Kilo, Gemini Free, Groq, OpenRouter, NVIDIA, Web-Tab) and Test Connection', async () => {
  assert.deepEqual(
    QUICK_PROVIDER_PRESETS.map((p) => p.id),
    ['kilo', 'gemini-free', 'groq', 'openrouter', 'nvidia', 'web-tab']
  );

  const kilo = QUICK_PROVIDER_PRESETS.find((p) => p.id === 'kilo')!;
  assert.equal(kilo.baseUrl, 'https://api.kilo.ai/api/gateway');
  assert.equal(kilo.modelName, 'kilo/auto');

  const geminiFree = QUICK_PROVIDER_PRESETS.find((p) => p.id === 'gemini-free')!;
  assert.equal(geminiFree.baseUrl, 'https://generativelanguage.googleapis.com/v1beta/openai');
  assert.equal(geminiFree.modelName, 'gemini-2.5-flash');

  const groq = QUICK_PROVIDER_PRESETS.find((p) => p.id === 'groq')!;
  assert.equal(groq.baseUrl, 'https://api.groq.com/openai/v1');
  assert.equal(groq.modelName, 'llama-3.3-70b-versatile');

  const openrouter = QUICK_PROVIDER_PRESETS.find((p) => p.id === 'openrouter')!;
  assert.equal(openrouter.baseUrl, 'https://openrouter.ai/api/v1');
  assert.equal(openrouter.modelName, 'deepseek/deepseek-r1:free');

  const nvidia = QUICK_PROVIDER_PRESETS.find((p) => p.id === 'nvidia')!;
  assert.equal(nvidia.baseUrl, 'https://integrate.api.nvidia.com/v1');
  assert.equal(nvidia.modelName, 'meta/llama-3.1-70b-instruct');

  const webTab = QUICK_PROVIDER_PRESETS.find((p) => p.id === 'web-tab')!;
  assert.equal(webTab.summarizationMode, 'web_tab');

  // Test Connection checks
  const webTabOk = await testExternalApiConnection(DEFAULT_COMPRESSION_SETTINGS);
  assert.equal(webTabOk.ok, true);

  const remoteMissingKey = await testExternalApiConnection(
    sanitizeCompressionSettings({
      summarizationMode: 'external_api',
      baseUrl: kilo.baseUrl,
      apiKey: '',
      modelName: kilo.modelName,
    })
  );
  assert.equal(remoteMissingKey.ok, false);
  assert.match(remoteMissingKey.message, /API key is required/i);

  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch;
  try {
    const liveOk = await testExternalApiConnection(
      sanitizeCompressionSettings({
        summarizationMode: 'external_api',
        baseUrl: kilo.baseUrl,
        apiKey: 'sk-live-test',
        modelName: kilo.modelName,
      })
    );
    assert.equal(liveOk.ok, true);
    assert.match(liveOk.message, /Connected to kilo\/auto/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Real-AI summarization, SingleFile IntersectionObserver hook, cross-chat chain reset, CompressionServiceTest, and CI configs are synced', () => {
  const readApp = (relPath: string) =>
    fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');

  const quotaBridge = readApp('app/src/main/java/com/multiai/browser/webview/QuotaDetectorBridge.kt');
  assert.ok(quotaBridge.includes('lastAlertedCharCount'));
  assert.ok(quotaBridge.includes('__multiAiThresholdSuppressed'));

  const browserVm = readApp('app/src/main/java/com/multiai/browser/ui/BrowserViewModel.kt');
  assert.ok(browserVm.includes('lastThresholdAlertCharCountByTab'));
  assert.ok(browserVm.includes('extractTranscriptWithHydration'));
  assert.ok(browserVm.includes('Hydrating full chat history...'));
  assert.ok(browserVm.includes('Summarizing conversation with AI...'));
  assert.ok(browserVm.includes('SummarizationErrorState'));
  assert.ok(browserVm.includes('activeChainSourceKey'));
  assert.ok(browserVm.includes('pendingChainContinuation'));
  assert.ok(browserVm.includes('buildAttachMarkdownFileScript'));

  const transcriptExtractorKt = readApp('app/src/main/java/com/multiai/browser/scraper/TranscriptExtractor.kt');
  assert.ok(transcriptExtractorKt.includes('INTERSECTION_HOOK_SCRIPT'));
  assert.ok(transcriptExtractorKt.includes('__multiAiTriggerAllIntersections'));
  assert.ok(transcriptExtractorKt.includes('buildScrollUpHydrationScript(maxDurationMs: Long = 18_000L)'));
  assert.ok(transcriptExtractorKt.includes('maxIterations: 25'));
  assert.ok(transcriptExtractorKt.includes('waitedMs < 1800'));
  assert.ok(transcriptExtractorKt.includes('consecutiveStableCycles >= 3'));
  assert.ok(transcriptExtractorKt.includes('MutationObserver'));
  assert.ok(transcriptExtractorKt.includes('WheelEvent'));
  assert.ok(transcriptExtractorKt.includes('[role="progressbar"], mat-spinner, .loading'));
  assert.ok(transcriptExtractorKt.includes('buildHydrationStatusScript'));

  const compressionServiceKt = readApp('app/src/main/java/com/multiai/browser/scraper/CompressionService.kt');
  assert.ok(compressionServiceKt.includes('High-Density Lossless State Transfer'));
  assert.ok(compressionServiceKt.includes('[CONTEXT COMPACTION — VERIFIED STATE]'));
  assert.ok(compressionServiceKt.includes('CookieJar.NO_COOKIES'));
  assert.ok(compressionServiceKt.includes('testConnection'));
  assert.ok(compressionServiceKt.includes('isLoopbackHost'));
  assert.ok(compressionServiceKt.includes('normalizeConversationChainKey'));
  assert.equal(compressionServiceKt.includes('local-fallback'), false);
  assert.equal(compressionServiceKt.includes('compressDeterministicLocal'), false);
  assert.ok(compressionServiceKt.includes("button[data-testid='send-button']"));
  assert.ok(compressionServiceKt.includes('.send-button'));

  const compressionSettingsRepo = readApp('app/src/main/java/com/multiai/browser/data/settings/CompressionSettingsRepository.kt');
  assert.ok(compressionSettingsRepo.includes('SummarizationMode = SummarizationMode.WEB_TAB_SUMMARIZER'));
  assert.equal(compressionSettingsRepo.includes('LOCAL_DETERMINISTIC'), false);
  assert.ok(compressionSettingsRepo.includes('https://api.kilo.ai/api/gateway'));
  assert.ok(compressionSettingsRepo.includes('https://api.groq.com/openai/v1'));

  const compressionTestKt = readApp('app/src/test/java/com/multiai/browser/CompressionServiceTest.kt');
  assert.equal(compressionTestKt.includes('Self-Sufficient State Snapshot'), false);
  assert.equal(compressionTestKt.includes('local-fallback'), false);
  assert.ok(compressionTestKt.includes('CookieJar.NO_COOKIES'));
  assert.ok(compressionTestKt.includes('normalizeConversationChainKeySeparatesFreshHomesFromSpecificThreads'));

  const settingsScreenKt = readApp('app/src/main/java/com/multiai/browser/ui/SettingsScreen.kt');
  assert.ok(settingsScreenKt.includes('Real AI Summarization Engine'));
  assert.ok(settingsScreenKt.includes('Test Connection'));
  assert.equal(settingsScreenKt.includes('Operit Local (Offline)'), false);

  const handoffInjectorKt = readApp('app/src/main/java/com/multiai/browser/scraper/HandoffInjector.kt');
  assert.ok(handoffInjectorKt.includes('buildAttachMarkdownFileScript'));
  assert.ok(handoffInjectorKt.includes('ClipboardEvent'));

  const sessionMgrKt = readApp('app/src/main/java/com/multiai/browser/webview/SessionIsolationManager.kt');
  assert.ok(sessionMgrKt.includes('isGoogleAuthDomain'));
  assert.ok(sessionMgrKt.includes('isGoogleProviderDomains'));
  assert.ok(sessionMgrKt.includes('clearDomainCookiesSuspending'));

  const themeKt = readApp('app/src/main/java/com/multiai/browser/ui/theme/Theme.kt');
  assert.ok(themeKt.includes('darkTheme: Boolean = true'));

  const webViewPoolKt = readApp('app/src/main/java/com/multiai/browser/webview/WebViewPool.kt');
  assert.ok(webViewPoolKt.includes('FORCE_DARK'));
  assert.ok(webViewPoolKt.includes('LAYER_TYPE_HARDWARE'));
  assert.ok(webViewPoolKt.includes('INTERSECTION_HOOK_SCRIPT'));

  // Preserve GitHub Actions CI fixes
  const libsToml = readApp('gradle/libs.versions.toml');
  assert.ok(libsToml.includes('org.jetbrains.kotlin.plugin.compose'));
  const wrapperProps = readApp('gradle/wrapper/gradle-wrapper.properties');
  assert.ok(wrapperProps.includes('gradle-8.9-bin.zip'));
  const appGradle = readApp('app/build.gradle.kts');
  assert.ok(appGradle.includes('isReturnDefaultValues = true'));
  assert.ok(appGradle.includes('org.json:json:20240303'));
  const browserBarsKt = readApp('app/src/main/java/com/multiai/browser/ui/components/BrowserBars.kt');
  assert.ok(browserBarsKt.includes('statusBarsPadding'));
});

test('findNextAvailableSameProviderSlot strictly matches same provider, skips cooled-down slots, and never jumps providers', () => {
  const nowMs = 1_700_000_000_000;
  let state = createInitialBrowserState();
  state = addAccountTab(state, 'claude').nextState; // claude-2

  const firstHop = findNextAvailableSameProviderSlot(state, 'claude-1', nowMs);
  assert.equal(firstHop?.tabId, 'claude-2');
  assert.equal(firstHop?.presetId, 'claude');

  // If Claude #2 is in cooldown, NEVER fall back to ChatGPT/Gemini/DeepSeek
  state = markTabCooldown(state, 'claude-2', nowMs);
  const noSameProviderFree = findNextAvailableSameProviderSlot(state, 'claude-1', nowMs + 1_000);
  assert.equal(noSameProviderFree, null);

  // When only one ChatGPT slot exists, returns null instead of cross-model jumping
  assert.equal(findNextAvailableSameProviderSlot(state, 'chatgpt-1', nowMs), null);
});

test('stripExternalLinks sanitizes http(s)/content URIs and buildTransferPrompt omits external links', () => {
  const dirtyBrief = [
    '## 1. Core Goal',
    'Inspect https://claude.ai/chat/abc-123 and content://com.multiai.browser.fileprovider/transcripts/raw.md.',
    'Keep local file paths like `app/src/main/java/com/multiai/browser/ui/BrowserViewModel.kt` intact.',
  ].join('\n');

  const cleaned = stripExternalLinks(dirtyBrief);
  assert.equal(cleaned.includes('https://'), false);
  assert.equal(cleaned.includes('content://'), false);
  assert.ok(cleaned.includes('[link removed]'));
  assert.ok(cleaned.includes('app/src/main/java/com/multiai/browser/ui/BrowserViewModel.kt'));

  const prompt = buildTransferPrompt({
    handoffBriefContent: dirtyBrief,
    sourceProviderLabel: 'Claude #1',
    rawTranscriptFileName: 'chat.md',
    attachRawMd: false,
  });
  assert.equal(prompt.includes('https://'), false);
  assert.equal(prompt.includes('content://'), false);
  assert.ok(prompt.includes('Claude #1'));
});

test('CompressionSettings autoContinueSameProvider defaults to true and sanitizes cleanly', () => {
  assert.equal(DEFAULT_COMPRESSION_SETTINGS.autoContinueSameProvider, true);
  assert.equal(sanitizeCompressionSettings({}).autoContinueSameProvider, true);
  assert.equal(
    sanitizeCompressionSettings({ autoContinueSameProvider: false }).autoContinueSameProvider,
    false
  );
});

test('getLiveContextUsage formats k-counter and flips to amber warning at >=75% threshold', () => {
  const zero = getLiveContextUsage(0, 25_000);
  assert.equal(zero.label, '0k / 25k');
  assert.equal(zero.isAmberWarning, false);

  const below = getLiveContextUsage(18_749, 25_000);
  assert.equal(below.label, '18k / 25k');
  assert.equal(below.isAmberWarning, false);

  const threshold = getLiveContextUsage(18_750, 25_000);
  assert.equal(threshold.label, '18k / 25k');
  assert.equal(threshold.isAmberWarning, true);

  const full = getLiveContextUsage(26_400, 25_000);
  assert.equal(full.label, '26k / 25k');
  assert.equal(full.isAmberWarning, true);
});

test('draft backup guardian preserves unsent draft across reloadTab, restores/dismisses cleanly, and clears on sendTabMessage', () => {
  const originalWindow = (globalThis as { window?: unknown }).window;
  const storageMap = new Map<string, string>();
  (globalThis as { window: unknown }).window = {
    localStorage: {
      getItem: (k: string) => storageMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        storageMap.set(k, v);
      },
      removeItem: (k: string) => {
        storageMap.delete(k);
      },
    },
  };

  try {
    let state = createInitialBrowserState();
    state = updateTabDraft(state, 'claude-1', 'Unsent engineering handoff instructions');
    assert.equal(
      storageMap.get(getDraftBackupStorageKey('claude-1')),
      'Unsent engineering handoff instructions'
    );
    assert.equal(loadUnsentDraftBackup('claude-1'), 'Unsent engineering handoff instructions');

    // Reload clears live input and surfaces restorableDraftText pill
    state = reloadTab(state, 'claude-1');
    assert.equal(state.tabs['claude-1'].draftPrompt, '');
    assert.equal(
      state.tabs['claude-1'].restorableDraftText,
      'Unsent engineering handoff instructions'
    );

    // Restore puts text back into draftPrompt and hides pill
    state = restoreTabDraft(state, 'claude-1');
    assert.equal(state.tabs['claude-1'].draftPrompt, 'Unsent engineering handoff instructions');
    assert.equal(state.tabs['claude-1'].restorableDraftText, null);

    // Sending clears backup from storage & updates liveContextCharCount
    state = sendTabMessage(state, 'claude-1', state.tabs['claude-1'].draftPrompt);
    assert.equal(loadUnsentDraftBackup('claude-1'), null);
    assert.ok(state.tabs['claude-1'].liveContextCharCount > 0);
    assert.equal(
      state.tabs['claude-1'].liveContextCharCount,
      computeTabChatCharacterCount(state.tabs['claude-1'])
    );

    // Dismissing pill clears storage backup
    saveUnsentDraftBackup('chatgpt-1', 'Temporary draft');
    state = updateTabDraft(state, 'chatgpt-1', 'Temporary draft');
    state = reloadTab(state, 'chatgpt-1');
    assert.equal(state.tabs['chatgpt-1'].restorableDraftText, 'Temporary draft');
    state = dismissTabDraftBackup(state, 'chatgpt-1');
    assert.equal(state.tabs['chatgpt-1'].restorableDraftText, null);
    assert.equal(loadUnsentDraftBackup('chatgpt-1'), null);

    // Explicit live context update
    state = updateTabLiveContextCharCount(state, 'chatgpt-1', 21_500);
    assert.equal(state.tabs['chatgpt-1'].liveContextCharCount, 21_500);
    clearUnsentDraftBackup('claude-1');
  } finally {
    if (originalWindow === undefined) {
      delete (globalThis as { window?: unknown }).window;
    } else {
      (globalThis as { window?: unknown }).window = originalWindow;
    }
  }
});

test('short-chat fast exit hydration script config completes rapidly while preserving 18s long-chat budgets', () => {
  assert.equal(DEEP_SCROLL_HYDRATION_CONFIG.fastExitMaxTurns, 6);
  assert.equal(DEEP_SCROLL_HYDRATION_CONFIG.fastExitMaxScrollTop, 5);
  const script = buildScrollUpHydrationScript(18_000);
  assert.ok(script.includes('fastExit'));
  assert.ok(script.includes('renderedTurns < 6'));
  assert.ok(script.includes('window.scrollY <= 5'));
});

test('daily-driver auto-rotation, saved briefs archive, draft guardian, live context badge, and zero pull-to-refresh are synced in Kotlin & JUnit tests', () => {
  const readApp = (relPath: string) =>
    fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');

  const kotlinFiles = [
    'app/src/main/java/com/multiai/browser/model/AiTab.kt',
    'app/src/main/java/com/multiai/browser/data/settings/CompressionSettingsRepository.kt',
    'app/src/main/java/com/multiai/browser/ui/SettingsScreen.kt',
    'app/src/main/java/com/multiai/browser/scraper/TranscriptExtractor.kt',
    'app/src/main/java/com/multiai/browser/scraper/HandoffInjector.kt',
    'app/src/main/java/com/multiai/browser/webview/QuotaDetectorBridge.kt',
    'app/src/main/java/com/multiai/browser/webview/WebViewPool.kt',
    'app/src/main/java/com/multiai/browser/ui/components/BrowserBars.kt',
    'app/src/main/java/com/multiai/browser/ui/BrowserViewModel.kt',
    'app/src/main/java/com/multiai/browser/ui/BrowserScreen.kt',
  ];

  // Assert NO pull-to-refresh anywhere in Kotlin source
  for (const file of kotlinFiles) {
    const content = readApp(file);
    assert.equal(/PullToRefresh|pullToRefresh|SwipeRefresh/i.test(content), false, `Found unexpected pull-to-refresh in ${file}`);
  }

  const aiTabKt = readApp('app/src/main/java/com/multiai/browser/model/AiTab.kt');
  assert.ok(aiTabKt.includes('liveContextCharCount'));
  assert.ok(aiTabKt.includes('restorableDraftText'));
  assert.ok(aiTabKt.includes('showSavedBriefsArchive'));
  assert.ok(aiTabKt.includes('savedTranscripts'));

  const browserBarsKt = readApp('app/src/main/java/com/multiai/browser/ui/components/BrowserBars.kt');
  assert.ok(browserBarsKt.includes('Saved Briefs & History'));
  assert.ok(browserBarsKt.includes('Copy Chat URL'));
  assert.ok(browserBarsKt.includes('Open in External Browser'));
  assert.ok(browserBarsKt.includes('liveContextCharCount'));

  const webViewPoolKt = readApp('app/src/main/java/com/multiai/browser/webview/WebViewPool.kt');
  assert.ok(webViewPoolKt.includes('MultiAiDraftBridge'));
  assert.ok(webViewPoolKt.includes('buildDraftGuardianScript'));
  assert.ok(webViewPoolKt.includes('__multiai_draft_backup_'));

  const browserVmKt = readApp('app/src/main/java/com/multiai/browser/ui/BrowserViewModel.kt');
  assert.ok(browserVmKt.includes('findAvailableSameProviderSlot'));
  assert.ok(browserVmKt.includes('continueInNextSameProviderAccountOrPicker'));
  assert.ok(browserVmKt.includes('reinjectSavedTranscriptIntoActiveTab'));
  assert.ok(browserVmKt.includes('restoreUnsentDraftActiveTab'));
  assert.ok(browserVmKt.includes('delay(100L)'));

  const browserScreenKt = readApp('app/src/main/java/com/multiai/browser/ui/BrowserScreen.kt');
  assert.ok(browserScreenKt.includes('Restore Unsent Draft'));
  assert.ok(browserScreenKt.includes('SavedBriefsArchiveDialog'));
  assert.ok(browserScreenKt.includes('Continue in Next'));

  const handoffTestKt = readApp('app/src/test/java/com/multiai/browser/HandoffInjectorTest.kt');
  assert.ok(handoffTestKt.includes('stripExternalLinks'));
  const transcriptTestKt = readApp('app/src/test/java/com/multiai/browser/TranscriptExtractorTest.kt');
  assert.ok(transcriptTestKt.includes('fastExit'));
});

test('Tier 1 parseChatGptConversationJson walks mapping/current_node, skips abandoned branches and thoughts, and preserves code fences', () => {
  const payload = JSON.stringify({
    title: 'Kotlin Coroutines Deep Dive',
    current_node: 'node-a2',
    mapping: {
      root: { id: 'root', parent: null, message: null },
      'node-u1': {
        id: 'node-u1',
        parent: 'root',
        message: {
          author: { role: 'user' },
          content: { content_type: 'text', parts: ['Explain structured concurrency'] },
        },
      },
      'node-a1-old': {
        id: 'node-a1-old',
        parent: 'node-u1',
        message: {
          author: { role: 'assistant' },
          content: { content_type: 'text', parts: ['ABANDONED_REGENERATION'] },
        },
      },
      'node-thought': {
        id: 'node-thought',
        parent: 'node-u1',
        message: {
          author: { role: 'assistant' },
          content: { content_type: 'thoughts', parts: ['INTERNAL_CHAIN_OF_THOUGHT'] },
        },
      },
      'node-a2': {
        id: 'node-a2',
        parent: 'node-thought',
        message: {
          author: { role: 'assistant' },
          content: {
            content_type: 'text',
            parts: ['Use `coroutineScope`:\n```kotlin\ncoroutineScope {\n  launch { work() }\n}\n```'],
          },
        },
      },
    },
  });

  const record = parseChatGptConversationJson({
    jsonText: payload,
    fallbackUrl: 'https://chatgpt.com/c/abc-123',
    providerLabelOverride: 'ChatGPT #1',
    timestampMs: 1_700_000_000_000,
  });

  assert.ok(record);
  assert.equal(record.extractionTier, 'session_api');
  assert.equal(record.pageTitle, 'Kotlin Coroutines Deep Dive');
  assert.equal(record.messageCount, 2);
  assert.equal(record.codeBlockCount, 1);
  assert.ok(record.markdownContent.includes('Explain structured concurrency'));
  assert.ok(record.markdownContent.includes('```kotlin\ncoroutineScope {'));
  assert.equal(record.markdownContent.includes('ABANDONED_REGENERATION'), false);
  assert.equal(record.markdownContent.includes('INTERNAL_CHAIN_OF_THOUGHT'), false);
});

test('Tier 1 parseClaudeConversationJson and parseDeepSeekHistoryJson parse active branches and skip THINK blocks', () => {
  const claudePayload = JSON.stringify({
    name: 'Claude Branch Chat',
    current_leaf_message_uuid: 'm3',
    chat_messages: [
      { uuid: 'm1', sender: 'human', text: 'First question' },
      { uuid: 'm2-old', sender: 'assistant', parent_message_uuid: 'm1', text: 'ABANDONED_CLAUDE' },
      {
        uuid: 'm3',
        sender: 'assistant',
        parent_message_uuid: 'm1',
        content: [{ type: 'text', text: 'Active **Claude** answer\n```ts\nconst ok = true;\n```' }],
      },
    ],
  });

  const claudeRecord = parseClaudeConversationJson({
    jsonText: claudePayload,
    fallbackUrl: 'https://claude.ai/chat/cid-1',
    timestampMs: 1_700_000_000_001,
  });
  assert.ok(claudeRecord);
  assert.equal(claudeRecord.extractionTier, 'session_api');
  assert.equal(claudeRecord.messageCount, 2);
  assert.equal(claudeRecord.codeBlockCount, 1);
  assert.equal(claudeRecord.markdownContent.includes('ABANDONED_CLAUDE'), false);
  assert.ok(claudeRecord.markdownContent.includes('Active **Claude** answer'));

  const deepseekPayload = JSON.stringify({
    data: {
      biz_data: {
        chat_session: { title: 'DeepSeek SQL' },
        chat_messages: [
          { role: 'USER', content: 'Write a SQL query' },
          {
            role: 'ASSISTANT',
            fragments: [
              { type: 'THINK', content: 'HIDDEN_THINKING_STEP' },
              { type: 'RESPONSE', content: '```sql\nSELECT 1;\n```' },
            ],
          },
        ],
      },
    },
  });

  const deepseekRecord = parseDeepSeekHistoryJson({
    jsonText: deepseekPayload,
    fallbackUrl: 'https://chat.deepseek.com/a/chat/s/ds-9',
    timestampMs: 1_700_000_000_002,
  });
  assert.ok(deepseekRecord);
  assert.equal(deepseekRecord.extractionTier, 'session_api');
  assert.equal(deepseekRecord.messageCount, 2);
  assert.equal(deepseekRecord.codeBlockCount, 1);
  assert.equal(deepseekRecord.markdownContent.includes('HIDDEN_THINKING_STEP'), false);
  assert.ok(deepseekRecord.markdownContent.includes('```sql\nSELECT 1;\n```'));
});

test('Tier 1 tryFetchSessionApiTranscript fetches logged-in ChatGPT/Claude/DeepSeek sessions and silently returns null on 401/guest/Gemini', async () => {
  const gptOk = await tryFetchSessionApiTranscript({
    providerId: 'chatgpt',
    sourceUrl: 'https://chatgpt.com/c/550e8400-e29b-41d4-a716-446655440000',
    pageTitle: 'ChatGPT',
    fetchFn: (async (url: string) => {
      if (url.endsWith('/api/auth/session')) {
        return new Response(JSON.stringify({ accessToken: 'tok-123' }), { status: 200 });
      }
      return new Response(
        JSON.stringify({
          title: 'Fetched ChatGPT',
          current_node: 'u1',
          mapping: {
            u1: {
              id: 'u1',
              parent: null,
              message: { author: { role: 'user' }, content: { content_type: 'text', parts: ['Hello API'] } },
            },
          },
        }),
        { status: 200 }
      );
    }) as typeof fetch,
  });
  assert.ok(gptOk);
  assert.equal(gptOk.extractionTier, 'session_api');
  assert.ok(gptOk.markdownContent.includes('Hello API'));

  const gptGuest = await tryFetchSessionApiTranscript({
    providerId: 'chatgpt',
    sourceUrl: 'https://chatgpt.com/uc/guest-session-id',
    pageTitle: 'ChatGPT Guest',
    fetchFn: (async () => {
      throw new Error('Should not fetch guest /uc/ routes');
    }) as typeof fetch,
  });
  assert.equal(gptGuest, null);

  const claudeUnauthorized = await tryFetchSessionApiTranscript({
    providerId: 'claude',
    sourceUrl: 'https://claude.ai/chat/1111-2222',
    pageTitle: 'Claude',
    fetchFn: (async () => new Response('Unauthorized', { status: 401 })) as typeof fetch,
  });
  assert.equal(claudeUnauthorized, null);

  const geminiSkipped = await tryFetchSessionApiTranscript({
    providerId: 'gemini',
    sourceUrl: 'https://gemini.google.com/app/abcdef',
    pageTitle: 'Gemini',
    fetchFn: (async () => {
      throw new Error('Should not fetch Gemini');
    }) as typeof fetch,
  });
  assert.equal(geminiSkipped, null);

  const deepSeekOk = await tryFetchSessionApiTranscript({
    providerId: 'deepseek',
    sourceUrl: 'https://chat.deepseek.com/a/chat/s/session-xyz',
    pageTitle: 'DeepSeek',
    fetchFn: (async () =>
      new Response(
        JSON.stringify({
          data: {
            biz_data: {
              chat_messages: [{ role: 'USER', content: 'Hi DeepSeek' }],
            },
          },
        }),
        { status: 200 }
      )) as typeof fetch,
  });
  assert.ok(deepSeekOk);
  assert.equal(deepSeekOk.extractionTier, 'session_api');
  assert.ok(deepSeekOk.markdownContent.includes('Hi DeepSeek'));
});

test('Tier 2 AST Markdown converter converts GFM tables, blockquotes, nested lists, inline formatting, and pre-strip code badges', () => {
  type NodeSpec = {
    nodeType: 1 | 3;
    tagName?: string;
    attrs?: Record<string, string>;
    text?: string;
    childNodes: NodeSpec[];
    parent?: NodeSpec;
    el?: Element;
  };
  const allPreorder: NodeSpec[] = [];
  const t = (text: string): NodeSpec => ({ nodeType: 3, text, childNodes: [] });
  const h = (
    tagName: string,
    attrs: Record<string, string> = {},
    children: Array<NodeSpec | string> = []
  ): NodeSpec => {
    const childNodes = children.map((c) => (typeof c === 'string' ? t(c) : c));
    const node: NodeSpec = {
      nodeType: 1,
      tagName: tagName.toUpperCase(),
      attrs: { ...attrs },
      childNodes,
    };
    childNodes.forEach((c) => {
      c.parent = node;
    });
    return node;
  };
  const indexTree = (n: NodeSpec) => {
    if (n.nodeType === 1) allPreorder.push(n);
    n.childNodes.forEach((c) => {
      c.parent = n;
      indexTree(c);
    });
  };
  const getText = (n: NodeSpec): string =>
    n.nodeType === 3 ? (n.text ?? '') : n.childNodes.map(getText).join('');
  const matchesCompound = (node: NodeSpec, compound: string): boolean => {
    const tokens = compound.trim().match(/([a-zA-Z0-9-]+)|(\.[a-zA-Z0-9_-]+)|(\[[^\]]+\])/g);
    if (!tokens || tokens.length === 0) return false;
    const tag = (node.tagName ?? '').toLowerCase();
    const attrs = node.attrs ?? {};
    return tokens.every((tok) => {
      if (tok.startsWith('.')) return (attrs.class ?? '').split(/\s+/).includes(tok.slice(1));
      if (tok.startsWith('[')) {
        const prefix = tok.match(/^\[([a-zA-Z0-9_-]+)\^=['"]([^'"]+)['"]\]$/);
        if (prefix) return (attrs[prefix[1]] ?? '').startsWith(prefix[2]);
        const eq = tok.match(/^\[([a-zA-Z0-9_-]+)=['"]([^'"]+)['"]\]$/);
        if (eq) return attrs[eq[1]] === eq[2];
        const bare = tok.match(/^\[([a-zA-Z0-9_-]+)\]$/);
        if (bare) return bare[1] in attrs;
        return false;
      }
      return tag === tok.toLowerCase();
    });
  };
  const matchesSelector = (node: NodeSpec, selList: string): boolean =>
    selList
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .some((s) => matchesCompound(node, s));
  const wrap = (raw: NodeSpec): Element => {
    if (raw.el) return raw.el;
    const element = {
      get nodeType() { return raw.nodeType; },
      get tagName() { return raw.tagName ?? ''; },
      get className() { return raw.attrs?.class ?? ''; },
      get nodeValue() { return raw.text ?? ''; },
      get textContent() { return getText(raw); },
      get childNodes() { return raw.childNodes.map(wrap); },
      get children() { return raw.childNodes.filter((c) => c.nodeType === 1).map(wrap); },
      get parentElement() { return raw.parent ? wrap(raw.parent) : null; },
      hasAttribute(name: string) { return Boolean(raw.attrs && name in raw.attrs); },
      getAttribute(name: string) { return raw.attrs?.[name] ?? null; },
      setAttribute(name: string, val: string) {
        if (!raw.attrs) raw.attrs = {};
        raw.attrs[name] = val;
      },
      matches(selector: string) { return matchesSelector(raw, selector); },
      closest(selector: string) {
        let cur: NodeSpec | undefined = raw;
        while (cur) {
          if (cur.nodeType === 1 && matchesSelector(cur, selector)) return wrap(cur);
          cur = cur.parent;
        }
        return null;
      },
      contains(other: Element) {
        let cur: NodeSpec | undefined = (other as unknown as { __raw: NodeSpec }).__raw;
        while (cur) {
          if (cur === raw) return true;
          cur = cur.parent;
        }
        return false;
      },
      compareDocumentPosition(other: Element) {
        const i1 = allPreorder.indexOf(raw);
        const i2 = allPreorder.indexOf((other as unknown as { __raw: NodeSpec }).__raw);
        return i1 < i2 ? 4 : i1 > i2 ? 2 : 0;
      },
      querySelector(selector: string) { return element.querySelectorAll(selector)[0] ?? null; },
      querySelectorAll(selector: string) {
        const out: Element[] = [];
        const walk = (cur: NodeSpec) => {
          for (const child of cur.childNodes) {
            if (child.nodeType === 1) {
              if (matchesSelector(child, selector)) out.push(wrap(child));
              walk(child);
            }
          }
        };
        walk(raw);
        return out;
      },
      cloneNode(deep?: boolean): Element {
        const cloneRaw = (n: NodeSpec): NodeSpec => {
          const copy: NodeSpec = {
            nodeType: n.nodeType,
            tagName: n.tagName,
            attrs: n.attrs ? { ...n.attrs } : undefined,
            text: n.text,
            childNodes: deep ? n.childNodes.map(cloneRaw) : [],
          };
          copy.childNodes.forEach((c) => { c.parent = copy; });
          return copy;
        };
        return wrap(cloneRaw(raw));
      },
      remove() {
        if (!raw.parent) return;
        raw.parent.childNodes = raw.parent.childNodes.filter((c) => c !== raw);
        raw.parent = undefined;
      },
      __raw: raw,
    };
    raw.el = element as unknown as Element;
    return raw.el;
  };

  const richRoot = h('div', {}, [
    h(
      'article',
      { 'data-testid': 'conversation-turn-1', 'data-message-author-role': 'user' },
      [h('p', {}, ['Summarize this table'])]
    ),
    h(
      'article',
      { 'data-testid': 'conversation-turn-2', 'data-message-author-role': 'assistant' },
      [
        h('p', {}, [
          'Use ',
          h('strong', {}, ['TypeScript']),
          ' and ',
          h('em', {}, ['strict']),
          ' types via ',
          h('a', { href: 'https://example.com/docs' }, ['the docs']),
          '.',
        ]),
        h('blockquote', {}, [h('p', {}, ['Always verify invariants.'])]),
        h('table', {}, [
          h('tr', {}, [h('th', {}, ['Tier']), h('th', {}, ['Latency'])]),
          h('tr', {}, [h('td', {}, ['Session API']), h('td', {}, ['<400ms'])]),
        ]),
        h('ul', {}, [
          h('li', {}, [
            'Outer item',
            h('ul', {}, [h('li', {}, ['Nested item'])]),
          ]),
        ]),
        h('pre', {}, [
          h('div', { class: 'md-code-block-infostring' }, ['rust']),
          h('code', {}, ['fn main() {}']),
        ]),
      ]
    ),
  ]);
  indexTree(richRoot);

  const bundledProfilesJson = fs.readFileSync(
    path.resolve(process.cwd(), 'app/src/main/assets/scraper_profiles.json'),
    'utf-8'
  );
  const profile = resolveScraperProfile(
    parseScraperConfigJson(bundledProfilesJson),
    'chatgpt'
  );
  const record = extractTranscriptFromDomContainer({
    container: wrap(richRoot) as unknown as HTMLElement,
    profile,
    sourceUrl: 'https://chatgpt.com/c/rich-test',
    pageTitle: 'Rich AST Test',
    timestampMs: 1_700_000_000_010,
  });

  assert.equal(record.extractionTier, 'dom_hydrated');
  assert.equal(record.messageCount, 2);
  assert.equal(record.codeBlockCount, 1);
  assert.ok(record.markdownContent.includes('**TypeScript**'));
  assert.ok(record.markdownContent.includes('*strict*'));
  assert.ok(record.markdownContent.includes('[the docs](https://example.com/docs)'));
  assert.ok(record.markdownContent.includes('> Always verify invariants.'));
  assert.ok(record.markdownContent.includes('| Tier | Latency |'));
  assert.ok(record.markdownContent.includes('| --- | --- |'));
  assert.ok(record.markdownContent.includes('| Session API | <400ms |'));
  assert.ok(record.markdownContent.includes('- Outer item'));
  assert.ok(record.markdownContent.includes('  - Nested item'));
  assert.ok(record.markdownContent.includes('```rust\nfn main() {}\n```'));

  const segments = splitMarkdownIntoSegments('Intro\n```python\nprint(1)\n```\nOutro');
  assert.equal(segments.length, 3);
  assert.equal(segments[1].type, 'code');
  assert.equal(segments[1].language, 'python');
});

test('Tier 2 SingleFile hydration script flags and Android Kotlin/JSON/JUnit files are synchronized', () => {
  const hydrationScript = buildScrollUpHydrationScript(18_000);
  assert.ok(hydrationScript.includes('promoteLazyResources: true'));
  assert.ok(hydrationScript.includes('resizeObserverNudge: true'));

  const readApp = (relPath: string) =>
    fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');

  const scraperJson = JSON.parse(readApp('app/src/main/assets/scraper_profiles.json'));
  assert.equal(scraperJson.version, 6);

  const extractorKt = readApp('app/src/main/java/com/multiai/browser/scraper/TranscriptExtractor.kt');
  assert.ok(extractorKt.includes('parseChatGptConversationJson'));
  assert.ok(extractorKt.includes('parseClaudeConversationJson'));
  assert.ok(extractorKt.includes('parseDeepSeekHistoryJson'));
  assert.ok(extractorKt.includes('buildSessionApiFetchScript'));
  assert.ok(extractorKt.includes('promoteLazyResources'));
  assert.ok(extractorKt.includes('walkTable'));

  const vmKt = readApp('app/src/main/java/com/multiai/browser/ui/BrowserViewModel.kt');
  assert.ok(vmKt.includes('buildSessionApiFetchScript'));
  assert.ok(vmKt.includes('buildSessionApiStatusScript'));

  const testKt = readApp('app/src/test/java/com/multiai/browser/TranscriptExtractorTest.kt');
  assert.ok(testKt.includes('parseChatGptConversationJson'));
  assert.ok(testKt.includes('parseClaudeConversationJson'));
  assert.ok(testKt.includes('parseDeepSeekHistoryJson'));
});

test('Part 2: LRU WebView pool pauses background tabs without reload and evicts 3rd idle WebView cleanly', () => {
  let state = createInitialBrowserState();
  const chatGptId = state.tabOrder.find((id) => state.tabs[id].presetId === 'chatgpt')!;
  const claudeId = state.tabOrder.find((id) => state.tabs[id].presetId === 'claude')!;
  const geminiId = state.tabOrder.find((id) => state.tabs[id].presetId === 'gemini')!;

  // Initial active tab is ChatGPT #1: visible, not paused
  assert.equal(state.activeTabId, chatGptId);
  assert.equal(state.tabs[chatGptId].isInitialized, true);
  assert.equal(state.tabs[chatGptId].isPaused, false);
  assert.equal(state.tabs[chatGptId].reloadCount, 0);

  // Switch to Claude #1 -> ChatGPT #1 stays initialized in 2-slot LRU pool but becomes paused (no reload)
  state = selectBrowserTab(state, claudeId);
  assert.equal(state.activeTabId, claudeId);
  assert.equal(state.tabs[claudeId].isInitialized, true);
  assert.equal(state.tabs[claudeId].isPaused, false);
  assert.equal(state.tabs[chatGptId].isInitialized, true);
  assert.equal(state.tabs[chatGptId].isPaused, true);
  assert.equal(state.tabs[chatGptId].reloadCount, 0);
  assert.deepEqual(state.lruActiveTabIds, [chatGptId, claudeId]);

  // Switch back to ChatGPT #1 -> resumes instantly without reload, pauses Claude #1
  state = selectBrowserTab(state, chatGptId);
  assert.equal(state.tabs[chatGptId].isPaused, false);
  assert.equal(state.tabs[chatGptId].reloadCount, 0);
  assert.equal(state.tabs[claudeId].isPaused, true);

  // Switch to Claude #1, then Gemini #1 -> ChatGPT #1 is evicted from 2-slot pool
  state = selectBrowserTab(state, claudeId);
  state = selectBrowserTab(state, geminiId);
  assert.equal(MAX_ACTIVE_WEBVIEWS, 2);
  assert.equal(state.tabs[geminiId].isInitialized, true);
  assert.equal(state.tabs[geminiId].isPaused, false);
  assert.equal(state.tabs[claudeId].isInitialized, true);
  assert.equal(state.tabs[claudeId].isPaused, true);
  assert.equal(state.tabs[chatGptId].isInitialized, false);
  assert.equal(state.tabs[chatGptId].isPaused, false);
  assert.equal(state.tabs[chatGptId].scrollY, 0);
  assert.equal(state.evictedCount, 1);
});

test('Part 2: isSharedOAuthDomain and computeCookieSwapPlan preserve shared OAuth cookies across providers and scope same-provider swaps', () => {
  assert.equal(isSharedOAuthDomain('accounts.google.com'), true);
  assert.equal(isSharedOAuthDomain('https://google.com/'), true);
  assert.equal(isSharedOAuthDomain('appleid.apple.com'), true);
  assert.equal(isSharedOAuthDomain('auth.auth0.com'), true);
  assert.equal(isSharedOAuthDomain('chatgpt.com'), false);
  assert.equal(isSharedOAuthDomain('claude.ai'), false);

  // Cross-provider switch (ChatGPT #1 -> Claude #1): never clears or overwrites OAuth/provider cookies
  const crossPlan = computeCookieSwapPlan({
    previousTabId: 'chatgpt_1',
    previousDomains: ['chatgpt.com', '.chatgpt.com', 'accounts.google.com', 'appleid.apple.com'],
    targetTabId: 'claude_1',
    targetDomains: ['claude.ai', '.claude.ai', 'accounts.google.com', 'auth0.com'],
  });
  assert.equal(crossPlan.isSameProviderSwap, false);
  assert.deepEqual(crossPlan.domainsToClear, []);
  assert.deepEqual(crossPlan.domainsToRestore, []);
  assert.equal(crossPlan.shouldFlushBeforeLoad, true);
  assert.ok(crossPlan.preservedOAuthDomains.includes('accounts.google.com'));
  assert.ok(crossPlan.preservedOAuthDomains.includes('appleid.apple.com'));
  assert.ok(crossPlan.preservedOAuthDomains.includes('auth0.com'));

  // Same-provider account switch (ChatGPT #1 -> ChatGPT #2): swaps ONLY chatgpt.com domains, preserves Google/Apple/Auth0
  const sameProviderPlan = computeCookieSwapPlan({
    previousTabId: 'chatgpt_1',
    previousDomains: ['chatgpt.com', '.chatgpt.com', 'accounts.google.com', 'appleid.apple.com'],
    targetTabId: 'chatgpt_2',
    targetDomains: ['chatgpt.com', '.chatgpt.com', 'accounts.google.com', 'appleid.apple.com', 'auth.auth0.com'],
  });
  assert.equal(sameProviderPlan.isSameProviderSwap, true);
  assert.deepEqual(sameProviderPlan.domainsToClear, ['chatgpt.com', '.chatgpt.com']);
  assert.deepEqual(sameProviderPlan.domainsToRestore, ['chatgpt.com', '.chatgpt.com']);
  assert.equal(sameProviderPlan.shouldFlushBeforeLoad, true);
  assert.ok(sameProviderPlan.preservedOAuthDomains.includes('accounts.google.com'));
});

test('Part 2: isOAuthReturnToProviderDomain safely identifies when OAuth popup can auto-close', () => {
  assert.equal(
    isOAuthReturnToProviderDomain('https://accounts.google.com/o/oauth2/auth', 'https://chatgpt.com'),
    false
  );
  assert.equal(
    isOAuthReturnToProviderDomain('https://appleid.apple.com/auth/authorize', 'https://chatgpt.com'),
    false
  );
  assert.equal(
    isOAuthReturnToProviderDomain('https://openai.auth0.com/u/login', 'https://chatgpt.com'),
    false
  );
  assert.equal(
    isOAuthReturnToProviderDomain('https://chatgpt.com/api/auth/callback/google?code=123', 'https://chatgpt.com'),
    false
  );
  assert.equal(
    isOAuthReturnToProviderDomain('https://chatgpt.com/', 'https://chatgpt.com'),
    true
  );
  assert.equal(
    isOAuthReturnToProviderDomain('https://claude.ai/new', 'https://claude.ai'),
    true
  );
  assert.equal(
    isOAuthReturnToProviderDomain('https://chat.deepseek.com/', 'https://chat.deepseek.com'),
    true
  );
});

test('Part 2: NativeAlpha/Hermit WebView isolation, JUnit tests, and CI build invariants stay synchronized', () => {
  const readApp = (relPath: string) =>
    fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');

  const sessionMgrKt = readApp('app/src/main/java/com/multiai/browser/webview/SessionIsolationManager.kt');
  assert.ok(sessionMgrKt.includes('SHARED_OAUTH_DOMAINS'));
  assert.ok(sessionMgrKt.includes('isSharedOAuthDomain'));
  assert.ok(sessionMgrKt.includes('computeCookieSwapPlan'));
  assert.ok(sessionMgrKt.includes('appleid.apple.com'));
  assert.ok(sessionMgrKt.includes('auth0.com'));
  assert.ok(sessionMgrKt.includes('cookieManager.flush()'));

  const webViewPoolKt = readApp('app/src/main/java/com/multiai/browser/webview/WebViewPool.kt');
  assert.ok(webViewPoolKt.includes('syncTabVisibilityAndLifecycle'));
  assert.ok(webViewPoolKt.includes('teardownWebView'));
  assert.ok(webViewPoolKt.includes('configureCookies'));
  assert.ok(webViewPoolKt.includes('createPopupWebView'));
  assert.ok(webViewPoolKt.includes('closeOAuthPopupSafely'));
  assert.ok(webViewPoolKt.includes('isOAuthReturnToProviderDomain'));
  assert.ok(webViewPoolKt.includes('setAcceptThirdPartyCookies'));

  const persistentHostKt = readApp('app/src/main/java/com/multiai/browser/ui/components/PersistentWebViewHost.kt');
  assert.ok(persistentHostKt.includes('syncTabVisibilityAndLifecycle'));

  const vmKt = readApp('app/src/main/java/com/multiai/browser/ui/BrowserViewModel.kt');
  assert.ok(vmKt.includes('dismissPopupWebView'));
  assert.ok(vmKt.includes('teardownPopupWebView'));
  assert.ok(webViewPoolKt.includes('stopLoading()'));

  const sessionTestKt = readApp('app/src/test/java/com/multiai/browser/SessionIsolationManagerTest.kt');
  assert.ok(sessionTestKt.includes('isSharedOAuthDomain'));
  assert.ok(sessionTestKt.includes('computeCookieSwapPlan'));
  assert.ok(sessionTestKt.includes('isOAuthReturnToProviderDomain'));

  // Preserve GitHub Actions CI & Compose build fixes
  const libsToml = readApp('gradle/libs.versions.toml');
  assert.ok(libsToml.includes('org.jetbrains.kotlin.plugin.compose'));
  const gradleWrapper = readApp('gradle/wrapper/gradle-wrapper.properties');
  assert.ok(gradleWrapper.includes('gradle-8.9-bin.zip'));
  const browserBarsKt = readApp('app/src/main/java/com/multiai/browser/ui/components/BrowserBars.kt');
  assert.ok(browserBarsKt.includes('@file:OptIn(ExperimentalMaterial3Api::class)'));
  const appBuildGradle = readApp('app/build.gradle.kts');
  assert.ok(appBuildGradle.includes('isReturnDefaultValues = true'));
  assert.ok(appBuildGradle.includes('org.json:json:20240303'));
});

test('Part 3: Roo noise scrubbing strips <think>/[Thinking Process]/base64 while preserving fenced code blocks', () => {
  const base64Payload = 'A'.repeat(120);
  const noisy = [
    `## User\n\nInspect data:image/png;base64,${base64Payload}`,
    `## DeepSeek #1\n\n<think>Hidden reasoning scratchpad.</think>\n\n[Thinking Process]\nInternal steps.`,
    `## User\n\nKeep code:\n\`\`\`kotlin\nfun keepLiteral() = "<think>inside_code</think>"\n\`\`\``,
  ].join('\n---\n');

  const scrubbed = sanitizeTranscriptNoise(noisy);
  assert.equal(scrubbed.includes('Hidden reasoning scratchpad'), false);
  assert.equal(scrubbed.includes('Internal steps.'), false);
  assert.ok(scrubbed.includes('[base64 data omitted]'));
  assert.ok(scrubbed.includes('fun keepLiteral() = "<think>inside_code</think>"'));
  assert.ok(estimateTokenCount(scrubbed) > 5);
});

test('Part 3: Web-Tab prompt builder enforces multi-hop merge guidance and budget instructions', () => {
  const prompt = buildWebTabSummarizerPrompt({
    combinedInput: '# PREVIOUS HANDOFF BRIEF (CHAIN ch1 · HOP 1)\nOld goal\n\n---\n\n# NEW CONVERSATION TURNS (HOP 2)\n## User\n\nContinue SessionIsolationManagerTest.kt.',
    previousHandoffBrief: 'Old goal',
    chainId: 'ch1',
    hopNumber: 2,
    targetBudgetChars: 12_000,
  });

  assert.ok(prompt.includes('MULTI-HOP MERGE (Hop #2 · Chain ch1)'));
  assert.ok(prompt.includes('under 12000 characters'));
  assert.ok(prompt.includes('SessionIsolationManagerTest.kt'));
  assert.ok(prompt.includes('## 1. Core Objective & Current Goal'));
});

test('Part 3: Roo validation repairs omitted tail, rejects malformed/bloated output, and external_api surfaces explicit errors on HTTP failure', async () => {
  const sampleTranscript = [
    '## User\n\nInspect CompressionService.kt.',
    '## Claude #1\n\nReviewed.',
  ].join('\n---\n');

  assert.equal(
    validateAndRepairExternalSummary({
      candidateBrief: 'Too short',
      cleanTranscript: sampleTranscript,
      combinedInput: sampleTranscript,
      providerLabel: 'Claude #1',
      targetBudgetChars: 18_000,
    }),
    null
  );

  const validFiveSections = HANDOFF_SECTION_HEADERS.map((h) => `${h}\n- Details for CompressionService.kt`).join('\n\n');
  const repaired = validateAndRepairExternalSummary({
    candidateBrief: validFiveSections,
    cleanTranscript: sampleTranscript,
    combinedInput: sampleTranscript,
    providerLabel: 'Claude #1',
    targetBudgetChars: 18_000,
  });
  assert.ok(repaired);
  assert.ok(hasFiveSectionHeadings(repaired));
  assert.ok(repaired.includes('### Verbatim Tail Window'));

  // External API failure (HTTP 429/500) NEVER falls back locally; throws explicit error for UI modal
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response('Rate limited', { status: 429 })) as typeof fetch;
  try {
    const longTranscript = Array.from({ length: 6 }, (_, i) =>
      `## User\n\nStep ${i + 1}: update CompressionService.kt\n\n---\n\n## ChatGPT\n\nAnalysis segment ${i + 1}.`
    ).join('\n---\n');

    await assert.rejects(
      () =>
        compressTranscriptWithSettings({
          markdown: longTranscript,
          providerLabel: 'ChatGPT #1',
          sourceUrl: 'https://chatgpt.com/c/error-check',
          settings: sanitizeCompressionSettings({
            summarizationMode: 'external_api',
            providerFormat: 'openai_compatible',
            baseUrl: 'https://example.invalid/v1',
            apiKey: 'test-key',
            modelName: 'gpt-4o-mini',
            targetBudgetChars: 4_500,
          }),
        }),
      /429/
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Part 3: Kotlin CompressionService, CompressionSettingsRepository, SettingsScreen, JUnit tests, and CI build invariants stay synchronized', () => {
  const readApp = (relPath: string) =>
    fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');

  const compServiceKt = readApp('app/src/main/java/com/multiai/browser/scraper/CompressionService.kt');
  assert.ok(compServiceKt.includes('sanitizeTranscriptNoise'));
  assert.ok(compServiceKt.includes('estimateTokenCount'));
  assert.ok(compServiceKt.includes('validateAndRepairExternalSummary'));
  assert.ok(compServiceKt.includes('compressViaExternalApi'));
  assert.ok(compServiceKt.includes('compressViaWebTab'));
  assert.equal(compServiceKt.includes('"local-fallback"'), false);
  assert.ok(compServiceKt.includes('CookieJar.NO_COOKIES'));

  const repoKt = readApp('app/src/main/java/com/multiai/browser/data/settings/CompressionSettingsRepository.kt');
  assert.ok(repoKt.includes('targetBudgetChars'));
  assert.ok(repoKt.includes('DEFAULT_TARGET_BUDGET_CHARS = 18_000'));
  assert.ok(repoKt.includes('val PRESETS = listOf('));

  const settingsKt = readApp('app/src/main/java/com/multiai/browser/ui/SettingsScreen.kt');
  assert.ok(settingsKt.includes('Target Handoff Budget (characters)'));
  assert.ok(settingsKt.includes('Test Connection'));

  const compTestKt = readApp('app/src/test/java/com/multiai/browser/CompressionServiceTest.kt');
  assert.ok(compTestKt.includes('compressionSettingsExposesSixQuickPresetsAndDefaultsToWebTabAiWithZeroCookies'));
  assert.ok(compTestKt.includes('externalApiRequiresApiKeyForRemoteHostsAndSurfacesExplicitError'));
  assert.ok(compTestKt.includes('normalizeConversationChainKeySeparatesFreshHomesFromSpecificThreads'));

  // Preserve GitHub Actions CI & Compose build fixes
  const libsToml = readApp('gradle/libs.versions.toml');
  assert.ok(libsToml.includes('org.jetbrains.kotlin.plugin.compose'));
  const gradleWrapper = readApp('gradle/wrapper/gradle-wrapper.properties');
  assert.ok(gradleWrapper.includes('gradle-8.9-bin.zip'));
  const browserBarsKt = readApp('app/src/main/java/com/multiai/browser/ui/components/BrowserBars.kt');
  assert.ok(browserBarsKt.includes('@file:OptIn(ExperimentalMaterial3Api::class)'));
  const appBuildGradle = readApp('app/build.gradle.kts');
  assert.ok(appBuildGradle.includes('isReturnDefaultValues = true'));
  assert.ok(appBuildGradle.includes('org.json:json:20240303'));
});

test('Upgraded Tier 1 ChatGPT parser handles Canvas replay, citations/PUA markers, dil fallback, continuations, and attachments', () => {
  const payload = {
    title: 'Canvas & Citations',
    current_node: 'n_cont',
    mapping: {
      root: { id: 'root', parent: null, message: null },
      n_sys: {
        id: 'n_sys',
        parent: 'root',
        message: {
          author: { role: 'system' },
          content: { content_type: 'text', parts: ['Hidden system'] },
        },
      },
      n_user: {
        id: 'n_user',
        parent: 'n_sys',
        message: {
          author: { role: 'user' },
          metadata: { attachments: [{ name: 'design.md', mime_type: 'text/markdown' }] },
          content: { content_type: 'text', parts: ['Draft the module'] },
        },
      },
      n_preamble: {
        id: 'n_preamble',
        parent: 'n_user',
        message: {
          author: { role: 'assistant' },
          metadata: { is_thinking_preamble_message: true },
          content: { content_type: 'text', parts: ['Preamble text'] },
        },
      },
      n_create_call: {
        id: 'n_create_call',
        parent: 'n_preamble',
        message: {
          author: { role: 'assistant' },
          recipient: 'canmore.create_textdoc',
          content: {
            content_type: 'code',
            text: JSON.stringify({
              name: 'worker.ts',
              type: 'code/typescript',
              content: 'export const step = 1;',
            }),
          },
        },
      },
      n_create_res: {
        id: 'n_create_res',
        parent: 'n_create_call',
        message: {
          author: { role: 'tool', name: 'canmore.create_textdoc' },
          metadata: {
            canvas: {
              textdoc_id: 'doc_w',
              textdoc_type: 'code/typescript',
              title: 'worker.ts',
              version: 1,
            },
          },
          content: { content_type: 'text', parts: ['Created'] },
        },
      },
      n_upd_call: {
        id: 'n_upd_call',
        parent: 'n_create_res',
        message: {
          author: { role: 'assistant' },
          recipient: 'canmore.update_textdoc',
          content: {
            content_type: 'code',
            text: JSON.stringify({
              updates: [{ pattern: 'step = 1;', replacement: 'step = 2;', multiple: false }],
            }),
          },
        },
      },
      n_upd_res: {
        id: 'n_upd_res',
        parent: 'n_upd_call',
        message: {
          author: { role: 'tool', name: 'canmore.update_textdoc' },
          metadata: {
            canvas: {
              textdoc_id: 'doc_w',
              textdoc_type: 'code/typescript',
              title: 'worker.ts',
              from_version: 1,
              version: 2,
            },
          },
          content: { content_type: 'text', parts: ['Updated'] },
        },
      },
      n_main: {
        id: 'n_main',
        parent: 'n_upd_res',
        message: {
          author: { role: 'assistant' },
          recipient: 'all',
          metadata: {
            model_dil_v2: {
              fallbackMarkdown:
                ':::writing{subject="Summary"}\nReady <escape>***now***</escape> [c1] \uE200url\uE202MDN\uE202https://developer.mozilla.org\uE201 \uE200entity\uE202["lib","TypeScript"]\uE201 \uE200cite\uE202turn0search1\uE201 [chart1]\n:::',
            },
            content_references: [
              {
                matched_text: '[c1]',
                type: 'webpage',
                items: [{ title: 'Docs', url: 'https://typescriptlang.org', attribution: 'TS' }],
              },
              {
                matched_text: '[chart1]',
                type: 'client_defined_widget',
                data: {
                  widget_type: 'charts_widget_v2',
                  content: {
                    xKey: 'step',
                    series: [{ dataKey: 'ms', label: 'Latency', valueSuffix: 'ms' }],
                    data: [{ step: 'Tier1', ms: 120 }],
                  },
                },
              },
              {
                type: 'sources_footnote',
                sources: [{ title: 'Spec', url: 'https://example.com/spec' }],
              },
            ],
          },
          content: { content_type: 'text', parts: ['ignored body'] },
        },
      },
      n_cont: {
        id: 'n_cont',
        parent: 'n_main',
        message: {
          author: { role: 'assistant' },
          recipient: 'all',
          content: { content_type: 'text', parts: [' Appended cleanly.'] },
        },
      },
    },
  };

  const parsed = parseChatGptConversationJson({
    jsonText: JSON.stringify(payload),
    timestampMs: 1_700_000_000_020,
  });
  assert.ok(parsed);
  assert.equal(parsed.markdownContent.includes('Hidden system'), false);
  assert.equal(parsed.markdownContent.includes('Preamble text'), false);
  assert.ok(parsed.markdownContent.includes('- Attachment: design.md'));
  assert.ok(parsed.markdownContent.includes('**Canvas Created: worker.ts**'));
  assert.ok(parsed.markdownContent.includes('**Canvas Updated: worker.ts**'));
  assert.ok(parsed.markdownContent.includes('export const step = 2;'));
  assert.ok(parsed.markdownContent.includes('**Summary**'));
  assert.ok(parsed.markdownContent.includes('Ready ***now***'));
  assert.ok(parsed.markdownContent.includes('[TS](<https://typescriptlang.org>)'));
  assert.ok(parsed.markdownContent.includes('[MDN](<https://developer.mozilla.org>)'));
  assert.ok(parsed.markdownContent.includes('TypeScript'));
  assert.ok(parsed.markdownContent.includes('| step | Latency |'));
  assert.ok(parsed.markdownContent.includes('| Tier1 | 120ms |'));
  assert.ok(parsed.markdownContent.includes('Appended cleanly.'));
  assert.ok(parsed.markdownContent.includes('**Sources:**'));
  assert.ok(parsed.markdownContent.includes('[Spec](<https://example.com/spec>)'));
  assert.equal(/\uE200|\uE201|\uE202/.test(parsed.markdownContent), false);
});

test('Upgraded Tier 1 DeepSeek branch walk, Claude <antml:thinking> strip, and /g + /share URLs work', async () => {
  const dsBranch = parseDeepSeekHistoryJson({
    jsonText: JSON.stringify({
      data: {
        biz_data: {
          chat_session: { title: 'DeepSeek Branch', current_message_id: 3 },
          chat_messages: [
            { message_id: 1, parent_id: null, role: 'USER', fragments: [{ type: 'REQUEST', content: 'Q1' }] },
            { message_id: 2, parent_id: 1, role: 'ASSISTANT', fragments: [{ type: 'RESPONSE', content: 'Abandoned A1' }] },
            {
              message_id: 3,
              parent_id: 1,
              role: 'ASSISTANT',
              fragments: [
                { type: 'THINK', content: 'Private chain' },
                { type: 'SEARCH', content: 'Search snippet' },
                { type: 'RESPONSE', content: 'Selected A2' },
              ],
            },
          ],
        },
      },
    }),
  });
  assert.ok(dsBranch);
  assert.equal(dsBranch.markdownContent.includes('Abandoned A1'), false);
  assert.equal(dsBranch.markdownContent.includes('Private chain'), false);
  assert.equal(dsBranch.markdownContent.includes('Search snippet'), false);
  assert.ok(dsBranch.markdownContent.includes('Selected A2'));

  const claudeParsed = parseClaudeConversationJson({
    jsonText: JSON.stringify({
      name: 'Claude Attachments',
      current_leaf_message_uuid: 'm2',
      chat_messages: [
        {
          uuid: 'm1',
          sender: 'human',
          content: [{ type: 'text', text: 'Check logs' }],
          attachments: [{ file_name: 'crash.log' }],
        },
        {
          uuid: 'm2',
          sender: 'assistant',
          parent_message_uuid: 'm1',
          content: [{ type: 'text', text: '<antml:thinking>secret</antml:thinking>Fixed the race.' }],
        },
      ],
    }),
  });
  assert.ok(claudeParsed);
  assert.ok(claudeParsed.markdownContent.includes('- Attachment: crash.log'));
  assert.equal(claudeParsed.markdownContent.includes('secret'), false);
  assert.ok(claudeParsed.markdownContent.includes('Fixed the race.'));

  const capturedCalls: Array<{ url: string; headers?: Record<string, string> }> = [];
  const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    capturedCalls.push({ url, headers: (init?.headers ?? {}) as Record<string, string> });
    if (url.endsWith('/api/auth/session')) {
      return new Response(JSON.stringify({ accessToken: 'tok-xyz' }), { status: 200 });
    }
    if (url.includes('/backend-api/conversation/conv-g1') || url.includes('/backend-api/share/share-99')) {
      return new Response(
        JSON.stringify({
          title: 'Gizmo Share Chat',
          current_node: 'u1',
          mapping: {
            u1: {
              id: 'u1',
              parent: null,
              message: { author: { role: 'user' }, content: { content_type: 'text', parts: ['Hello URL'] } },
            },
          },
        }),
        { status: 200 }
      );
    }
    return new Response('Not Found', { status: 404 });
  }) as typeof fetch;

  const gizmoRec = await tryFetchSessionApiTranscript({
    providerId: 'chatgpt',
    sourceUrl: 'https://chatgpt.com/g/g-p-123/c/conv-g1',
    pageTitle: 'Gizmo',
    fetchFn: mockFetch,
  });
  assert.ok(gizmoRec?.markdownContent.includes('Hello URL'));
  const shareRec = await tryFetchSessionApiTranscript({
    providerId: 'chatgpt',
    sourceUrl: 'https://chatgpt.com/share/e/share-99',
    pageTitle: 'Share',
    fetchFn: mockFetch,
  });
  assert.ok(shareRec?.markdownContent.includes('Hello URL'));
  assert.ok(
    capturedCalls.some(
      (c) =>
        c.url.includes('/backend-api/share/share-99') &&
        c.headers?.['X-Authorization'] === 'Bearer tok-xyz'
    )
  );
});

test('Upgraded Tier 2 DOM extractor handles KaTeX math, [data-turn-key], .bg-user-message, hidden ancestors, and dynamic fences', () => {
  type NodeSpec = {
    nodeType: number;
    tagName?: string;
    attrs?: Record<string, string>;
    text?: string;
    childNodes: NodeSpec[];
    parent?: NodeSpec;
    el?: Element;
  };
  const h = (tagName: string, attrs: Record<string, string> = {}, children: Array<NodeSpec | string> = []): NodeSpec => {
    const node: NodeSpec = {
      nodeType: 1,
      tagName: tagName.toUpperCase(),
      attrs: { ...attrs },
      childNodes: children.map((c) =>
        typeof c === 'string' ? { nodeType: 3, text: c, childNodes: [] } : c
      ),
    };
    node.childNodes.forEach((c) => { c.parent = node; });
    return node;
  };
  const allPreorder: NodeSpec[] = [];
  const indexTree = (n: NodeSpec) => {
    allPreorder.push(n);
    n.childNodes.forEach(indexTree);
  };
  const getText = (n: NodeSpec): string =>
    n.nodeType === 3 ? (n.text ?? '') : n.childNodes.map(getText).join('');
  const matchesSelector = (raw: NodeSpec, selector: string): boolean => {
    if (raw.nodeType !== 1) return false;
    return selector.split(',').map((s) => s.trim()).filter(Boolean).some((part) => {
      let rem = part;
      const tagM = rem.match(/^([a-zA-Z0-9_-]+)/);
      if (tagM) {
        if ((raw.tagName ?? '').toLowerCase() !== tagM[1].toLowerCase()) return false;
        rem = rem.slice(tagM[0].length);
      }
      const attrRe = /\[([^\]=^$*]+)(?:([*^$]?=)['"]?([^'"\]]*)['"]?)?\]/g;
      let m: RegExpExecArray | null;
      while ((m = attrRe.exec(rem)) !== null) {
        const val = raw.attrs?.[m[1]];
        if (!m[2]) { if (val === undefined) return false; }
        else if (m[2] === '=') { if (val !== m[3]) return false; }
        else if (m[2] === '^=') { if (!val?.startsWith(m[3])) return false; }
        else if (m[2] === '*=') { if (!val?.includes(m[3])) return false; }
      }
      rem = rem.replace(attrRe, '');
      const clsRe = /\.([a-zA-Z0-9_-]+)/g;
      let cm: RegExpExecArray | null;
      const classes = (raw.attrs?.class ?? '').split(/\s+/).filter(Boolean);
      while ((cm = clsRe.exec(rem)) !== null) {
        if (!classes.includes(cm[1])) return false;
      }
      return true;
    });
  };
  const wrap = (raw: NodeSpec): Element => {
    if (raw.el) return raw.el;
    const element = {
      get nodeType() { return raw.nodeType; },
      get tagName() { return raw.tagName ?? ''; },
      get className() { return raw.attrs?.class ?? ''; },
      get nodeValue() { return raw.text ?? ''; },
      get textContent() { return getText(raw); },
      get childNodes() { return raw.childNodes.map(wrap); },
      get children() { return raw.childNodes.filter((c) => c.nodeType === 1).map(wrap); },
      get parentElement() { return raw.parent ? wrap(raw.parent) : null; },
      hasAttribute(name: string) { return Boolean(raw.attrs && name in raw.attrs); },
      getAttribute(name: string) { return raw.attrs?.[name] ?? null; },
      setAttribute(name: string, val: string) { (raw.attrs ??= {})[name] = val; },
      matches(selector: string) { return matchesSelector(raw, selector); },
      closest(selector: string) {
        let cur: NodeSpec | undefined = raw;
        while (cur) {
          if (cur.nodeType === 1 && matchesSelector(cur, selector)) return wrap(cur);
          cur = cur.parent;
        }
        return null;
      },
      contains(other: Element) {
        let cur: NodeSpec | undefined = (other as unknown as { __raw: NodeSpec }).__raw;
        while (cur) { if (cur === raw) return true; cur = cur.parent; }
        return false;
      },
      compareDocumentPosition(other: Element) {
        const i1 = allPreorder.indexOf(raw);
        const i2 = allPreorder.indexOf((other as unknown as { __raw: NodeSpec }).__raw);
        return i1 < i2 ? 4 : i1 > i2 ? 2 : 0;
      },
      querySelector(selector: string) { return element.querySelectorAll(selector)[0] ?? null; },
      querySelectorAll(selector: string) {
        const out: Element[] = [];
        const walk = (cur: NodeSpec) => {
          for (const child of cur.childNodes) {
            if (child.nodeType === 1) {
              if (matchesSelector(child, selector)) out.push(wrap(child));
              walk(child);
            }
          }
        };
        walk(raw);
        return out;
      },
      cloneNode(deep?: boolean): Element {
        const cloneRaw = (n: NodeSpec): NodeSpec => {
          const copy: NodeSpec = {
            nodeType: n.nodeType,
            tagName: n.tagName,
            attrs: n.attrs ? { ...n.attrs } : undefined,
            text: n.text,
            childNodes: deep ? n.childNodes.map(cloneRaw) : [],
          };
          copy.childNodes.forEach((c) => { c.parent = copy; });
          return copy;
        };
        return wrap(cloneRaw(raw));
      },
      remove() {
        if (!raw.parent) return;
        raw.parent.childNodes = raw.parent.childNodes.filter((c) => c !== raw);
        raw.parent = undefined;
      },
      __raw: raw,
    };
    raw.el = element as unknown as Element;
    return raw.el;
  };

  const domTree = h('div', {}, [
    h('div', { 'data-turn-key': 'tk-1' }, [
      h('h5', { class: 'sr-only' }, ['You said:']),
      h('div', { class: 'bg-user-message' }, ['Show quadratic formula']),
    ]),
    h('div', { 'data-turn-key': 'tk-2', 'data-turn': 'assistant' }, [
      h('div', { class: 'markdown' }, [
        h('p', {}, [
          'Inline ',
          h('span', { class: 'katex' }, [
            h('span', { class: 'katex-mathml' }, [
              h('annotation', { encoding: 'application/x-tex' }, ['x^2 + y^2 = z^2']),
            ]),
          ]),
          ' and \uE200cite\uE201.',
        ]),
        h('div', { hidden: '' }, ['Should not appear']),
        h('pre', {}, [
          h('code', { class: 'language-markdown' }, ['Outer:\n```ts\nconst a = 1;\n```']),
        ]),
      ]),
    ]),
  ]);
  indexTree(domTree);

  const bundledProfilesJson = fs.readFileSync(
    path.resolve(process.cwd(), 'app/src/main/assets/scraper_profiles.json'),
    'utf-8'
  );
  const profile = resolveScraperProfile(parseScraperConfigJson(bundledProfilesJson), 'chatgpt');
  const record = extractTranscriptFromDomContainer({
    container: wrap(domTree) as unknown as HTMLElement,
    profile,
    sourceUrl: 'https://chatgpt.com/c/dom-upgrade',
    pageTitle: 'DOM Upgrade',
    timestampMs: 1_700_000_000_030,
  });

  assert.equal(record.messageCount, 2);
  assert.equal(record.markdownContent.includes('You said:'), false);
  assert.equal(record.markdownContent.includes('Should not appear'), false);
  assert.equal(/\uE200|\uE201/.test(record.markdownContent), false);
  assert.ok(record.markdownContent.includes('Show quadratic formula'));
  assert.ok(record.markdownContent.includes('$x^2 + y^2 = z^2$'));
  assert.ok(record.markdownContent.includes('````markdown'));
  assert.ok(record.markdownContent.includes('\n````'));

  const hydrJson = buildScrollUpHydrationScript(18_000);
  assert.ok(hydrJson.includes('reversedScrollerSupport: true'));
  assert.ok(hydrJson.includes('virtualizedSnapshotCapture: true'));

  const readApp = (relPath: string) =>
    fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');
  const extractorKt = readApp('app/src/main/java/com/multiai/browser/scraper/TranscriptExtractor.kt');
  const testKt = readApp('app/src/test/java/com/multiai/browser/TranscriptExtractorTest.kt');
  assert.ok(extractorKt.includes('createScrollPosition'));
  assert.ok(extractorKt.includes('cleanChatGptContentReferences'));
  assert.ok(testKt.includes('chatGptTier1HandlesCanvasReplayCitationsDilFallbackAndContinuations'));
  assert.ok(testKt.includes('tier2ScriptsAndDynamicFencesHandleReversedScrollersVirtualizedTurnsAndKatex'));
});

test('Subsystem 2 SessionIsolationManager, WebViewPool, PersistentWebViewHost, and MainActivity upgrades stay synchronized', () => {
  const chatGptDomains = ['chatgpt.com', 'chat.openai.com', 'accounts.google.com'];
  const geminiDomains = ['gemini.google.com', 'google.com', 'accounts.google.com'];

  // Switching chatgpt-1 -> gemini-1 -> chatgpt-2 still detects chatgpt-1 as live cookie owner
  const swapPlan = computeCookieSwapPlan({
    previousTabId: 'gemini-1',
    previousDomains: geminiDomains,
    targetTabId: 'chatgpt-2',
    targetDomains: chatGptDomains,
    lastSlotIdForTargetProvider: 'chatgpt-1',
  });
  assert.equal(swapPlan.isSameProviderSwap, true);
  assert.deepEqual(swapPlan.domainsToClear, ['chatgpt.com', 'chat.openai.com']);
  assert.deepEqual(swapPlan.domainsToRestore, ['chatgpt.com', 'chat.openai.com']);
  assert.ok(swapPlan.preservedOAuthDomains.includes('accounts.google.com'));

  // Returning to chatgpt-1 from gemini-1 performs zero clear/restore
  const noOpReturn = computeCookieSwapPlan({
    previousTabId: 'gemini-1',
    previousDomains: geminiDomains,
    targetTabId: 'chatgpt-1',
    targetDomains: chatGptDomains,
    lastSlotIdForTargetProvider: 'chatgpt-1',
  });
  assert.equal(noOpReturn.isSameProviderSwap, false);
  assert.deepEqual(noOpReturn.domainsToClear, []);

  assert.equal(isSharedOAuthDomain('login.microsoftonline.com'), true);
  assert.equal(isSharedOAuthDomain('oauth.googleusercontent.com'), true);
  assert.equal(resolveProviderCookieKey(['chat.openai.com', 'accounts.google.com']), 'chatgpt.com');
  assert.deepEqual(
    dedupeCookiePairs('cf_clearance=old; session=abc; cf_clearance=new; broken'),
    ['cf_clearance=new', 'session=abc']
  );

  // NativeAlpha-derived helpers synced in TS engine
  assert.equal(DEFAULT_WEBVIEW_HEADERS['X-Requested-With'], '');
  assert.equal(
    sanitizeUserAgentToChromeMobile(
      'Mozilla/5.0\r\n (Linux; Android 15; Pixel 9; wv)\u0000 AppleWebKit/537.36 Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36',
      true
    ),
    'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36'
  );
  assert.equal(
    resolveDownloadFileName(
      'https://chatgpt.com/backend-api/files/dl',
      "attachment; filename=\"fallback.md\"; filename*=UTF-8''%E6%97%A5%E6%9C%AC%E8%AA%9E%20brief.md",
      'text/markdown'
    ),
    '日本語 brief.md'
  );
  assert.equal(
    resolveDownloadFileName(
      'https://claude.ai/api/export',
      'attachment; filename="../dir/..\\evil.md\u0000"',
      'text/markdown'
    ),
    'evil.md'
  );

  // WebApps Sandboxed Browser-derived helpers synced in TS engine
  assert.equal(
    upgradeHttpToHttpsIfSafe('http://chatgpt.com/c/123', 'https://chatgpt.com/'),
    'https://chatgpt.com/c/123'
  );
  assert.equal(
    upgradeHttpToHttpsIfSafe('http://chatgpt.com/c/123', 'https://chatgpt.com/c/123'),
    null
  );
  assert.equal(upgradeHttpToHttpsIfSafe('http://127.0.0.1:11434/v1/chat', null), null);
  assert.equal(isBlockedCleartextSubresource('http://cdn.example.com/pixel.js'), true);
  assert.equal(isBlockedCleartextSubresource('http://localhost:11434/api'), false);
  assert.equal(isBlockedThirdPartyTrackerHost('www.google-analytics.com'), true);
  assert.equal(isBlockedThirdPartyTrackerHost('cdn.oaistatic.com'), false);
  assert.equal(isBlockedThirdPartyTrackerHost('challenges.cloudflare.com'), false);
  assert.equal(isBlockedThirdPartyTrackerHost('accounts.google.com'), false);
  assert.equal(
    unwrapSafeGoogleRedirectUrl('https://www.google.com/url?q=https%3A%2F%2Fclaude.ai%2Fdocs&sa=D'),
    'https://claude.ai/docs'
  );
  assert.equal(
    unwrapSafeGoogleRedirectUrl(
      'https://accounts.google.com/o/oauth2/v2/auth?redirect_uri=https%3A%2F%2Fchatgpt.com%2Fcallback'
    ),
    null
  );

  const readApp = (relPath: string) =>
    fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');

  const sessionKt = readApp('app/src/main/java/com/multiai/browser/webview/SessionIsolationManager.kt');
  const poolKt = readApp('app/src/main/java/com/multiai/browser/webview/WebViewPool.kt');
  const uaKt = readApp('app/src/main/java/com/multiai/browser/webview/UserAgentSanitizer.kt');
  const hostKt = readApp('app/src/main/java/com/multiai/browser/ui/components/PersistentWebViewHost.kt');
  const activityKt = readApp('app/src/main/java/com/multiai/browser/MainActivity.kt');
  const manifestXml = readApp('app/src/main/AndroidManifest.xml');
  const sessionTestKt = readApp('app/src/test/java/com/multiai/browser/SessionIsolationManagerTest.kt');

  assert.ok(sessionKt.includes('getProviderCookieOwner'));
  assert.ok(sessionKt.includes('buildClearWebStorageScript'));
  assert.ok(sessionKt.includes('sessionEntries'));
  assert.ok(sessionKt.includes('__multiai_ws_v2'));
  assert.ok(sessionKt.includes('scrubDomains'));
  assert.ok(poolKt.includes('teardownPopupWebView'));
  assert.ok(poolKt.includes('setRendererPriorityPolicy'));
  assert.ok(poolKt.includes('offscreenPreRaster = true'));
  assert.ok(poolKt.includes('DEFAULT_WEBVIEW_HEADERS'));
  assert.ok(poolKt.includes('FORCE_DARK_STRATEGY'));
  assert.ok(poolKt.includes('isForceDarkAllowed'));
  assert.ok(poolKt.includes('PAUSE_MEDIA_SCRIPT'));
  assert.ok(poolKt.includes('getDefaultVideoPoster'));
  assert.ok(poolKt.includes('resolveDownloadFileName'));
  assert.ok(poolKt.includes('request.isForMainFrame && fallbackUrl != null'));
  assert.ok(poolKt.includes('setAcceptFileSchemeCookies(false)'));
  assert.ok(poolKt.includes('saveFormData = false'));
  assert.ok(poolKt.includes('shouldInterceptRequest'));
  assert.ok(poolKt.includes('onReceivedSslError'));
  assert.ok(poolKt.includes('upgradeHttpToHttpsIfSafe'));
  assert.ok(poolKt.includes('unwrapSafeGoogleRedirectUrl'));
  assert.ok(poolKt.includes('clearFormData()'));
  assert.ok(uaKt.includes('stripControlCharacters'));
  assert.ok(hostKt.includes('visibilityChanged'));
  assert.ok(hostKt.includes('isFocusableInTouchMode'));
  assert.ok(hostKt.includes('canAcceptFocus'));
  assert.ok(activityKt.includes('parseFileChooserResult'));
  assert.ok(activityKt.includes('buildSystemFileChooserIntent'));
  assert.ok(activityKt.includes('onConfigurationChanged'));
  assert.ok(manifestXml.includes('smallestScreenSize|keyboard|keyboardHidden|uiMode'));
  assert.ok(manifestXml.includes('android:allowBackup="false"'));
  assert.ok(manifestXml.includes('android.webkit.WebView.MetricsOptOut'));
  assert.ok(sessionTestKt.includes('intermediateCrossProviderSwitchStillTriggersSameProviderCookieSwap'));
  assert.ok(sessionTestKt.includes('nativeAlphaHardeningsCoverHeadersRfc5987FilenamesAndSessionStorageV2'));
  assert.ok(sessionTestKt.includes('webAppsSandboxingGuardsHttpsUpgradeTrackerBlockingAndRedirectUnwrap'));

  // Verify CI/Gradle guardrails remain intact
  assert.ok(readApp('gradle/libs.versions.toml').includes('org.jetbrains.kotlin.plugin.compose'));
  assert.ok(readApp('gradle/wrapper/gradle-wrapper.properties').includes('gradle-8.9-bin.zip'));
  assert.ok(readApp('app/src/main/java/com/multiai/browser/ui/components/BrowserBars.kt').includes('@file:OptIn(ExperimentalMaterial3Api::class)'));
  assert.ok(readApp('app/build.gradle.kts').includes('isReturnDefaultValues = true'));
});

test('Turndown HTML-to-Markdown edge-case rules preserve whitespace, inline code ticks, nested lists, images, links, blockquotes, and rich tables', () => {
  type NodeSpec = {
    nodeType: number;
    tagName?: string;
    attrs?: Record<string, string>;
    text?: string;
    childNodes: NodeSpec[];
    parent?: NodeSpec;
    el?: Element;
  };
  const h = (tagName: string, attrs: Record<string, string> = {}, children: Array<NodeSpec | string> = []): NodeSpec => {
    const node: NodeSpec = {
      nodeType: 1,
      tagName: tagName.toUpperCase(),
      attrs: { ...attrs },
      childNodes: children.map((c) =>
        typeof c === 'string' ? { nodeType: 3, text: c, childNodes: [] } : c
      ),
    };
    node.childNodes.forEach((c) => { c.parent = node; });
    return node;
  };
  const allPreorder: NodeSpec[] = [];
  const indexTree = (n: NodeSpec) => {
    allPreorder.push(n);
    n.childNodes.forEach(indexTree);
  };
  const getText = (n: NodeSpec): string =>
    n.nodeType === 3 ? (n.text ?? '') : n.childNodes.map(getText).join('');
  const matchesSelector = (raw: NodeSpec, selector: string): boolean => {
    if (raw.nodeType !== 1) return false;
    return selector.split(',').map((s) => s.trim()).filter(Boolean).some((part) => {
      let rem = part;
      const tagM = rem.match(/^([a-zA-Z0-9_-]+)/);
      if (tagM) {
        if ((raw.tagName ?? '').toLowerCase() !== tagM[1].toLowerCase()) return false;
        rem = rem.slice(tagM[0].length);
      }
      const attrRe = /\[([^\]=^$*]+)(?:([*^$]?=)['"]?([^'"\]]*)['"]?)?\]/g;
      let m: RegExpExecArray | null;
      while ((m = attrRe.exec(rem)) !== null) {
        const val = raw.attrs?.[m[1]];
        if (!m[2]) { if (val === undefined) return false; }
        else if (m[2] === '=') { if (val !== m[3]) return false; }
        else if (m[2] === '^=') { if (!val?.startsWith(m[3])) return false; }
        else if (m[2] === '*=') { if (!val?.includes(m[3])) return false; }
      }
      rem = rem.replace(attrRe, '');
      const clsRe = /\.([a-zA-Z0-9_-]+)/g;
      let cm: RegExpExecArray | null;
      const classes = (raw.attrs?.class ?? '').split(/\s+/).filter(Boolean);
      while ((cm = clsRe.exec(rem)) !== null) {
        if (!classes.includes(cm[1])) return false;
      }
      return true;
    });
  };
  const wrap = (raw: NodeSpec): Element => {
    if (raw.el) return raw.el;
    const element = {
      get nodeType() { return raw.nodeType; },
      get tagName() { return raw.tagName ?? ''; },
      get className() { return raw.attrs?.class ?? ''; },
      get nodeValue() { return raw.text ?? ''; },
      get textContent() { return getText(raw); },
      get childNodes() { return raw.childNodes.map(wrap); },
      get children() { return raw.childNodes.filter((c) => c.nodeType === 1).map(wrap); },
      get parentElement() { return raw.parent ? wrap(raw.parent) : null; },
      hasAttribute(name: string) { return Boolean(raw.attrs && name in raw.attrs); },
      getAttribute(name: string) { return raw.attrs?.[name] ?? null; },
      setAttribute(name: string, val: string) { (raw.attrs ??= {})[name] = val; },
      matches(selector: string) { return matchesSelector(raw, selector); },
      closest(selector: string) {
        let cur: NodeSpec | undefined = raw;
        while (cur) {
          if (cur.nodeType === 1 && matchesSelector(cur, selector)) return wrap(cur);
          cur = cur.parent;
        }
        return null;
      },
      contains(other: Element) {
        let cur: NodeSpec | undefined = (other as unknown as { __raw: NodeSpec }).__raw;
        while (cur) { if (cur === raw) return true; cur = cur.parent; }
        return false;
      },
      compareDocumentPosition(other: Element) {
        const i1 = allPreorder.indexOf(raw);
        const i2 = allPreorder.indexOf((other as unknown as { __raw: NodeSpec }).__raw);
        return i1 < i2 ? 4 : i1 > i2 ? 2 : 0;
      },
      querySelector(selector: string) { return element.querySelectorAll(selector)[0] ?? null; },
      querySelectorAll(selector: string) {
        const out: Element[] = [];
        const walk = (cur: NodeSpec) => {
          for (const child of cur.childNodes) {
            if (child.nodeType === 1) {
              if (matchesSelector(child, selector)) out.push(wrap(child));
              walk(child);
            }
          }
        };
        walk(raw);
        return out;
      },
      cloneNode(deep?: boolean): Element {
        const cloneRaw = (n: NodeSpec): NodeSpec => {
          const copy: NodeSpec = {
            nodeType: n.nodeType,
            tagName: n.tagName,
            attrs: n.attrs ? { ...n.attrs } : undefined,
            text: n.text,
            childNodes: deep ? n.childNodes.map(cloneRaw) : [],
          };
          copy.childNodes.forEach((c) => { c.parent = copy; });
          return copy;
        };
        return wrap(cloneRaw(raw));
      },
      remove() {
        if (!raw.parent) return;
        raw.parent.childNodes = raw.parent.childNodes.filter((c) => c !== raw);
        raw.parent = undefined;
      },
      __raw: raw,
    };
    raw.el = element as unknown as Element;
    return raw.el;
  };

  const domTree = h('div', {}, [
    h('div', { 'data-turn-key': 'td-1' }, [
      h('div', { class: 'bg-user-message' }, [
        h('div', { class: 'whitespace-pre-wrap' }, ['First line\n  Indented line']),
      ]),
    ]),
    h('div', { 'data-turn-key': 'td-2', 'data-turn': 'assistant' }, [
      h('div', { class: 'markdown' }, [
        h('p', {}, [
          '\n   foo',
          h('em', {}, [' bar ']),
          'baz ',
          h('strong', {}, ['  qux  ']),
          '!',
        ]),
        h('p', {}, [
          'Inline backticks: ',
          h('code', {}, ['`single`']),
          ', ',
          h('code', {}, ['` and ``']),
          ', and ',
          h('code', {}, ['``both``']),
          '.',
        ]),
        h('p', {}, [
          'See ',
          h('a', { href: 'https://en.wikipedia.org/wiki/Foo_(bar)', title: 'Wiki Entry' }, [' link text ']),
          ' and ',
          h('img', { src: 'https://cdn.example.com/a b.png', alt: 'My [diagram]', title: 'Arch' }),
          '.',
        ]),
        h('blockquote', {}, [
          h('p', {}, ['Quote para 1']),
          h('p', {}, ['Quote para 2']),
        ]),
        h('ol', { start: '5' }, [
          h('li', {}, [
            h('p', {}, ['Fifth item']),
            h('p', {}, ['Continuation detail']),
          ]),
          h('li', {}, [
            'Sixth item',
            h('ol', {}, [h('li', {}, ['Nested numbered'])]),
          ]),
        ]),
        h('table', {}, [
          h('tr', {}, [h('th', {}, ['Symbol']), h('th', {}, ['Reference'])]),
          h('tr', {}, [
            h('td', {}, [h('code', {}, ['a|b'])]),
            h('td', {}, [h('a', { href: 'https://example.com/x_(y)' }, ['Docs'])]),
          ]),
        ]),
        h('pre', {}, [
          h('code', { class: 'language-c++' }, ['int main() {\n\n  return 0;\n}\n']),
        ]),
      ]),
    ]),
  ]);
  indexTree(domTree);

  const bundledProfilesJson = fs.readFileSync(
    path.resolve(process.cwd(), 'app/src/main/assets/scraper_profiles.json'),
    'utf-8'
  );
  const profile = resolveScraperProfile(parseScraperConfigJson(bundledProfilesJson), 'chatgpt');
  const record = extractTranscriptFromDomContainer({
    container: wrap(domTree) as unknown as HTMLElement,
    profile,
    sourceUrl: 'https://chatgpt.com/c/turndown-audit',
    pageTitle: 'Turndown Audit',
    timestampMs: 1_700_000_000_040,
  });

  // Preserve whitespace-pre-wrap user multiline prompt indentation
  assert.ok(record.markdownContent.includes('First line\n  Indented line'));
  // Flanking whitespace hoisted cleanly around delimiters without collapsing or doubling
  assert.ok(record.markdownContent.includes('foo *bar* baz **qux** !'));
  // Exact shortest-unused backtick delimiter + extra space padding
  assert.ok(record.markdownContent.includes('`` `single` ``'));
  assert.ok(record.markdownContent.includes('``` ` and `` ```'));
  assert.ok(record.markdownContent.includes('` ``both`` `'));
  // Link parenthesis escaping + title + image alt bracket escaping + space URL <...>
  assert.ok(record.markdownContent.includes('See [link text](https://en.wikipedia.org/wiki/Foo_\\(bar\\) "Wiki Entry")'));
  assert.ok(record.markdownContent.includes('![My \\[diagram\\]](<https://cdn.example.com/a b.png> "Arch")'));
  // Multi-paragraph blockquote
  assert.ok(record.markdownContent.includes('> Quote para 1\n>\n> Quote para 2'));
  // <ol start="5"> + multi-paragraph <li> continuation + CommonMark nested <ol> indent (3 spaces for "6. ")
  assert.ok(record.markdownContent.includes('5. Fifth item\n\n   Continuation detail'));
  assert.ok(record.markdownContent.includes('6. Sixth item\n   1. Nested numbered'));
  // Rich table cell formatting (preserves inline code + escaped pipe + link)
  assert.ok(record.markdownContent.includes('| `a\\|b` | [Docs](https://example.com/x_\\(y\\)) |'));
  // Preserves language-c++ and internal blank lines inside <pre>
  assert.ok(record.markdownContent.includes('```c++\nint main() {\n\n  return 0;\n}\n```'));

  // Verify Kotlin extractor & test suite mirror every new Turndown helper
  const readApp = (relPath: string) =>
    fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');
  const extractorKt = readApp('app/src/main/java/com/multiai/browser/scraper/TranscriptExtractor.kt');
  const testKt = readApp('app/src/test/java/com/multiai/browser/TranscriptExtractorTest.kt');
  assert.ok(extractorKt.includes('formatTurndownInlineCode'));
  assert.ok(extractorKt.includes('escapeTurndownLinkDest'));
  assert.ok(extractorKt.includes('wrapInlineDelimiter'));
  assert.ok(extractorKt.includes('extractCellInlineMarkdown'));
  assert.ok(testKt.includes('tier2ExtractionScriptAppliesTurndownWhitespaceFlankingInlineCodeListsImagesAndTables'));
});

test('Subsystem 3 upgrade: fence-aware chunking, dynamic fences, Smart Code Folding, prose-only constraints, verbose log scrub & multi-hop stability', () => {
  // 1. Dynamic safe code fence when body contains triple backticks
  const wrapped = wrapWithSafeCodeFence('markdown', 'Example:\n```json\n{"a":1}\n```');
  assert.ok(wrapped.startsWith('````markdown\n'));
  assert.ok(wrapped.endsWith('\n````'));

  // 2. Fence-aware chunk splitting closes and re-opens fences around oversized code blocks
  const longCode = Array.from({ length: 35 }, (_, i) =>
    `export function helper${i}(v: string): string { return \`row_${i}_\${v.trim()}\`; }`
  ).join('\n');
  const oversizedTurn = `## ChatGPT\n\nCode output:\n\n\`\`\`ts\n${longCode}\n\`\`\``;
  const chunks = splitMarkdownIntoChunks(oversizedTurn, 700);
  assert.ok(chunks.length >= 2);
  assert.ok(chunks[0].trimEnd().endsWith('```'));
  assert.ok(chunks[1].startsWith('```ts'));

  // 3. Noise sanitizer removes ANSI escape sequences & collapses >60-line raw log blocks outside code
  const ansiAndLogs = [
    '## User',
    '',
    '\u001b[32mPASS\u001b[0m Must keep CookieManager partitioned.',
    ...Array.from({ length: 75 }, (_, i) => `TRACE frame=${i} buffer ok`),
  ].join('\n');
  const scrubbed = sanitizeTranscriptNoise(ansiAndLogs);
  assert.equal(scrubbed.includes('\u001b[32m'), false);
  assert.ok(scrubbed.includes('verbose log lines omitted'));
  assert.ok(scrubbed.includes('Must keep CookieManager partitioned.'));

  // 4. Smart Code Folding & prose-only Section 2 extraction (no interface leakage from fenced blocks)
  const manyCodeTurns: string[] = [
    '## User\n\nBuild AuthPool.ts. Must keep CookieManager partitioned.',
  ];
  for (let i = 1; i <= 4; i += 1) {
    manyCodeTurns.push(
      `## ChatGPT\n\nImplemented step ${i}:\n\n\`\`\`ts\n// file: Module${i}.ts\nexport interface Config${i} { ok: boolean }\nexport class Worker${i} {\n  run(): void {}\n}\n\`\`\``
    );
    manyCodeTurns.push(`## User\n\nProceed to module ${i + 1}.`);
  }
  manyCodeTurns.push(
    '## ChatGPT\n\n````markdown\n```json\n{"ok":true}\n```\n````'
  );
  // 4. Sanitizer preserves nested dynamic fences while keeping prose constraints intact
  const cleanedCodeAndConstraints = sanitizeTranscriptNoise(manyCodeTurns.join('\n---\n'));
  assert.ok(cleanedCodeAndConstraints.includes('Must keep CookieManager partitioned.'));
  assert.ok(cleanedCodeAndConstraints.includes('````markdown'));

  // 5. Configurable verbatimTailTurns sanitizes into [2..12]
  assert.equal(sanitizeCompressionSettings({ verbatimTailTurns: 99 }).verbatimTailTurns, 12);
  assert.equal(sanitizeCompressionSettings({ verbatimTailTurns: 1 }).verbatimTailTurns, 2);

  // 6. Heading normalization + <think> scrub + bloat rejection in validateAndRepairExternalSummary
  const repaired = validateAndRepairExternalSummary({
    candidateBrief: [
      '<think>internal scratchpad</think>',
      '### 1. Core Objective',
      'Build multi-account AI browser.',
      '### 2. Locked Decisions',
      'Keep cookies partitioned.',
      '### 3. Exact Technical State',
      'compressionEngine.ts verified.',
      '### 4. Unresolved Bugs',
      'None.',
      '### 5. Immediate Next Action',
      'Finish verification.',
    ].join('\n'),
    cleanTranscript: '## User\n\nBuild app.\n\n---\n\n## Claude\n\nDone.',
    combinedInput: '## User\n\nBuild app.\n\n---\n\n## Claude\n\nDone.',
    providerLabel: 'Claude #1',
    targetBudgetChars: 12_000,
    verbatimTailTurns: 2,
  });
  assert.ok(repaired);
  assert.equal(repaired.includes('internal scratchpad'), false);
  assert.ok(hasFiveSectionHeadings(repaired));
  assert.ok(repaired.includes('### Verbatim Tail Window (Last 2 Turns — 100% Untouched)'));
});

test('Subsystem 3 upgrade: reasoning model max_completion_tokens, empty/429 retry, 413 overflow compaction recovery, and Kotlin sync', async () => {
  const sampleMd = [
    '## User\n\nSummarize SessionIsolationManager.kt changes.',
    '## ChatGPT\n\nUpdated CookieManager partitioning.',
  ].join('\n---\n');

  const validSummary = [
    '## 1. Core Objective & Current Goal',
    'Maintain cookie isolation.',
    '## 2. Locked Decisions & Constraints',
    'No shared cookies across slots.',
    '## 3. Exact Technical State (Code, File Paths, Variables, APIs)',
    'SessionIsolationManager.kt',
    '## 4. Unresolved Bugs / Edge Cases',
    'None.',
    '## 5. Immediate Next Action',
    'Continue session.',
  ].join('\n\n');

  const originalFetch = globalThis.fetch;
  try {
    // A: o3-mini uses max_completion_tokens & omits temperature; retries on empty response
    const capturedBodies: Array<Record<string, unknown>> = [];
    let attemptCount = 0;
    globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
      attemptCount += 1;
      capturedBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
      if (attemptCount === 1) {
        return new Response(JSON.stringify({ choices: [{ message: { content: '   ' } }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ choices: [{ message: { content: validSummary } }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const reasoningRes = await compressTranscriptWithSettings({
      markdown: sampleMd,
      providerLabel: 'ChatGPT #1',
      sourceUrl: 'https://chatgpt.com/c/o3',
      settings: sanitizeCompressionSettings({
        summarizationMode: 'external_api',
        providerFormat: 'openai_compatible',
        baseUrl: 'https://api.example.test/v1',
        apiKey: 'sk-test',
        modelName: 'o3-mini',
        targetBudgetChars: 8_000,
      }),
    });
    assert.equal(reasoningRes.compressionMode, 'live-api');
    assert.equal(attemptCount, 2);
    assert.equal(capturedBodies[0].max_tokens, undefined);
    assert.equal(capturedBodies[0].temperature, undefined);
    assert.ok(typeof capturedBodies[0].max_completion_tokens === 'number');

    // B: 413 Context Overflow triggers pre-compaction/split retry and succeeds cleanly
    const longInput = Array.from({ length: 12 }, (_, i) =>
      `## User\n\nTask ${i}: inspect WebViewPool.kt.\n\n---\n\n## Claude\n\nDetails ${i}: ` + 'x'.repeat(300)
    ).join('\n---\n');
    let overflowCalls = 0;
    globalThis.fetch = (async () => {
      overflowCalls += 1;
      if (overflowCalls === 1) {
        return new Response('Payload Too Large: maximum context length exceeded', { status: 413 });
      }
      return new Response(JSON.stringify({ choices: [{ message: { content: validSummary } }] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const overflowRecovered = await compressTranscriptWithSettings({
      markdown: longInput,
      providerLabel: 'Claude #1',
      sourceUrl: 'https://claude.ai/c/413',
      settings: sanitizeCompressionSettings({
        summarizationMode: 'external_api',
        providerFormat: 'openai_compatible',
        baseUrl: 'https://api.example.test/v1',
        apiKey: 'sk-test',
        modelName: 'gpt-4o-mini',
        chunkSizeChars: 12_000,
        targetBudgetChars: 8_000,
      }),
    });
    assert.equal(overflowRecovered.compressionMode, 'live-api');
    assert.ok(overflowCalls >= 2);
  } finally {
    globalThis.fetch = originalFetch;
  }

  // Verify Kotlin source files stay synced & CI guardrails untouched
  const readApp = (relPath: string) =>
    fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');
  const compServiceKt = readApp('app/src/main/java/com/multiai/browser/scraper/CompressionService.kt');
  const repoKt = readApp('app/src/main/java/com/multiai/browser/data/settings/CompressionSettingsRepository.kt');
  const settingsKt = readApp('app/src/main/java/com/multiai/browser/ui/SettingsScreen.kt');
  const compTestKt = readApp('app/src/test/java/com/multiai/browser/CompressionServiceTest.kt');

  assert.ok(compServiceKt.includes('wrapWithSafeCodeFence'));
  assert.ok(compServiceKt.includes('splitOversizedBlockFenceAware'));
  assert.ok(compServiceKt.includes('ContextOverflowException'));
  assert.ok(compServiceKt.includes('usesMaxCompletionTokens'));
  assert.ok(compServiceKt.includes('normalizeSectionHeadings'));
  assert.ok(repoKt.includes('verbatimTailTurns'));
  assert.ok(settingsKt.includes('Verbatim Tail Window (turns)'));
  assert.ok(compTestKt.includes('fenceAwareChunkingClosesAndReopensLargeCodeBlocksAndSelectsDynamicFences'));
  assert.ok(compTestKt.includes('scrubsDetailsThinkingUnwrapsOuterMarkdownFenceAndValidatesFiveSections'));

  assert.ok(readApp('gradle/libs.versions.toml').includes('org.jetbrains.kotlin.plugin.compose'));
  assert.ok(readApp('gradle/wrapper/gradle-wrapper.properties').includes('gradle-8.9-bin.zip'));
  assert.ok(readApp('app/src/main/java/com/multiai/browser/ui/components/BrowserBars.kt').includes('@file:OptIn(ExperimentalMaterial3Api::class)'));
  assert.ok(readApp('app/build.gradle.kts').includes('isReturnDefaultValues = true'));
});

test('Subsystem 4 hardening: file-chooser filter, iframe/visibility guards, IME compositionend, Trusted <p> DOM, and pasteHandled sync with Kotlin', () => {
  assert.equal(isFileChooserCompatibleWithMarkdown(null), true);
  assert.equal(isFileChooserCompatibleWithMarkdown([]), true);
  assert.equal(isFileChooserCompatibleWithMarkdown(['*/*', 'image/*']), true);
  assert.equal(isFileChooserCompatibleWithMarkdown(['.md, text/markdown']), true);
  assert.equal(isFileChooserCompatibleWithMarkdown(['image/*', 'audio/*']), false);

  const jsonPath = path.resolve(process.cwd(), 'app/src/main/assets/scraper_profiles.json');
  const config = parseScraperConfigJson(fs.readFileSync(jsonPath, 'utf-8'));
  const geminiProfile = resolveScraperProfile(config, 'gemini');
  assert.ok(geminiProfile.inputSelectors.includes("rich-textarea div.ql-editor[contenteditable='true']"));

  // Iframe traversal + inert/aria-disabled skipping + Trusted-Types-safe <p> DOM build
  const events: Array<{ type: string; composed?: boolean }> = [];
  const createdNodes: Array<{ tag: string; children: unknown[] }> = [];
  const classRemoved: string[] = [];

  const frameDoc = {
    defaultView: {
      Event: class FakeEvent {
        type: string;
        composed?: boolean;
        constructor(type: string, init?: { composed?: boolean }) {
          this.type = type;
          this.composed = init?.composed;
        }
      },
      InputEvent: class FakeInputEvent {
        type: string;
        composed?: boolean;
        constructor(type: string, init?: { composed?: boolean }) {
          this.type = type;
          this.composed = init?.composed;
        }
      },
      KeyboardEvent: class FakeKeyboardEvent {
        type: string;
        composed?: boolean;
        constructor(type: string, init?: { composed?: boolean }) {
          this.type = type;
          this.composed = init?.composed;
        }
      },
      CompositionEvent: class FakeCompositionEvent {
        type: string;
        composed?: boolean;
        constructor(type: string, init?: { composed?: boolean }) {
          this.type = type;
          this.composed = init?.composed;
        }
      },
      getSelection: () => ({
        removeAllRanges() {},
        addRange() {},
      }),
    },
    createRange: () => ({
      selectNodeContents() {},
      collapse() {},
    }),
    execCommand: () => false,
    createElement(tag: string) {
      const node = {
        tagName: tag.toUpperCase(),
        children: [] as unknown[],
        appendChild(child: unknown) {
          this.children.push(child);
          return child;
        },
      };
      if (tag === 'p') createdNodes.push({ tag, children: node.children });
      return node;
    },
    createTextNode(text: string) {
      return { nodeType: 3, textContent: text };
    },
    querySelectorAll: () => [],
  } as unknown as Document;

  const qlChildren: unknown[] = [{ existing: true }];
  const fakeQuillEditor = {
    tagName: 'DIV',
    disabled: false,
    ownerDocument: frameDoc,
    classList: {
      remove(cls: string) {
        classRemoved.push(cls);
      },
    },
    getAttribute: () => null,
    hasAttribute: () => false,
    closest: () => null,
    getBoundingClientRect: () => ({ width: 320, height: 80 }),
    get firstChild() {
      return qlChildren[0] ?? null;
    },
    removeChild(child: unknown) {
      const idx = qlChildren.indexOf(child);
      if (idx >= 0) qlChildren.splice(idx, 1);
    },
    appendChild(child: unknown) {
      qlChildren.push(child);
      return child;
    },
    focus() {},
    scrollIntoView() {},
    dispatchEvent(evt: Event & { composed?: boolean }) {
      events.push({ type: evt.type, composed: evt.composed });
      return true;
    },
  };

  const disabledHiddenTarget = {
    tagName: 'DIV',
    disabled: false,
    getAttribute: (name: string) => (name === 'aria-disabled' ? 'true' : null),
    hasAttribute: () => true,
  };

  const fakeIframe = {
    tagName: 'IFRAME',
    contentDocument: {
      querySelectorAll(sel: string) {
        if (sel === "rich-textarea div.ql-editor[contenteditable='true']") {
          return [disabledHiddenTarget, fakeQuillEditor];
        }
        return [];
      },
    },
  };

  const rootContainer = {
    ownerDocument: frameDoc,
    querySelectorAll(sel: string) {
      if (sel === '*') return [fakeIframe];
      return [];
    },
  } as unknown as Element;

  assert.equal(isPromptInputReadyInDom(rootContainer, geminiProfile), true);
  const injectRes = injectPromptIntoDomContainer({
    container: rootContainer,
    profile: geminiProfile,
    promptText: 'Line 1\n\nLine 2',
  });
  assert.equal(injectRes.injected, true);
  assert.equal(injectRes.contentLength, 'Line 1\n\nLine 2'.length);
  assert.ok(classRemoved.includes('ql-blank'));
  assert.equal(createdNodes.length, 3);
  assert.ok(events.some((e) => e.type === 'compositionend' && e.composed === true));
  assert.ok(events.some((e) => e.type === 'input' && e.composed === true));
  assert.ok(events.some((e) => e.type === 'change' && e.composed === true));
  assert.ok(events.some((e) => e.type === 'keyup' && e.composed === true));

  // Compatible file-input filtering + !pasteHandled drag-drop fallback
  const imageOnlyInput = {
    disabled: false,
    getAttribute: (name: string) => (name === 'accept' ? 'image/*,video/*' : null),
    dispatchEvent() {
      throw new Error('Should not attach .md to image/* input');
    },
  } as unknown as Element;
  assert.equal(isCompatibleFileInput(imageOnlyInput), false);

  const dropEvents: string[] = [];
  const dropContainer = {
    ownerDocument: null,
    querySelector: () => null,
    querySelectorAll(sel: string) {
      if (sel.includes("input[type='file']")) return [imageOnlyInput];
      if (sel.includes('dropzone')) {
        return [
          {
            dispatchEvent(evt: Event) {
              dropEvents.push(evt.type);
              return true;
            },
          },
        ];
      }
      return [];
    },
  } as unknown as Element;

  const attachRes = attachMarkdownFileToDomContainer({
    container: dropContainer,
    profile: geminiProfile,
    fileName: 'handoff.md',
    fileContent: '# Handoff',
  });
  assert.equal(attachRes.inputMatched, false);
  assert.equal(attachRes.matchedInputCount, 0);
  assert.equal(attachRes.dropped, true);
  assert.deepEqual(dropEvents, ['dragenter', 'dragover', 'drop']);

  // Verify Kotlin Subsystem 4 files + CI guardrails stay synced
  const readApp = (relPath: string) =>
    fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');
  const injectorKt = readApp('app/src/main/java/com/multiai/browser/scraper/HandoffInjector.kt');
  const webViewPoolKt = readApp('app/src/main/java/com/multiai/browser/webview/WebViewPool.kt');
  const vmKt = readApp('app/src/main/java/com/multiai/browser/ui/BrowserViewModel.kt');
  const injectorTestKt = readApp('app/src/test/java/com/multiai/browser/HandoffInjectorTest.kt');
  const projectFilesTs = readApp('src/data/androidProjectFiles.ts');

  assert.ok(injectorKt.includes('isFileChooserCompatibleWithMarkdown'));
  assert.ok(injectorKt.includes('applyTrustedParagraphDom'));
  assert.ok(injectorKt.includes('didApplyPrompt'));
  assert.ok(injectorKt.includes('compositionend'));
  assert.ok(injectorKt.includes('isCompatibleFileInput'));
  assert.ok(!injectorKt.includes('.submit('));
  assert.ok(webViewPoolKt.includes('destroyedTabIds.contains(tabId)'));
  assert.ok(webViewPoolKt.includes('resolveEditableTarget'));
  assert.ok(vmKt.includes('HandoffInjector.isFileChooserCompatibleWithMarkdown'));
  assert.ok(vmKt.includes('HandoffInjector.parseAttachmentResult'));
  assert.ok(injectorTestKt.includes('upgradedScriptsCoverIframeTraversalVisibilityGuardsImeTrustedParagraphsAndMarkdownFileFilter'));
  assert.ok(projectFilesTs.includes('Trusted-Types <p> fallback'));
  assert.ok(readApp('gradle/libs.versions.toml').includes('org.jetbrains.kotlin.plugin.compose'));
  assert.ok(readApp('gradle/wrapper/gradle-wrapper.properties').includes('gradle-8.9-bin.zip'));
  assert.ok(readApp('app/src/main/java/com/multiai/browser/ui/components/BrowserBars.kt').includes('@file:OptIn(ExperimentalMaterial3Api::class)'));
  assert.ok(readApp('app/build.gradle.kts').includes('isReturnDefaultValues = true'));
});

test('DeepSeek Exporter Tier 1 & Tier 2 parity: envelope validation, FILE fragments, <think> strip, SEARCH citations, cache_version=0, and Kotlin sync', async () => {
  const errRes = parseDeepSeekHistoryJson({
    jsonText: JSON.stringify({
      code: 0,
      data: { biz_code: 401, biz_msg: 'Unauthorized', biz_data: null },
    }),
  });
  assert.equal(errRes, null);

  const missingParentPayload = JSON.stringify({
    code: 0,
    data: {
      biz_code: 0,
      biz_data: {
        chat_session: { title: 'Untitled Chat', current_message_id: 4 },
        chat_messages: [
          // message_id 1 intentionally omitted to verify missing-parent stop guard
          {
            message_id: 2,
            parent_id: 1,
            role: 'USER',
            fragments: [{ type: 'FILE', file_name: 'crash_trace.txt' }],
          },
          {
            message_id: 3,
            parent_id: 2,
            role: 'ASSISTANT',
            fragments: [{ type: 'RESPONSE', content: 'UNSELECTED_REGENERATION' }],
          },
          {
            message_id: 4,
            parent_id: 2,
            role: 'ASSISTANT',
            fragments: [
              {
                type: 'SEARCH',
                content: 'Found 3 web pages',
                results: [
                  {
                    cite_index: 1,
                    title: 'Android CookieManager',
                    site_name: 'Android Developers',
                    url: 'https://developer.android.com/reference/android/webkit/CookieManager',
                  },
                ],
              },
              { type: 'THINK', content: 'SECRET_COT' },
              {
                type: 'RESPONSE',
                content: '<think>INLINE_R1_THINK</think>Use `CookieManager.getInstance()` [citation:1].',
              },
            ],
          },
        ],
      },
    },
  });

  const parsed = parseDeepSeekHistoryJson({
    jsonText: missingParentPayload,
    fallbackTitle: 'Cookie Debug',
    fallbackUrl: 'https://chat.deepseek.com/a/chat/s/ds-tree',
    timestampMs: 1_700_000_000_050,
  });
  assert.ok(parsed);
  assert.equal(parsed.pageTitle, 'Cookie Debug');
  assert.equal(parsed.messageCount, 2);
  assert.ok(parsed.markdownContent.includes('- Attachment: crash_trace.txt'));
  assert.equal(parsed.markdownContent.includes('UNSELECTED_REGENERATION'), false);
  assert.equal(parsed.markdownContent.includes('Found 3 web pages'), false);
  assert.equal(parsed.markdownContent.includes('SECRET_COT'), false);
  assert.equal(parsed.markdownContent.includes('INLINE_R1_THINK'), false);
  assert.equal(parsed.markdownContent.includes('[citation:1]'), false);
  assert.ok(
    parsed.markdownContent.includes(
      '([Android Developers](<https://developer.android.com/reference/android/webkit/CookieManager>))'
    )
  );
  assert.ok(parsed.markdownContent.includes('**Sources:**'));
  assert.ok(
    parsed.markdownContent.includes(
      '- [Android Developers](<https://developer.android.com/reference/android/webkit/CookieManager>)'
    )
  );

  // tryFetchSessionApiTranscript passes cache_version=0 and Accept: application/json
  let capturedUrl = '';
  let capturedHeaders: Record<string, string> = {};
  const fetched = await tryFetchSessionApiTranscript({
    providerId: 'deepseek',
    sourceUrl: 'https://chat.deepseek.com/a/chat/s/abc-123',
    pageTitle: 'DeepSeek',
    fetchFn: (async (url: RequestInfo | URL, init?: RequestInit) => {
      capturedUrl = String(url);
      capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
      return new Response(
        JSON.stringify({
          code: 0,
          data: {
            biz_code: 0,
            biz_data: {
              chat_session: { title: 'Live Fetch', current_message_id: 'u1' },
              chat_messages: [
                {
                  message_id: 'u1',
                  parent_id: null,
                  role: 'USER',
                  fragments: [{ type: 'REQUEST', content: 'Explain OAuth isolation' }],
                },
              ],
            },
          },
        }),
        { status: 200 }
      );
    }) as typeof fetch,
  });
  assert.ok(fetched);
  assert.ok(capturedUrl.includes('cache_version=0'));
  assert.equal(capturedHeaders.Accept, 'application/json');

  // Verify DeepSeek Kotlin + scraper_profiles.json + Test + projectFiles sync
  const readApp = (relPath: string) =>
    fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');
  const extractorKt = readApp('app/src/main/java/com/multiai/browser/scraper/TranscriptExtractor.kt');
  const profilesJson = readApp('app/src/main/assets/scraper_profiles.json');
  const extractorTestKt = readApp('app/src/test/java/com/multiai/browser/TranscriptExtractorTest.kt');
  assert.ok(extractorKt.includes('DEEPSEEK_THINK_TAG_REGEX'));
  assert.ok(extractorKt.includes('DEEPSEEK_CITATION_REGEX'));
  assert.ok(extractorKt.includes('cache_version=0'));
  assert.ok(extractorKt.includes('biz_code'));
  assert.ok(profilesJson.includes('.ds-thinking'));
  assert.ok(profilesJson.includes('.ds-markdown-cite'));
  assert.ok(extractorTestKt.includes('deepSeekTier1HandlesEnvelopeValidationBranchesFilesThinkTagsAndSearchCitations'));
});

test('Pillar 2: Cross-chat chain isolation resets stale relay chains across chat URLs while preserving fresh-chat continuations', () => {
  assert.equal(normalizeConversationChainKey('https://chatgpt.com/'), 'chatgpt.com:/__fresh__');
  assert.equal(normalizeConversationChainKey('https://www.chatgpt.com/new?utm=1'), 'chatgpt.com:/__fresh__');
  assert.equal(normalizeConversationChainKey('https://gemini.google.com/app#hash'), 'gemini.google.com:/__fresh__');
  assert.equal(normalizeConversationChainKey('https://claude.ai/chat/new'), 'claude.ai:/__fresh__');
  assert.equal(normalizeConversationChainKey('https://chatgpt.com/c/thread-1/'), 'chatgpt.com:/c/thread-1');

  let state = createInitialBrowserState();
  state = navigateTab(state, 'chatgpt-1', 'https://chatgpt.com/c/thread-1', 'Thread 1');
  state = assignRelayChainToTab(state, 'chatgpt-1', 'chain_1', 2, '## 1. Core Objective\nBrief 1');
  assert.equal(state.tabs['chatgpt-1'].activeChainId, 'chain_1');
  assert.equal(state.tabs['chatgpt-1'].nextHopNumber, 2);

  // Navigating to a different conversation thread clears stale chain state
  state = navigateTab(state, 'chatgpt-1', 'https://chatgpt.com/c/thread-2', 'Thread 2');
  assert.equal(state.tabs['chatgpt-1'].activeChainId, null);
  assert.equal(state.tabs['chatgpt-1'].nextHopNumber, 1);
  assert.equal(state.tabs['chatgpt-1'].previousHandoffBrief, null);

  // Starting a fresh target chat for continuation preserves chain across /__fresh__ -> /c/new-thread
  state = startFreshChatTab(state, 'chatgpt-1');
  state = assignRelayChainToTab(state, 'chatgpt-1', 'chain_2', 3, '## 1. Core Objective\nBrief 2');
  assert.equal(state.tabs['chatgpt-1'].pendingChainContinuation, true);
  state = navigateTab(state, 'chatgpt-1', 'https://chatgpt.com/c/new-thread-99', 'Continued');
  assert.equal(state.tabs['chatgpt-1'].activeChainId, 'chain_2');
  assert.equal(state.tabs['chatgpt-1'].nextHopNumber, 3);
  assert.equal(state.tabs['chatgpt-1'].pendingChainContinuation, false);

  // Clicking Home resets stale chain state cleanly
  state = resetTabHome(state, 'chatgpt-1');
  assert.equal(state.tabs['chatgpt-1'].activeChainId, null);
  assert.equal(state.tabs['chatgpt-1'].nextHopNumber, 1);
  assert.equal(state.tabs['chatgpt-1'].previousHandoffBrief, null);
});

test('Pillar 3 & 4: SingleFile IntersectionObserver hook, Gemini English/Arabic heading stripping, and Kotlin share escape stay synced', () => {
  assert.ok(SINGLEFILE_INTERSECTION_HOOK_SCRIPT.includes('IntersectionObserver'));
  assert.ok(SINGLEFILE_INTERSECTION_HOOK_SCRIPT.includes('__multiAiTriggerAllIntersections'));
  const hydrScript = buildScrollUpHydrationScript(18_000);
  assert.ok(hydrScript.includes('__multiAiTriggerAllIntersections'));
  assert.ok(hydrScript.includes('single-file-lazy-loaded'));
  assert.ok(hydrScript.includes('attributes: true'));

  // Minimal DOM simulating Gemini English + Arabic screen-reader headings
  type MockNode = {
    nodeType: number;
    tagName?: string;
    attrs?: Record<string, string>;
    text?: string;
    childNodes: MockNode[];
    parent?: MockNode;
    el?: Element;
  };
  const h = (tag: string, attrs: Record<string, string> = {}, children: Array<MockNode | string> = []): MockNode => {
    const node: MockNode = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      attrs,
      childNodes: children.map((c) => (typeof c === 'string' ? { nodeType: 3, text: c, childNodes: [] } : c)),
    };
    node.childNodes.forEach((c) => { c.parent = node; });
    return node;
  };
  const allNodes: MockNode[] = [];
  const idxTree = (n: MockNode) => {
    if (n.nodeType === 1) allNodes.push(n);
    n.childNodes.forEach((c) => { c.parent = n; idxTree(c); });
  };
  const getTxt = (n: MockNode): string => (n.nodeType === 3 ? n.text ?? '' : n.childNodes.map(getTxt).join(''));
  const matches = (raw: MockNode, selList: string): boolean =>
    raw.nodeType === 1 &&
    selList.split(',').map((s) => s.trim()).filter(Boolean).some((part) => {
      if (part.startsWith('.')) return (raw.attrs?.class ?? '').split(/\s+/).includes(part.slice(1));
      if (part === "[class*='visually-hidden']") return (raw.attrs?.class ?? '').includes('visually-hidden');
      if (/^[a-z0-9-]+$/i.test(part)) return raw.tagName?.toLowerCase() === part.toLowerCase();
      return false;
    });
  const wrap = (raw: MockNode): Element => {
    if (raw.el) return raw.el;
    const elApi = {
      get nodeType() { return raw.nodeType; },
      get tagName() { return raw.tagName ?? ''; },
      get className() { return raw.attrs?.class ?? ''; },
      get nodeValue() { return raw.text ?? ''; },
      get textContent() { return getTxt(raw); },
      get childNodes() { return raw.childNodes.map(wrap); },
      get children() { return raw.childNodes.filter((c) => c.nodeType === 1).map(wrap); },
      hasAttribute: (k: string) => Boolean(raw.attrs && k in raw.attrs),
      getAttribute: (k: string) => raw.attrs?.[k] ?? null,
      matches: (s: string) => matches(raw, s),
      closest: (s: string) => {
        let cur: MockNode | undefined = raw;
        while (cur) {
          if (cur.nodeType === 1 && matches(cur, s)) return wrap(cur);
          cur = cur.parent;
        }
        return null;
      },
      contains: (other: Element) => {
        let cur: MockNode | undefined = (other as unknown as { __raw: MockNode }).__raw;
        while (cur) {
          if (cur === raw) return true;
          cur = cur.parent;
        }
        return false;
      },
      compareDocumentPosition: (other: Element) => {
        const i1 = allNodes.indexOf(raw);
        const i2 = allNodes.indexOf((other as unknown as { __raw: MockNode }).__raw);
        return i1 < i2 ? 4 : i1 > i2 ? 2 : 0;
      },
      querySelector: (s: string) => elApi.querySelectorAll(s)[0] ?? null,
      querySelectorAll: (s: string) => {
        const out: Element[] = [];
        const walk = (c: MockNode) => {
          for (const ch of c.childNodes) {
            if (ch.nodeType === 1) {
              if (matches(ch, s)) out.push(wrap(ch));
              walk(ch);
            }
          }
        };
        walk(raw);
        return out;
      },
      cloneNode: (deep?: boolean): Element => {
        const clone = (n: MockNode): MockNode => {
          const copy: MockNode = {
            nodeType: n.nodeType,
            tagName: n.tagName,
            attrs: n.attrs ? { ...n.attrs } : undefined,
            text: n.text,
            childNodes: deep ? n.childNodes.map(clone) : [],
          };
          copy.childNodes.forEach((c) => { c.parent = copy; });
          return copy;
        };
        return wrap(clone(raw));
      },
      remove: () => {
        if (!raw.parent) return;
        raw.parent.childNodes = raw.parent.childNodes.filter((c) => c !== raw);
        raw.parent = undefined;
      },
      __raw: raw,
    };
    raw.el = elApi as unknown as Element;
    return raw.el;
  };

  const gemTree = h('div', {}, [
    h('user-query', {}, [
      h('span', { class: 'cdk-visually-hidden' }, ['You said']),
      h('p', {}, ['How to configure Room DB?']),
    ]),
    h('model-response', {}, [
      h('h2', { class: 'visually-hidden' }, ['Gemini said']),
      h('p', {}, ['Define an @Database abstract class.']),
    ]),
    h('user-query', {}, [
      h('p', {}, ['أنت قلت']),
      h('p', {}, ['ما هو أفضل حل؟']),
    ]),
    h('model-response', {}, [
      h('p', {}, ['قال Gemini']),
      h('p', {}, ['استخدم Room مع Coroutines.']),
    ]),
  ]);
  idxTree(gemTree);

  const config = parseScraperConfigJson(
    fs.readFileSync(path.resolve(process.cwd(), 'app/src/main/assets/scraper_profiles.json'), 'utf-8')
  );
  const gemRec = extractTranscriptFromDomContainer({
    container: wrap(gemTree),
    profile: resolveScraperProfile(config, 'gemini'),
    sourceUrl: 'https://gemini.google.com/app/test-headings',
    pageTitle: 'Gemini Headings',
    timestampMs: 1_700_000_000_060,
  });

  assert.equal(gemRec.messageCount, 4);
  assert.equal(gemRec.markdownContent.includes('You said'), false);
  assert.equal(gemRec.markdownContent.includes('Gemini said'), false);
  assert.equal(gemRec.markdownContent.includes('أنت قلت'), false);
  assert.equal(gemRec.markdownContent.includes('قال Gemini'), false);
  assert.ok(gemRec.markdownContent.includes('How to configure Room DB?'));
  assert.ok(gemRec.markdownContent.includes('Define an @Database abstract class.'));
  assert.ok(gemRec.markdownContent.includes('ما هو أفضل حل؟'));
  assert.ok(gemRec.markdownContent.includes('استخدم Room مع Coroutines.'));

  const readApp = (relPath: string) =>
    fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');
  const extractorKt = readApp('app/src/main/java/com/multiai/browser/scraper/TranscriptExtractor.kt');
  assert.ok(extractorKt.includes("routes/share.${'$'}shareId.(${'$'}action)"));
  const extractorTestKt = readApp('app/src/test/java/com/multiai/browser/TranscriptExtractorTest.kt');
  assert.ok(extractorTestKt.includes('singleFileIntersectionHookGeminiHeadingsAndEscapedShareRouteStaySynced'));
});

test('Web-Tab AI summarizer keeps background WebView active, polls 1000ms with 2.5s stability, and removes QuotaTriggerConfig', () => {
  let state = createInitialBrowserState();
  state = selectBrowserTab(state, 'claude-1');
  state = setTabBusySummarizing(state, 'chatgpt-1', true);
  state = touchLruPoolForBackgroundTab(state, 'chatgpt-1', 'claude-1');

  assert.equal(state.tabs['chatgpt-1'].isBusySummarizing, true);
  assert.equal(state.tabs['chatgpt-1'].isPaused, false);
  assert.equal(shouldKeepWebViewActive('chatgpt-1', 'claude-1', ['chatgpt-1']), true);

  // Even activating a 3rd tab must not evict the busy summarizer tab
  state = touchLruPoolForBackgroundTab(state, 'gemini-1', 'claude-1');
  assert.equal(state.tabs['chatgpt-1'].isInitialized, true);
  assert.equal(state.tabs['chatgpt-1'].isPaused, false);

  state = setTabBusySummarizing(state, 'chatgpt-1', false);
  assert.equal(state.tabs['chatgpt-1'].isBusySummarizing, false);
  assert.equal(state.tabs['chatgpt-1'].isPaused, true);

  const sampleBrief = [
    '## 1. Core Objective & Current Goal',
    'Keep Web-Tab AI polling alive.',
    '## 2. Locked Decisions & Constraints',
    'Never call onPause on busy summarizer.',
    '## 3. Exact Technical State (Code, File Paths, Variables, APIs)',
    '`WebViewPool.kt`, `BrowserViewModel.kt`, `CompressionService.kt`',
    '## 4. Unresolved Bugs / Edge Cases',
    'None.',
    '## 5. Immediate Next Action',
    'Run unit tests and APK build.',
  ].join('\n');

  const noNewTurn = evaluateWebTabResponseCompletion({
    initialTurnCount: 1,
    currentTurnCount: 1,
    latestAssistantText: sampleBrief,
    isStreaming: false,
    lastObservedLength: -1,
    lastLengthChangedAtMs: 0,
    nowMs: 1_000,
  });
  assert.equal(noNewTurn.shouldReturnNow, false);

  const tooShort = evaluateWebTabResponseCompletion({
    initialTurnCount: 1,
    currentTurnCount: 2,
    latestAssistantText: 'Thinking...',
    isStreaming: false,
    lastObservedLength: -1,
    lastLengthChangedAtMs: 0,
    nowMs: 1_000,
  });
  assert.equal(tooShort.shouldReturnNow, false);

  const stillStreaming = evaluateWebTabResponseCompletion({
    initialTurnCount: 1,
    currentTurnCount: 2,
    latestAssistantText: sampleBrief,
    isStreaming: true,
    lastObservedLength: -1,
    lastLengthChangedAtMs: 1_000,
    nowMs: 2_000,
  });
  assert.equal(stillStreaming.shouldReturnNow, false);

  const stableStreaming = evaluateWebTabResponseCompletion({
    initialTurnCount: 1,
    currentTurnCount: 2,
    latestAssistantText: sampleBrief,
    isStreaming: true,
    lastObservedLength: stillStreaming.nextLastLength,
    lastLengthChangedAtMs: stillStreaming.nextLastChangedAtMs,
    nowMs: 4_500,
  });
  assert.equal(stableStreaming.shouldReturnNow, true);
  assert.equal(stableStreaming.extractedReply, sampleBrief);

  const doneNoStopBtn = evaluateWebTabResponseCompletion({
    initialTurnCount: 1,
    currentTurnCount: 2,
    latestAssistantText: sampleBrief,
    isStreaming: false,
    lastObservedLength: -1,
    lastLengthChangedAtMs: 5_000,
    nowMs: 6_000,
  });
  assert.equal(doneNoStopBtn.shouldReturnNow, true);
  assert.equal(doneNoStopBtn.extractedReply, sampleBrief);

  const readApp = (relPath: string) =>
    fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');
  const aiTabKt = readApp('app/src/main/java/com/multiai/browser/model/AiTab.kt');
  const poolKt = readApp('app/src/main/java/com/multiai/browser/webview/WebViewPool.kt');
  const vmKt = readApp('app/src/main/java/com/multiai/browser/ui/BrowserViewModel.kt');
  const svcKt = readApp('app/src/main/java/com/multiai/browser/scraper/CompressionService.kt');
  const extractorTestKt = readApp('app/src/test/java/com/multiai/browser/TranscriptExtractorTest.kt');
  const compTestKt = readApp('app/src/test/java/com/multiai/browser/CompressionServiceTest.kt');
  const isoTestKt = readApp('app/src/test/java/com/multiai/browser/SessionIsolationManagerTest.kt');

  assert.ok(aiTabKt.includes('val isBusySummarizing: Boolean = false'));
  assert.ok(poolKt.includes('busySummarizingTabIds'));
  assert.ok(poolKt.includes('fun setTabBusySummarizing('));
  assert.ok(poolKt.includes('fun shouldKeepWebViewActive('));
  assert.ok(vmKt.includes('webViewPool.setTabBusySummarizing(sumTab.tabId, true)'));
  assert.ok(vmKt.includes('webViewPool.setTabBusySummarizing(sumTab.tabId, false)'));
  assert.ok(vmKt.includes('delay(1_000L)'));
  assert.ok(vmKt.includes('TranscriptExtractor.buildExtractionScript(sumProfile)'));
  assert.ok(vmKt.includes('CompressionService.evaluateWebTabResponseCompletion('));
  assert.ok(vmKt.includes('CompressionService.extractFinalTurnFromTranscript('));
  assert.ok(svcKt.includes('fun evaluateWebTabResponseCompletion('));
  assert.ok(svcKt.includes('stabilityWindowMs: Long = 2_500L'));
  assert.equal(extractorTestKt.includes('QuotaTriggerConfig'), false);
  assert.ok(compTestKt.includes('webTabResponseCompletionDetectsStopButtonGoneAnd2500msStabilityAndPrefersAssistantTurn'));
  assert.ok(isoTestKt.includes('busySummarizingTabStaysActiveAndIsNeverPausedByLifecycleSync'));

  // Preserve CI/Gradle guardrails
  const appGradle = readApp('app/build.gradle.kts');
  const libsToml = readApp('gradle/libs.versions.toml');
  const wrapperProps = readApp('gradle/wrapper/gradle-wrapper.properties');
  const browserScreenKt = readApp('app/src/main/java/com/multiai/browser/ui/BrowserScreen.kt');
  const browserBarsKt = readApp('app/src/main/java/com/multiai/browser/ui/components/BrowserBars.kt');
  const settingsScreenKt = readApp('app/src/main/java/com/multiai/browser/ui/SettingsScreen.kt');
  assert.ok(libsToml.includes('org.jetbrains.kotlin.plugin.compose'));
  assert.ok(wrapperProps.includes('gradle-8.9-bin.zip'));
  assert.ok(appGradle.includes('isReturnDefaultValues = true'));
  assert.ok(browserScreenKt.includes('@file:OptIn(ExperimentalMaterial3Api::class)'));
  assert.ok(browserBarsKt.includes('@file:OptIn(ExperimentalMaterial3Api::class)'));
  assert.ok(settingsScreenKt.includes('ExperimentalMaterial3Api::class'));
});

test('Universal Web-Tab AI summarizer fix: View.VISIBLE host attachment, post-load baseline, prompt-echo rejection, >100 char threshold, and diagnostics stay synced', () => {
  const sentPrompt = buildWebTabSummarizerPrompt({
    combinedInput: '## User\nHelp me debug\n\n---\n\n## Assistant\nSure, checking logs.',
    previousHandoffBrief: null,
    chainId: null,
    hopNumber: 1,
    targetBudgetChars: 18_000,
  });

  // Echoed sent prompt (which also has ## 1..5 headings and >100 chars) must be rejected
  assert.equal(isEchoedSentPrompt(sentPrompt, sentPrompt), true);
  const echoedEval = evaluateWebTabResponseCompletion({
    initialTurnCount: 0,
    currentTurnCount: 1,
    latestAssistantText: sentPrompt,
    isStreaming: false,
    lastObservedLength: -1,
    lastLengthChangedAtMs: 0,
    nowMs: 1_000,
    sentPromptText: sentPrompt,
  });
  assert.equal(echoedEval.shouldReturnNow, false);
  assert.equal(echoedEval.matchesSentPrompt, true);

  // >100 chars reply succeeds even if baseline initialTurnCount was higher prior to nav reset
  const reply105 =
    '## 1. Core Objective & Current Goal\nKeep WebView View.VISIBLE & resumed cleanly across all four AI web providers.';
  assert.ok(reply105.length > 100);
  assert.equal(isEchoedSentPrompt(reply105, sentPrompt), false);

  const recoveredAfterReset = evaluateWebTabResponseCompletion({
    initialTurnCount: 4,
    currentTurnCount: 1,
    latestAssistantText: reply105,
    isStreaming: false,
    lastObservedLength: -1,
    lastLengthChangedAtMs: 1_000,
    nowMs: 2_000,
    initialLastAssistantText: 'Stale reply from earlier thread',
    sentPromptText: sentPrompt,
  });
  assert.equal(recoveredAfterReset.shouldReturnNow, true);
  assert.equal(recoveredAfterReset.matchesSentPrompt, false);
  assert.equal(recoveredAfterReset.extractedReply, reply105);

  const boldNormalized = normalizeSectionHeadings(
    '**1. Core Objective & Current Goal**\nA\n**2. Locked Decisions**\nB\n**3. Exact Technical State**\nC\n**4. Unresolved Bugs**\nD\n**5. Immediate Next Action**\nE'
  );
  assert.equal(hasFiveSectionHeadings(boldNormalized), true);

  assert.equal(
    formatWebTabDiagnosticSummary({
      targetTabLabel: 'Claude #1',
      initialTurns: 1,
      detectedTurns: 1,
      lastTurnChars: 0,
      streamingActive: false,
      matchesSentPrompt: false,
    }),
    'Target tab: Claude #1 | Initial turns: 1 | Detected turns: 1 | Last turn chars: 0 | Streaming active: false | Matches sent prompt: false'
  );

  // Verify Kotlin files & UI host wiring stay synced
  const readApp = (relPath: string) =>
    fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');
  const hostKt = readApp('app/src/main/java/com/multiai/browser/ui/components/PersistentWebViewHost.kt');
  const screenKt = readApp('app/src/main/java/com/multiai/browser/ui/BrowserScreen.kt');
  const vmKt = readApp('app/src/main/java/com/multiai/browser/ui/BrowserViewModel.kt');
  const svcKt = readApp('app/src/main/java/com/multiai/browser/scraper/CompressionService.kt');
  const poolKt = readApp('app/src/main/java/com/multiai/browser/webview/WebViewPool.kt');
  const compTestKt = readApp('app/src/test/java/com/multiai/browser/CompressionServiceTest.kt');

  assert.ok(hostKt.includes('busySummarizingTabIds: Set<String> = emptySet()'));
  assert.ok(hostKt.includes('val shouldStayVisible = isActive || isBusySummarizing'));
  assert.ok(hostKt.includes('activeForegroundView?.let'));
  assert.ok(screenKt.includes('busySummarizingTabIds = uiState.tabs'));
  assert.ok(vmKt.includes('syncPoolState()'));
  assert.ok(vmKt.includes('isEchoedSentPrompt') === false);
  assert.ok(vmKt.includes('CompressionService.formatWebTabDiagnosticSummary'));
  assert.ok(vmKt.includes('initialLastAssistantText = initialLastAssistantText'));
  assert.ok(vmKt.includes('sentPromptText = promptText'));
  assert.ok(svcKt.includes('fun isEchoedSentPrompt('));
  assert.ok(svcKt.includes('fun formatWebTabDiagnosticSummary('));
  assert.ok(svcKt.includes('minReplyChars: Int = 100'));
  assert.ok(poolKt.includes('if (busySummarizingTabIds.contains(tabId))'));
  assert.ok(compTestKt.includes('webTabResponseCompletionRejectsEchoedPromptRecoversAfterNavigationResetAndFormatsDiagnostics'));

  // Preserve CI/Gradle guardrails
  assert.ok(readApp('gradle/libs.versions.toml').includes('org.jetbrains.kotlin.plugin.compose'));
  assert.ok(readApp('gradle/wrapper/gradle-wrapper.properties').includes('gradle-8.9-bin.zip'));
  assert.ok(readApp('app/build.gradle.kts').includes('isReturnDefaultValues = true'));
  assert.ok(readApp('app/build.gradle.kts').includes('org.json:json:20240303'));
  assert.ok(screenKt.includes('@file:OptIn(ExperimentalMaterial3Api::class)'));
  assert.ok(readApp('app/src/main/java/com/multiai/browser/ui/components/BrowserBars.kt').includes('@file:OptIn(ExperimentalMaterial3Api::class)'));
});


