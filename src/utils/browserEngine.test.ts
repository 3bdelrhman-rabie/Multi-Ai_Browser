import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  AI_PRESETS,
  DEFAULT_ANDROID_WEBVIEW_UA,
  DESKTOP_CHROME_UA,
  FIVE_HOURS_MS,
  MAX_ACTIVE_WEBVIEWS,
  addAccountTab,
  assignRelayChainToTab,
  attachFileToTab,
  clearTabCooldown,
  clearUnsentDraftBackup,
  computeTabChatCharacterCount,
  containsWvFlag,
  createInitialBrowserState,
  createTopicWorkspace,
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
  loadUnsentDraftBackup,
  markTabCooldown,
  navigateTab,
  parsePersistedBrowserSession,
  reloadTab,
  removeAccountTab,
  resolveEffectiveUserAgent,
  restoreTabDraft,
  sanitizeUserAgentToChromeMobile,
  saveUnsentDraftBackup,
  selectBrowserTab,
  sendTabMessage,
  serializeBrowserSession,
  setTabConnectionError,
  startFreshChatTab,
  switchTopicWorkspace,
  syncActiveTopicOnTransfer,
  toggleNavLayout,
  toggleTabDesktopMode,
  toggleTabMicVoiceMode,
  touchLruPoolForBackgroundTab,
  triggerGoogleOAuthFlow,
  updateTabDraft,
  updateTabLiveContextCharCount,
  updateWebViewConfig,
} from './browserEngine';
import {
  DEFAULT_QUOTA_TRIGGERS,
  DEEP_SCROLL_HYDRATION_CONFIG,
  LONG_CHAT_STEP_INCREMENT_CHARS,
  buildChatMarkdownDownloadFilename,
  buildScrollUpHydrationScript,
  buildTimestampFilename,
  evaluateLongChatThreshold,
  evaluateQuotaCandidates,
  extractTranscriptFromDomContainer,
  formatTranscriptMarkdown,
  matchQuotaPattern,
  parseScraperConfigJson,
  resolveScraperProfile,
} from './transcriptExtractor';
import {
  DEFAULT_COMPRESSION_SETTINGS,
  HANDOFF_SECTION_HEADERS,
  QUICK_PROVIDER_PRESETS,
  ZERO_INFO_LOSS_SYSTEM_PROMPT,
  buildCombinedChainInput,
  buildDeterministicHandoffBrief,
  buildHandoffFilename,
  compressTranscriptWithSettings,
  sanitizeCompressionSettings,
  splitMarkdownIntoChunks,
} from './compressionEngine';
import {
  RAW_MD_AUTO_SUGGEST_CHAR_LIMIT,
  attachMarkdownFileToDomContainer,
  buildRawFileProviderUri,
  buildTransferPrompt,
  injectPromptIntoDomContainer,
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

  const res = await compressTranscriptWithSettings({
    markdown: hop2Transcript,
    providerLabel: 'Claude #2',
    sourceUrl: 'https://claude.ai/chat/2',
    settings: DEFAULT_COMPRESSION_SETTINGS,
    previousHandoffBrief: hop1Brief,
    chainId: 'chain_alpha',
    hopNumber: 2,
  });

  // Hop #2 must preserve Hop #1 identifiers & decisions alongside Hop #2 turns
  assert.ok(res.handoffBriefText.includes('SessionIsolationManager.kt'));
  assert.ok(res.handoffBriefText.includes('SessionStateRepository.kt'));
  assert.ok(res.handoffBriefText.includes('Verify blob: URL download bridge'));
  assert.ok(res.handoffBriefText.includes('Hop #2'));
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

  const result = await compressTranscriptWithSettings({
    markdown: longTranscript,
    providerLabel: 'ChatGPT',
    sourceUrl: 'https://chatgpt.com',
    settings: {
      ...DEFAULT_COMPRESSION_SETTINGS,
      chunkSizeChars: 500,
    },
  });

  assert.equal(result.usedMapReduce, true);
  assert.equal(result.chunkCount, chunks.length);
  for (const heading of HANDOFF_SECTION_HEADERS) {
    assert.ok(result.handoffBriefText.includes(heading), `Brief missing ${heading}`);
  }
  assert.ok(result.handoffBriefText.includes('CompressionService.kt'));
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

test('Operit-Style Smart Local Compactor defaults to cookie-free local_deterministic and preserves 6-turn verbatim tail', async () => {
  assert.equal(DEFAULT_COMPRESSION_SETTINGS.summarizationMode, 'local_deterministic');
  assert.equal(DEFAULT_COMPRESSION_SETTINGS.summarizerTabId, 'deepseek-1');

  let invokedWebTab = false;
  const multiTurnTranscript = [
    '## User\n\nPrompt 1: inspect TopicEntity.kt\n\n---\n\n## Claude\n\nAssistant 1 early reply',
    '## User\n\nPrompt 2: inspect TopicDao.kt\n\n---\n\n## Claude\n\nAssistant 2 reply',
    '## User\n\nPrompt 3: check BrowserDatabase.kt\n\n---\n\n## Claude\n\nAssistant 3 reply',
    '## User\n\nPrompt 4: wire CompressionService.kt\n\n---\n\n## Claude\n\nAssistant 4 reply',
    '## User\n\nPrompt 5: verify WebViewPool.kt\n\n---\n\n## Claude\n\nAssistant 5 latest reply\n\n```kotlin\nconst val MAX_ACTIVE_WEBVIEWS = 2\n```',
  ].join('\n---\n');

  // Legacy web_tab mode also routes cleanly to cookie-free local-deterministic without calling webTabSummarize
  const localResult = await compressTranscriptWithSettings({
    markdown: multiTurnTranscript,
    providerLabel: 'Claude #1',
    sourceUrl: 'https://claude.ai/chat/99',
    settings: DEFAULT_COMPRESSION_SETTINGS,
    webTabSummarize: async () => {
      invokedWebTab = true;
      return 'SHOULD_NOT_BE_CALLED';
    },
  });

  assert.equal(invokedWebTab, false);
  assert.equal(localResult.compressionMode, 'local-deterministic');
  assert.ok(localResult.handoffBriefText.includes('[CONTEXT COMPACTION — VERIFIED STATE]'));
  assert.ok(localResult.handoffBriefText.includes('### Verbatim Tail Window (Last 6 Turns — 100% Untouched)'));
  for (let i = 1; i <= 5; i += 1) {
    assert.ok(localResult.handoffBriefText.includes(`Prompt ${i}:`), `Missing Prompt ${i}`);
  }
  assert.equal(localResult.handoffBriefText.includes('Assistant 1 early reply'), false);
  for (let i = 3; i <= 5; i += 1) {
    assert.ok(localResult.handoffBriefText.includes(`Assistant ${i}`), `Missing tail Assistant ${i}`);
  }
  assert.ok(localResult.handoffBriefText.includes('const val MAX_ACTIVE_WEBVIEWS = 2'));
  assert.ok(localResult.handoffBriefText.includes('TopicEntity.kt'));
  assert.ok(localResult.handoffBriefText.includes('WebViewPool.kt'));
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

test('High-Density Lossless State Transfer prompt & Operit two-tier compiler strip older pleasantries while keeping code, schemas, constraints, and 6-turn tail verbatim', () => {
  assert.ok(ZERO_INFO_LOSS_SYSTEM_PROMPT.includes('High-Density Lossless State Transfer'));
  assert.ok(ZERO_INFO_LOSS_SYSTEM_PROMPT.includes('>90%'));
  assert.ok(ZERO_INFO_LOSS_SYSTEM_PROMPT.includes('[CONTEXT COMPACTION — VERIFIED STATE]'));
  assert.ok(ZERO_INFO_LOSS_SYSTEM_PROMPT.includes('STRIP ONLY conversational pleasantries'));
  assert.ok(ZERO_INFO_LOSS_SYSTEM_PROMPT.includes('100% of active code blocks'));
  assert.ok(ZERO_INFO_LOSS_SYSTEM_PROMPT.includes('exact file paths'));
  assert.ok(ZERO_INFO_LOSS_SYSTEM_PROMPT.includes('data schemas'));

  const transcript = [
    '## User\n\nImplement TopicEntity schema in app/src/main/java/com/multiai/browser/data/local/TopicEntity.kt. Must never drop activeChainId.',
    '## Claude #1\n\nSure! Happy to help! Early exploratory greeting.',
    '## User\n\nAdd TopicDao interface.',
    '## Claude #1\n\nAdded TopicDao upsert.',
    '## User\n\nWire BrowserDatabase v4.',
    '## Claude #1\n\nRegistered TopicEntity in BrowserDatabase.kt.',
    '## User\n\nVerify Room annotation.',
    '## Claude #1\n\nFinal Room schema:\n\n```kotlin\n@Entity(tableName = "topics")\ndata class TopicEntity(val topicId: String, val activeChainId: String?)\n```',
  ].join('\n---\n');

  const brief = buildDeterministicHandoffBrief({
    markdown: transcript,
    providerLabel: 'Claude #1',
    sourceUrl: 'https://claude.ai/chat/101',
    chunkCount: 1,
    modelName: 'operit-local-offline',
  });

  assert.ok(brief.includes('[CONTEXT COMPACTION — VERIFIED STATE]'));
  assert.equal(brief.includes('Sure!'), false);
  assert.equal(brief.includes('Happy to help!'), false);
  assert.equal(brief.includes('Early exploratory greeting.'), false);
  assert.ok(brief.includes('### Verbatim Tail Window (Last 6 Turns — 100% Untouched)'));
  assert.ok(brief.includes('Added TopicDao upsert.'));
  assert.ok(brief.includes('app/src/main/java/com/multiai/browser/data/local/TopicEntity.kt'));
  assert.ok(brief.includes('@Entity(tableName = "topics")'));
  assert.ok(brief.includes('Must never drop activeChainId'));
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

  // Local deterministic compression handles ### Turn N headings (odd=user, even=assistant)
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
    settings: { ...DEFAULT_COMPRESSION_SETTINGS, summarizationMode: 'local_deterministic' },
  });
  assert.ok(compressed.handoffBriefText.includes('[CONTEXT COMPACTION — VERIFIED STATE]'));
  assert.ok(compressed.handoffBriefText.includes('Prompt 1:'));
  assert.ok(compressed.handoffBriefText.includes('Prompt 5:'));
  assert.equal(compressed.handoffBriefText.includes('Assistant 1 early reply'), false);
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
  assert.ok(browserVm.includes('webTabDelegate = null'));
  assert.equal(browserVm.includes('runBackgroundWebTabSummarizer'), false);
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

test('Quick Provider Presets expose Operit Smart Local default, Pollinations AI keyless, NVIDIA NIM, OpenRouter, and Local Proxy', () => {
  const localDefault = QUICK_PROVIDER_PRESETS.find((p) => p.id === 'local-deterministic');
  assert.ok(localDefault);
  assert.equal(localDefault.summarizationMode, 'local_deterministic');

  const pollinations = QUICK_PROVIDER_PRESETS.find((p) => p.id === 'pollinations');
  assert.ok(pollinations);
  assert.equal(pollinations.baseUrl, 'https://text.pollinations.ai/openai');
  assert.equal(pollinations.modelName, 'openai');
  assert.equal(pollinations.clearApiKey, true);

  const nvidia = QUICK_PROVIDER_PRESETS.find((p) => p.id === 'nvidia');
  assert.ok(nvidia);
  assert.equal(nvidia.baseUrl, 'https://integrate.api.nvidia.com/v1');
  assert.equal(nvidia.modelName, 'meta/llama-3.1-70b-instruct');

  const openrouter = QUICK_PROVIDER_PRESETS.find((p) => p.id === 'openrouter');
  assert.ok(openrouter);
  assert.equal(openrouter.baseUrl, 'https://openrouter.ai/api/v1');
  assert.equal(openrouter.modelName, 'google/gemini-2.0-flash-exp:free');

  const localProxy = QUICK_PROVIDER_PRESETS.find((p) => p.id === 'local-proxy');
  assert.ok(localProxy);
  assert.equal(localProxy.baseUrl, 'http://127.0.0.1:8080/v1');
});

test('Operit two-tier compaction, cookie-free summarization, 18s deep-scroll hydrator, fixed CompressionServiceTest, and CI configs are synced', () => {
  const readApp = (relPath: string) =>
    fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');

  const quotaBridge = readApp('app/src/main/java/com/multiai/browser/webview/QuotaDetectorBridge.kt');
  assert.ok(quotaBridge.includes('lastAlertedCharCount'));
  assert.ok(quotaBridge.includes('__multiAiThresholdSuppressed'));

  const browserVm = readApp('app/src/main/java/com/multiai/browser/ui/BrowserViewModel.kt');
  assert.ok(browserVm.includes('lastThresholdAlertCharCountByTab'));
  assert.ok(browserVm.includes('extractTranscriptWithHydration'));
  assert.ok(browserVm.includes('Hydrating full chat history...'));
  assert.ok(browserVm.includes('buildAttachMarkdownFileScript'));

  const transcriptExtractorKt = readApp('app/src/main/java/com/multiai/browser/scraper/TranscriptExtractor.kt');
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
  assert.ok(compressionServiceKt.includes("button[data-testid='send-button']"));
  assert.ok(compressionServiceKt.includes('.send-button'));

  const compressionSettingsRepo = readApp('app/src/main/java/com/multiai/browser/data/settings/CompressionSettingsRepository.kt');
  assert.ok(compressionSettingsRepo.includes('SummarizationMode = SummarizationMode.LOCAL_DETERMINISTIC'));

  const compressionTestKt = readApp('app/src/test/java/com/multiai/browser/CompressionServiceTest.kt');
  assert.equal(compressionTestKt.includes('Self-Sufficient State Snapshot'), false);
  assert.ok(compressionTestKt.includes('[CONTEXT COMPACTION — VERIFIED STATE]'));
  assert.ok(compressionTestKt.includes('CookieJar.NO_COOKIES'));

  const settingsScreenKt = readApp('app/src/main/java/com/multiai/browser/ui/SettingsScreen.kt');
  assert.ok(settingsScreenKt.includes('text.pollinations.ai/openai'));
  assert.ok(settingsScreenKt.includes('integrate.api.nvidia.com'));
  assert.ok(settingsScreenKt.includes('openrouter.ai'));
  assert.ok(settingsScreenKt.includes('Operit Local (Offline)'));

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
