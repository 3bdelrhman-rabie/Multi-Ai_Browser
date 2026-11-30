/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { KotlinSourceExplorer } from './components/KotlinSourceExplorer';
import {
  type LongChatAlertMirror,
  MobileDeviceSimulator,
  type MobileDeviceSimulatorHandle,
  type QuickSummaryDialogMirror,
  type QuotaAlertMirror,
  type SummarizationErrorMirror,
} from './components/MobileDeviceSimulator';
import { type StudioView, TopStudioBar } from './components/TopStudioBar';
import { TranscriptsPanel } from './components/TranscriptsPanel';
import { WebViewConfigPanel } from './components/WebViewConfigPanel';
import {
  ANDROID_PROJECT_FILES,
  BUNDLED_SCRAPER_PROFILES_JSON,
} from './data/androidProjectFiles';
import {
  AI_PRESETS,
  type AiPresetId,
  FIVE_HOURS_MS,
  MAX_ACTIVE_WEBVIEWS,
  type WebViewConfig,
  addAccountTab,
  assignRelayChainToTab,
  attachFileToTab,
  clearSimulatedQuotaBanner,
  clearTabCooldown,
  createTopicWorkspace,
  dismissTabDraftBackup,
  findNextAvailableSameProviderSlot,
  getCurrentTabUrl,
  getPreset,
  goBackTab,
  goForwardTab,
  injectSimulatedLongChatMessages,
  injectSimulatedQuotaBanner,
  loadPersistedBrowserSession,
  markTabCooldown,
  navigateTab,
  persistBrowserSession,
  reloadTab,
  removeAccountTab,
  resetTabHome,
  restoreTabDraft,
  selectBrowserTab,
  sendTabMessage,
  setTabConnectionError,
  startFreshChatTab,
  switchTopicWorkspace,
  syncActiveTopicOnTransfer,
  toggleNavLayout,
  toggleTabDesktopMode,
  toggleTabMicVoiceMode,
  triggerGoogleOAuthFlow,
  updateTabDraft,
  updateTabLiveContextCharCount,
  updateTabScroll,
  updateWebViewConfig,
} from './utils/browserEngine';
import {
  type CompressionSettings,
  type ConnectionTestResult,
  DEFAULT_COMPRESSION_SETTINGS,
  type HandoffReadyEvent,
  buildHandoffFilename,
  compressTranscriptWithSettings,
  loadCompressionSettings,
  persistCompressionSettings,
  sanitizeCompressionSettings,
  testExternalApiConnection,
} from './utils/compressionEngine';
import {
  type ActiveHandoffBanner,
  attachMarkdownFileToDomContainer,
  buildRawFileProviderUri,
  buildTransferPrompt,
  injectPromptIntoDomContainer,
  isPromptInputReadyInDom,
} from './utils/handoffInjector';
import {
  LONG_CHAT_STEP_INCREMENT_CHARS,
  type SavedTranscriptRecord,
  type ScraperProfile,
  buildChatMarkdownDownloadFilename,
  extractTranscriptFromDomContainer,
  loadSavedTranscripts,
  loadScraperConfigJson,
  parseScraperConfigJson,
  persistSavedTranscripts,
  persistScraperConfigJson,
  resolveScraperProfile,
} from './utils/transcriptExtractor';
import { buildZipBytes } from './utils/zipBuilder';

export default function App() {
  const simulatorRef = useRef<MobileDeviceSimulatorHandle>(null);
  const fileBrowseInputRef = useRef<HTMLInputElement | null>(null);
  const browseTargetTabRef = useRef<string | null>(null);
  const lastThresholdAlertCharCountByTabRef = useRef<Record<string, number>>({});

  const [activeView, setActiveView] = useState<StudioView>('preview');
  const [browserState, setBrowserState] = useState(loadPersistedBrowserSession);
  const [nowEpochMs, setNowEpochMs] = useState(() => Date.now());
  const [scraperConfigJson, setScraperConfigJson] = useState(() =>
    loadScraperConfigJson(BUNDLED_SCRAPER_PROFILES_JSON)
  );
  const [savedTranscripts, setSavedTranscripts] = useState<SavedTranscriptRecord[]>(
    loadSavedTranscripts
  );
  const [compressionSettings, setCompressionSettings] =
    useState<CompressionSettings>(loadCompressionSettings);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [showAddAccountDialog, setShowAddAccountDialog] = useState(false);
  const [showNewTopicDialog, setShowNewTopicDialog] = useState(false);
  const [isCompressing, setIsCompressing] = useState(false);
  const [compressionStatusMessage, setCompressionStatusMessage] = useState<string | null>(
    null
  );
  const [isInjectingHandoff, setIsInjectingHandoff] = useState(false);
  const [injectionStatusMessage, setInjectionStatusMessage] = useState<string | null>(
    null
  );
  const [latestHandoffReady, setLatestHandoffReady] =
    useState<HandoffReadyEvent | null>(null);
  const [showTargetPicker, setShowTargetPicker] = useState(false);
  const [activeHandoffBanner, setActiveHandoffBanner] =
    useState<ActiveHandoffBanner | null>(null);
  const [autoAttachRawMd, setAutoAttachRawMd] = useState(false);
  const [pendingFileChooserTabId, setPendingFileChooserTabId] =
    useState<string | null>(null);
  const [snackbarMessage, setSnackbarMessage] = useState<string | null>(null);
  const [quotaAlert, setQuotaAlert] = useState<QuotaAlertMirror | null>(null);
  const [longChatAlert, setLongChatAlert] = useState<LongChatAlertMirror | null>(null);
  const [quickSummaryDialog, setQuickSummaryDialog] =
    useState<QuickSummaryDialogMirror | null>(null);
  const [summarizationError, setSummarizationError] =
    useState<SummarizationErrorMirror | null>(null);
  const [showSavedBriefsArchive, setShowSavedBriefsArchive] = useState(false);

  const scraperProfilesByPreset = useMemo(() => {
    const config = parseScraperConfigJson(scraperConfigJson);
    const map = {} as Record<AiPresetId, ScraperProfile>;
    for (const preset of AI_PRESETS) {
      map[preset.id] = resolveScraperProfile(config, preset.id, preset.homeUrl);
    }
    return map;
  }, [scraperConfigJson]);

  useEffect(() => {
    persistBrowserSession(browserState);
  }, [browserState]);

  useEffect(() => {
    persistSavedTranscripts(savedTranscripts);
  }, [savedTranscripts]);

  useEffect(() => {
    persistCompressionSettings(compressionSettings);
  }, [compressionSettings]);

  const lastEvictedCountRef = useRef(browserState.evictedCount);

  useEffect(() => {
    if (browserState.evictedCount > lastEvictedCountRef.current) {
      lastEvictedCountRef.current = browserState.evictedCount;
      if (browserState.lastEvictedNotice) {
        setSnackbarMessage(browserState.lastEvictedNotice);
      }
    }
  }, [browserState.evictedCount, browserState.lastEvictedNotice]);

  useEffect(() => {
    const id = window.setInterval(() => setNowEpochMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (!snackbarMessage) return;
    const timer = window.setTimeout(() => setSnackbarMessage(null), 5000);
    return () => window.clearTimeout(timer);
  }, [snackbarMessage]);

  const handleSelectTab = (tabId: string) => {
    setBrowserState((prev) => selectBrowserTab(prev, tabId));
  };

  const handleCreateTopic = (title: string, initialSlotId: string) => {
    const result = createTopicWorkspace(browserState, title, initialSlotId);
    setBrowserState(result.nextState);
    setShowNewTopicDialog(false);
    const createdTopic = result.nextState.topics.find(
      (t) => t.topicId === result.createdTopicId
    );
    const slot = result.nextState.tabs[createdTopic?.activeAccountSlotId ?? initialSlotId];
    setSnackbarMessage(
      `Created workspace "${createdTopic?.title ?? title}" on ${slot?.customLabel ?? initialSlotId}`
    );
  };

  const handleSelectTopic = (topicId: string) => {
    if (topicId === browserState.activeTopicId) return;
    const nextState = switchTopicWorkspace(browserState, topicId);
    setBrowserState(nextState);
    const topic = nextState.topics.find((t) => t.topicId === topicId);
    const slot = nextState.tabs[nextState.activeTabId];
    if (topic && slot) {
      setSnackbarMessage(
        `Switched to ${topic.title} · ${slot.customLabel} (Hop #${topic.hopCount})`
      );
    }
  };

  const handleAddAccountSlot = (presetId: AiPresetId, customLabel: string) => {
    const result = addAccountTab(browserState, presetId, customLabel);
    setBrowserState(result.nextState);
    setShowAddAccountDialog(false);
    const created = result.nextState.tabs[result.addedTabId];
    setSnackbarMessage(
      `Added isolated slot ${created.customLabel} (${created.cookiePartitionKey})`
    );
  };

  const handleRemoveAccountSlot = (tabId: string) => {
    const target = browserState.tabs[tabId];
    setBrowserState((prev) => removeAccountTab(prev, tabId));
    if (target) {
      setSnackbarMessage(`Closed ${target.customLabel}`);
    }
  };

  const handleToggleDesktopMode = () => {
    const active = browserState.tabs[browserState.activeTabId];
    if (!active) return;
    const nextDesktop = !active.isDesktopMode;
    setBrowserState((prev) => toggleTabDesktopMode(prev, active.tabId));
    setSnackbarMessage(
      nextDesktop
        ? `${active.customLabel}: Desktop Chrome User-Agent enabled`
        : `${active.customLabel}: Mobile Chrome User-Agent restored`
    );
  };

  const handleToggleMicVoiceMode = (tabId: string) => {
    const target = browserState.tabs[tabId];
    if (!target) return;
    const nextMic = !target.micVoiceModeActive;
    setBrowserState((prev) => toggleTabMicVoiceMode(prev, tabId));
    setSnackbarMessage(
      nextMic
        ? `Microphone enabled (RESOURCE_AUDIO_CAPTURE) on ${target.customLabel}`
        : `Microphone muted on ${target.customLabel}`
    );
  };

  const handleDownloadGeneratedFile = (
    _tabId: string,
    fileName: string,
    content: string
  ) => {
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    setSnackbarMessage(`Saved download to Downloads/${fileName}`);
  };

  const handleToggleLayout = () => {
    setBrowserState((prev) => toggleNavLayout(prev));
  };

  const handleBack = () => {
    setBrowserState((prev) => goBackTab(prev, prev.activeTabId));
  };

  const handleForward = () => {
    setBrowserState((prev) => goForwardTab(prev, prev.activeTabId));
  };

  const handleReload = () => {
    setBrowserState((prev) => reloadTab(prev, prev.activeTabId));
  };

  const handleResetHome = () => {
    delete lastThresholdAlertCharCountByTabRef.current[browserState.activeTabId];
    setBrowserState((prev) => resetTabHome(prev, prev.activeTabId));
  };

  const handleUpdateDraft = (tabId: string, draft: string) => {
    setBrowserState((prev) => updateTabDraft(prev, tabId, draft));
  };

  const handleSendMessage = (tabId: string, text: string) => {
    setBrowserState((prev) => sendTabMessage(prev, tabId, text));
  };

  const handleTriggerOAuth = (tabId: string) => {
    setBrowserState((prev) => triggerGoogleOAuthFlow(prev, tabId));
  };

  const handleNavigateUrl = (tabId: string, url: string, title: string) => {
    setBrowserState((prev) => navigateTab(prev, tabId, url, title));
  };

  const handleUpdateScroll = (tabId: string, scrollY: number) => {
    setBrowserState((prev) => updateTabScroll(prev, tabId, scrollY));
  };

  const handleUpdateConfig = (patch: Partial<WebViewConfig>) => {
    setBrowserState((prev) => updateWebViewConfig(prev, patch));
  };

  const handleSaveCompressionSettings = (updated: CompressionSettings) => {
    const sanitized = sanitizeCompressionSettings(updated);
    setCompressionSettings(sanitized);
    const slotLabel =
      browserState.tabs[sanitized.summarizerTabId]?.customLabel ?? sanitized.summarizerTabId;
    const modeLabel =
      sanitized.summarizationMode === 'external_api'
        ? `External API (${sanitized.modelName})`
        : `Cookie-Safe Web-Tab AI (${slotLabel})`;
    setSnackbarMessage(
      `Saved AI summarization: ${modeLabel} · ${sanitized.chunkSizeChars.toLocaleString()} chars`
    );
  };

  const handleResetCompressionSettings = () => {
    setCompressionSettings({ ...DEFAULT_COMPRESSION_SETTINGS });
    setSnackbarMessage('Reset summarization settings to Cookie-Safe Web-Tab AI default');
  };

  const handleTestConnection = async (
    draftSettings: CompressionSettings
  ): Promise<ConnectionTestResult> => {
    const sanitized = sanitizeCompressionSettings(draftSettings);
    if (sanitized.summarizationMode === 'web_tab') {
      const slot = browserState.tabs[sanitized.summarizerTabId];
      if (!slot) {
        return {
          ok: false,
          message: `Selected Web-Tab slot "${sanitized.summarizerTabId}" was not found.`,
        };
      }
      return {
        ok: true,
        message: `Ready: Cookie-Safe Web-Tab AI will summarize via ${slot.customLabel} (zero API key needed).`,
      };
    }
    return testExternalApiConnection(sanitized);
  };

  const handleExtractDomContainer = async (
    tabId: string,
    domContainer: HTMLElement | null,
    mode: 'transfer' | 'summary_only' = 'transfer',
    autoRoute?: { targetTabId: string; autoSend: boolean }
  ) => {
    if (!domContainer || isCompressing || isInjectingHandoff) return;
    const targetTab = browserState.tabs[tabId];
    if (!targetTab) return;

    const currentUrl = getCurrentTabUrl(targetTab);
    const profile = scraperProfilesByPreset[targetTab.presetId];
    const timestampMs = Date.now();
    const chainId = targetTab.activeChainId ?? `chain_${timestampMs}`;
    const hopNumber = targetTab.nextHopNumber;
    const priorBrief = targetTab.previousHandoffBrief;

    setSummarizationError(null);
    setIsCompressing(true);
    setCompressionStatusMessage('Hydrating full chat history...');

    try {
      const baseRecord = extractTranscriptFromDomContainer({
        container: domContainer,
        profile,
        sourceUrl: currentUrl,
        pageTitle: targetTab.title,
        providerLabelOverride: targetTab.customLabel,
        chainId,
        hopNumber,
        timestampMs,
      });

      setCompressionStatusMessage('Summarizing conversation with AI...');

      const compressionResult = await compressTranscriptWithSettings({
        markdown: baseRecord.markdownContent,
        providerLabel: targetTab.customLabel,
        sourceUrl: baseRecord.sourceUrl,
        settings: compressionSettings,
        previousHandoffBrief: priorBrief,
        chainId,
        hopNumber,
        webTabSummarize: async (summarizerTabId) => {
          if (summarizerTabId === tabId) {
            throw new Error(
              'Web-Tab summarizer cannot be the same tab as the source conversation. Choose a different AI slot in Settings.'
            );
          }
          const slot = browserState.tabs[summarizerTabId];
          if (!slot) {
            throw new Error(
              `Selected Web-Tab AI slot "${summarizerTabId}" was not found.`
            );
          }
          await new Promise((resolve) => window.setTimeout(resolve, 60));
          const codeMatches = baseRecord.markdownContent.match(
            /(`{3,})([a-zA-Z0-9_+-]*)\n([\s\S]*?)\1/g
          );
          const latestCodeSnippet = codeMatches?.[codeMatches.length - 1] ?? null;
          const userLines = targetTab.messages
            .filter((m) => m.role === 'user')
            .map((m) => m.text.trim())
            .filter(Boolean);
          const openingGoal =
            userLines[0] ?? `Continue ${targetTab.customLabel} session from ${currentUrl}.`;
          const latestAsk = userLines[userLines.length - 1] ?? openingGoal;
          const symbols = Array.from(
            new Set(
              baseRecord.markdownContent.match(
                /\b(?:[A-Za-z0-9_./-]+\.(?:kt|kts|ts|tsx|js|json|md|txt|xml|gradle|py|java)|https?:\/\/[^\s)]+)\b/g
              ) ?? []
            )
          ).slice(0, 12);
          return [
            `## 1. Core Objective & Current Goal`,
            `- Summarized via Cookie-Safe Web-Tab AI (${slot.customLabel}) · Hop #${hopNumber} · Chain \`${chainId}\``,
            `- Primary Objective: ${openingGoal.slice(0, 260)}`,
            ...(priorBrief ? ['- Merged prior hop context into continuous relay state.'] : []),
            '',
            `## 2. Locked Decisions & Constraints`,
            `- Preserve source session cookies cleanly in isolated ${targetTab.cookiePartitionKey} vault while summarizing via ${slot.customLabel}.`,
            `- Target Handoff Budget: ${compressionSettings.targetBudgetChars.toLocaleString()} chars.`,
            '',
            `## 3. Exact Technical State (Code, File Paths, Variables, APIs)`,
            ...(symbols.length > 0
              ? [`- Referenced Symbols & Paths: ${symbols.map((s) => `\`${s}\``).join(', ')}`]
              : ['- Technical context captured inline from active conversation.']),
            ...(latestCodeSnippet ? ['', latestCodeSnippet] : []),
            '',
            `## 4. Unresolved Bugs / Edge Cases`,
            `- Verify no quota truncation affected the latest assistant response on ${targetTab.customLabel}.`,
            '',
            `## 5. Immediate Next Action`,
            `Continue on ${latestAsk.slice(0, 240)}`,
          ].join('\n');
        },
        onProgress: (status) => setCompressionStatusMessage(status),
      });

      const handoffFileName = buildHandoffFilename(baseRecord.createdAtEpochMs);
      const handoffBriefPath = `/data/user/0/com.multiai.browser/files/handoffs/${handoffFileName}`;
      const publicHandoffUri = `content://media/external/downloads/${handoffFileName}`;

      const completedRecord: SavedTranscriptRecord = {
        ...baseRecord,
        handoffFileName,
        handoffBriefPath,
        handoffBriefContent: compressionResult.handoffBriefText,
        publicHandoffUri,
        chunkCount: compressionResult.chunkCount,
        compressionMode: compressionResult.compressionMode,
        chainId,
        hopNumber,
      };

      const readyHandoffEvent: HandoffReadyEvent = {
        transcriptId: completedRecord.id,
        sourceTabId: tabId,
        sourceProviderId: completedRecord.providerId,
        sourceProviderLabel: targetTab.customLabel,
        rawTranscriptPath: completedRecord.rawTranscriptPath,
        rawTranscriptCharCount: baseRecord.markdownContent.length,
        handoffBriefPath,
        handoffBriefText: compressionResult.handoffBriefText,
        chunkCount: compressionResult.chunkCount,
        usedMapReduce: compressionResult.usedMapReduce,
        compressionMode: compressionResult.compressionMode,
        chainId,
        hopNumber,
        createdAtEpochMs: completedRecord.createdAtEpochMs,
      };

      setSavedTranscripts((prev) => [completedRecord, ...prev]);
      setLatestHandoffReady(readyHandoffEvent);

      setBrowserState((prev) =>
        syncActiveTopicOnTransfer(prev, {
          targetTabId: tabId,
          targetUrl: currentUrl,
          chainId,
          hopCount: hopNumber,
          latestHandoffBrief: compressionResult.handoffBriefText,
          rawTranscriptPath: completedRecord.rawTranscriptPath,
        })
      );

      if (autoRoute) {
        setShowTargetPicker(false);
        await performHandoffTransfer(
          readyHandoffEvent,
          autoRoute.targetTabId,
          true,
          false,
          autoRoute.autoSend
        );
      } else if (mode === 'summary_only') {
        setShowTargetPicker(false);
        setQuickSummaryDialog({
          transcriptId: completedRecord.id,
          providerLabel: targetTab.customLabel,
          summaryText: compressionResult.handoffBriefText,
          chunkCount: compressionResult.chunkCount,
          chainId,
          hopNumber,
        });
        setSnackbarMessage(
          baseRecord.usedHeuristicFallback
            ? `Fallback <main> scraper captured ${baseRecord.messageCount} turns · Saved summary (${handoffFileName})`
            : `Saved 5-section summary (${handoffFileName}) · Mode: ${compressionResult.compressionMode}`
        );
      } else {
        setShowTargetPicker(true);
        setSnackbarMessage(
          baseRecord.usedHeuristicFallback
            ? `Fallback <main> scraper captured ${baseRecord.messageCount} turns (Hop #${hopNumber}) · Pick target slot`
            : `Saved Hop #${hopNumber} (${completedRecord.fileName} & ${handoffFileName}) · Pick target slot`
        );
      }
    } catch (err) {
      setLatestHandoffReady(null);
      setShowTargetPicker(false);
      setQuickSummaryDialog(null);
      const msg = err instanceof Error && err.message ? err.message : 'AI summarization failed.';
      setSummarizationError({ message: msg, canOpenSettings: true });
      setSnackbarMessage(`Summarization failed: ${msg}`);
    } finally {
      setIsCompressing(false);
      setCompressionStatusMessage(null);
    }
  };

  const waitForPromptInputReady = async (
    targetTabId: string,
    profile: ScraperProfile
  ): Promise<HTMLElement | null> => {
    const deadlineMs = Date.now() + 3000;
    while (Date.now() < deadlineMs) {
      await new Promise((resolve) => window.setTimeout(resolve, 40));
      const container = simulatorRef.current?.getTabContainer(targetTabId) ?? null;
      if (isPromptInputReadyInDom(container, profile)) {
        return container;
      }
    }
    return simulatorRef.current?.getTabContainer(targetTabId) ?? null;
  };

  const performHandoffTransfer = async (
    handoff: HandoffReadyEvent,
    targetTabId: string,
    startFreshChat: boolean,
    attachRawMd: boolean = false,
    autoSend: boolean = false
  ) => {
    if (isInjectingHandoff) return;

    const targetTab = browserState.tabs[targetTabId];
    if (!targetTab) return;
    const targetPreset = getPreset(targetTab.presetId);
    const targetProfile = scraperProfilesByPreset[targetTab.presetId];
    const rawFileName =
      handoff.rawTranscriptPath.split('/').pop() || 'chat_transcript.md';

    setShowTargetPicker(false);
    setQuotaAlert(null);
    setAutoAttachRawMd(attachRawMd);
    setBrowserState((prev) => {
      const switched = startFreshChat
        ? startFreshChatTab(prev, targetTabId)
        : selectBrowserTab(prev, targetTabId);
      const chained = assignRelayChainToTab(
        switched,
        targetTabId,
        handoff.chainId,
        handoff.hopNumber + 1,
        handoff.handoffBriefText
      );
      const synced = syncActiveTopicOnTransfer(chained, {
        targetTabId,
        targetUrl: getCurrentTabUrl(chained.tabs[targetTabId]),
        chainId: handoff.chainId,
        hopCount: handoff.hopNumber + 1,
        latestHandoffBrief: handoff.handoffBriefText,
        rawTranscriptPath: handoff.rawTranscriptPath,
      });
      return attachFileToTab(synced, targetTabId, attachRawMd ? rawFileName : null);
    });

    if (startFreshChat) {
      delete lastThresholdAlertCharCountByTabRef.current[targetTabId];
    }

    setIsInjectingHandoff(true);
    setInjectionStatusMessage(
      `Waiting for ${targetTab.customLabel} prompt input...`
    );

    try {
      const container = await waitForPromptInputReady(targetTabId, targetProfile);
      const promptText = buildTransferPrompt({
        handoffBriefContent: handoff.handoffBriefText,
        sourceProviderLabel: handoff.sourceProviderLabel,
        rawTranscriptFileName: rawFileName,
        attachRawMd,
      });

      const result = injectPromptIntoDomContainer({
        container,
        profile: targetProfile,
        promptText,
      });

      if (attachRawMd) {
        const matchedTranscript = savedTranscripts.find(
          (item) => item.id === handoff.transcriptId
        );
        if (matchedTranscript?.markdownContent) {
          attachMarkdownFileToDomContainer({
            container,
            profile: targetProfile,
            fileName: rawFileName,
            fileContent: matchedTranscript.markdownContent,
          });
        }
      }

      if (result.injected && autoSend) {
        setBrowserState((prev) => sendTabMessage(prev, targetTabId, promptText));
        setActiveHandoffBanner({
          transcriptId: handoff.transcriptId,
          sourceProviderId: handoff.sourceProviderId,
          sourceProviderLabel: handoff.sourceProviderLabel,
          targetTabId,
          targetProviderId: targetPreset.id,
          targetProviderLabel: targetTab.customLabel,
          rawTranscriptPath: handoff.rawTranscriptPath,
          rawFileName,
          handoffBriefPath: handoff.handoffBriefPath,
          handoffBriefText: handoff.handoffBriefText,
          hopNumber: handoff.hopNumber,
          injectionSucceeded: true,
          matchedSelector: result.matchedSelector,
          attachRawMdMode: attachRawMd,
        });
        setSnackbarMessage(
          `Auto-continued Hop #${handoff.hopNumber + 1} on ${targetTab.customLabel} and clicked Send.`
        );
      } else {
        setBrowserState((prev) => updateTabDraft(prev, targetTabId, promptText));
        setActiveHandoffBanner({
          transcriptId: handoff.transcriptId,
          sourceProviderId: handoff.sourceProviderId,
          sourceProviderLabel: handoff.sourceProviderLabel,
          targetTabId,
          targetProviderId: targetPreset.id,
          targetProviderLabel: targetTab.customLabel,
          rawTranscriptPath: handoff.rawTranscriptPath,
          rawFileName,
          handoffBriefPath: handoff.handoffBriefPath,
          handoffBriefText: handoff.handoffBriefText,
          hopNumber: handoff.hopNumber,
          injectionSucceeded: result.injected,
          matchedSelector: result.matchedSelector,
          attachRawMdMode: attachRawMd,
        });

        setSnackbarMessage(
          result.injected
            ? attachRawMd
              ? `Brief + ${rawFileName} ready on ${targetTab.customLabel} (Hop #${handoff.hopNumber + 1} armed). Tap Send.`
              : `Self-Sufficient Brief injected into ${targetTab.customLabel} (Brief-Only Mode · Raw .md kept in Room DB).`
            : `Switched to ${targetTab.customLabel}. Tap Re-inject Brief once editor loads.`
        );
      }
    } finally {
      setIsInjectingHandoff(false);
      setInjectionStatusMessage(null);
    }
  };

  const handleSelectTargetAi = async (
    targetTabId: string,
    startFreshChat: boolean,
    attachRawMd: boolean = false
  ) => {
    if (!latestHandoffReady) return;
    await performHandoffTransfer(
      latestHandoffReady,
      targetTabId,
      startFreshChat,
      attachRawMd,
      false
    );
  };

  const handleAttachRawMdBackup = () => {
    if (!activeHandoffBanner) return;
    setAutoAttachRawMd(true);
    const matchedTranscript = savedTranscripts.find(
      (item) => item.id === activeHandoffBanner.transcriptId
    );
    const targetContainer =
      simulatorRef.current?.getTabContainer(activeHandoffBanner.targetTabId) ?? null;
    if (matchedTranscript?.markdownContent && targetContainer) {
      attachMarkdownFileToDomContainer({
        container: targetContainer,
        profile: scraperProfilesByPreset[activeHandoffBanner.targetProviderId],
        fileName: activeHandoffBanner.rawFileName,
        fileContent: matchedTranscript.markdownContent,
      });
    }
    setBrowserState((prev) =>
      attachFileToTab(prev, activeHandoffBanner.targetTabId, activeHandoffBanner.rawFileName)
    );
    setActiveHandoffBanner((prev) =>
      prev ? { ...prev, attachRawMdMode: true } : prev
    );
    setSnackbarMessage(
      `Attached raw .md backup (${activeHandoffBanner.rawFileName}) via DataTransfer/Room DB`
    );
  };

  const handleReinjectBrief = async () => {
    if (!activeHandoffBanner) return;
    const {
      targetTabId,
      targetProviderId,
      targetProviderLabel,
      rawFileName,
      handoffBriefText,
      sourceProviderLabel,
      attachRawMdMode,
    } = activeHandoffBanner;
    const targetProfile = scraperProfilesByPreset[targetProviderId];

    setBrowserState((prev) => selectBrowserTab(prev, targetTabId));
    const container = await waitForPromptInputReady(targetTabId, targetProfile);
    const promptText = buildTransferPrompt({
      handoffBriefContent: handoffBriefText,
      sourceProviderLabel,
      rawTranscriptFileName: rawFileName,
      attachRawMd: attachRawMdMode,
    });

    const result = injectPromptIntoDomContainer({
      container,
      profile: targetProfile,
      promptText,
    });
    setBrowserState((prev) => updateTabDraft(prev, targetTabId, promptText));

    setActiveHandoffBanner((prev) =>
      prev
        ? {
            ...prev,
            injectionSucceeded: result.injected,
            matchedSelector: result.matchedSelector,
          }
        : prev
    );
    setSnackbarMessage(
      result.injected
        ? `Re-injected brief into ${targetProviderLabel}`
        : `Could not locate input on ${targetProviderLabel}: ${result.reason ?? 'input disabled'}`
    );
  };

  const handleCopyRawMdPath = async () => {
    if (!activeHandoffBanner) return;
    try {
      await navigator.clipboard?.writeText(activeHandoffBanner.rawTranscriptPath);
    } catch {
      // Clipboard API may be unavailable in non-focused contexts; still report path
    }
    setSnackbarMessage(`Copied raw .md path: ${activeHandoffBanner.rawTranscriptPath}`);
  };

  const handleShareRawMdFile = () => {
    if (!activeHandoffBanner) return;
    const matched = savedTranscripts.find(
      (item) => item.id === activeHandoffBanner.transcriptId
    );
    if (matched) {
      handleDownloadMarkdown(matched);
    }
    const providerUri = buildRawFileProviderUri(activeHandoffBanner.rawTranscriptPath);
    setSnackbarMessage(
      `Sharing ${activeHandoffBanner.rawFileName} via FileProvider (${providerUri})`
    );
  };

  const handleTriggerFileChooser = (tabId: string) => {
    if (autoAttachRawMd && activeHandoffBanner) {
      setBrowserState((prev) =>
        attachFileToTab(prev, tabId, activeHandoffBanner.rawFileName)
      );
      setSnackbarMessage(
        `Auto-attached ${activeHandoffBanner.rawFileName} via FileProvider`
      );
      return;
    }
    setPendingFileChooserTabId(tabId);
  };

  const handleResolveFileChooser = (
    action: 'attach_raw_md' | 'browse_other' | 'cancel'
  ) => {
    const tabId = pendingFileChooserTabId;
    setPendingFileChooserTabId(null);
    if (!tabId) return;

    if (action === 'attach_raw_md' && activeHandoffBanner) {
      setBrowserState((prev) =>
        attachFileToTab(prev, tabId, activeHandoffBanner.rawFileName)
      );
      setSnackbarMessage(
        `Attached ${activeHandoffBanner.rawFileName} via FileProvider`
      );
      return;
    }

    if (action === 'browse_other') {
      browseTargetTabRef.current = tabId;
      fileBrowseInputRef.current?.click();
    }
  };

  const handleDetachFile = (tabId: string) => {
    setBrowserState((prev) => attachFileToTab(prev, tabId, null));
  };

  const handleQuotaDetected = (tabId: string, reason: string) => {
    const tab = browserState.tabs[tabId];
    if (!tab) return;
    const now = Date.now();
    setNowEpochMs(now);
    const updatedWithCooldown = markTabCooldown(browserState, tabId, FIVE_HOURS_MS, now);
    setBrowserState(updatedWithCooldown);

    const nextSameProvider = compressionSettings.autoContinueSameProvider
      ? findNextAvailableSameProviderSlot(updatedWithCooldown, tabId, now)
      : null;

    if (nextSameProvider) {
      setQuotaAlert(null);
      setBrowserState((prev) => clearSimulatedQuotaBanner(prev, tabId));
      setSnackbarMessage(
        `Quota limit reached on ${tab.customLabel} — rotating to ${nextSameProvider.customLabel}...`
      );
      const container = simulatorRef.current?.getTabContainer(tabId) ?? null;
      void handleExtractDomContainer(tabId, container, 'transfer', {
        targetTabId: nextSameProvider.tabId,
        autoSend: true,
      });
      return;
    }

    setQuotaAlert({
      tabId,
      providerId: tab.presetId,
      providerLabel: tab.customLabel,
      reason,
    });
  };

  const handleMarkActiveCooldown = () => {
    const active = browserState.tabs[browserState.activeTabId];
    if (!active) return;
    const now = Date.now();
    setNowEpochMs(now);
    setBrowserState((prev) => markTabCooldown(prev, active.tabId, FIVE_HOURS_MS, now));
    setSnackbarMessage(`${active.customLabel} marked on 5h quota cooldown`);
  };

  const handleClearCooldown = (tabId: string) => {
    const target = browserState.tabs[tabId];
    setBrowserState((prev) => clearTabCooldown(prev, tabId));
    if (target) {
      setSnackbarMessage(`Cleared cooldown timer on ${target.customLabel}`);
    }
  };

  const handleSaveScraperConfigJson = (rawJson: string): string | null => {
    try {
      parseScraperConfigJson(rawJson);
      setScraperConfigJson(rawJson);
      persistScraperConfigJson(rawJson);
      setSnackbarMessage('Saved live scraper_profiles.json override');
      return null;
    } catch (err) {
      return err instanceof Error ? err.message : 'Invalid scraper_profiles.json format';
    }
  };

  const handleResetScraperConfigJson = (): string => {
    setScraperConfigJson(BUNDLED_SCRAPER_PROFILES_JSON);
    persistScraperConfigJson(BUNDLED_SCRAPER_PROFILES_JSON);
    setSnackbarMessage('Reset scraper_profiles.json to bundled defaults');
    return BUNDLED_SCRAPER_PROFILES_JSON;
  };

  const handleSimulateConnectionError = () => {
    const active = browserState.tabs[browserState.activeTabId];
    if (!active) return;
    setBrowserState((prev) =>
      setTabConnectionError(prev, active.tabId, {
        failingUrl: getCurrentTabUrl(active),
        errorCode: -2,
        description: 'ERR_INTERNET_DISCONNECTED',
      })
    );
  };

  const handleRetryConnection = (tabId: string) => {
    const target = browserState.tabs[tabId];
    setBrowserState((prev) => reloadTab(prev, tabId));
    if (target) {
      setSnackbarMessage(`Retrying connection on ${target.customLabel}...`);
    }
  };

  const handleDismissQuotaAlert = () => {
    if (quotaAlert) {
      setBrowserState((prev) =>
        clearSimulatedQuotaBanner(prev, quotaAlert.tabId)
      );
    }
    setQuotaAlert(null);
  };

  const handleExtractFromQuotaAlert = (domContainer: HTMLElement | null) => {
    const targetId = quotaAlert?.tabId ?? browserState.activeTabId;
    setQuotaAlert(null);
    setBrowserState((prev) => clearSimulatedQuotaBanner(prev, targetId));
    void handleExtractDomContainer(targetId, domContainer, 'transfer');
  };

  const handleLongChatThresholdExceeded = (tabId: string, charCount: number) => {
    if (
      isCompressing ||
      isInjectingHandoff ||
      Boolean(quickSummaryDialog) ||
      showTargetPicker ||
      Boolean(longChatAlert) ||
      Boolean(quotaAlert)
    ) {
      return;
    }
    const tab = browserState.tabs[tabId];
    if (!tab) return;
    const thresholdChars =
      scraperProfilesByPreset[tab.presetId].quotaTriggers.longChatThresholdChars;
    const lastAlerted = lastThresholdAlertCharCountByTabRef.current[tabId] ?? 0;
    const requiredChars =
      lastAlerted > 0
        ? Math.max(thresholdChars, lastAlerted + LONG_CHAT_STEP_INCREMENT_CHARS)
        : thresholdChars;
    if (charCount < requiredChars) {
      return;
    }
    lastThresholdAlertCharCountByTabRef.current[tabId] = charCount;
    setLongChatAlert({
      tabId,
      providerId: tab.presetId,
      providerLabel: tab.customLabel,
      charCount,
      thresholdChars,
    });
  };

  const handleContinueSameProvider = (
    tabId: string,
    domContainer: HTMLElement | null
  ) => {
    setQuotaAlert(null);
    setLongChatAlert(null);
    setBrowserState((prev) => clearSimulatedQuotaBanner(prev, tabId));
    const nextSameProvider = compressionSettings.autoContinueSameProvider
      ? findNextAvailableSameProviderSlot(browserState, tabId, Date.now())
      : null;
    if (nextSameProvider) {
      void handleExtractDomContainer(tabId, domContainer, 'transfer', {
        targetTabId: nextSameProvider.tabId,
        autoSend: true,
      });
    } else {
      void handleExtractDomContainer(tabId, domContainer, 'transfer');
    }
  };

  const handleReinjectSavedBrief = async (record: SavedTranscriptRecord) => {
    const activeTab = browserState.tabs[browserState.activeTabId];
    if (!activeTab) return;
    setShowSavedBriefsArchive(false);
    const brief = record.handoffBriefContent?.trim() || record.markdownContent;
    const rawFileName =
      record.rawTranscriptPath.split('/').pop() || 'chat_transcript.md';
    const promptText = buildTransferPrompt({
      handoffBriefContent: brief,
      sourceProviderLabel: record.providerLabel,
      rawTranscriptFileName: rawFileName,
      attachRawMd: false,
    });
    const profile = scraperProfilesByPreset[activeTab.presetId];
    const container = await waitForPromptInputReady(activeTab.tabId, profile);
    injectPromptIntoDomContainer({ container, profile, promptText });
    setBrowserState((prev) => updateTabDraft(prev, activeTab.tabId, promptText));
    setSnackbarMessage(
      `Re-injected Hop #${record.hopNumber} brief into ${activeTab.customLabel}`
    );
  };

  const handleCopySavedBrief = (record: SavedTranscriptRecord) => {
    const text = record.handoffBriefContent?.trim() || record.markdownContent;
    try {
      void navigator.clipboard?.writeText(text)?.catch(() => {});
    } catch {
      // Ignore clipboard unavailability in headless contexts
    }
    setSnackbarMessage(`Copied saved brief (${record.providerLabel})`);
  };

  const handleExportSavedTranscript = (record: SavedTranscriptRecord) => {
    const fileName = buildChatMarkdownDownloadFilename(
      record.providerLabel,
      record.createdAtEpochMs
    );
    handleDownloadMarkdown(record, fileName);
    setSnackbarMessage(`Exported ${fileName}`);
  };

  const handleCopyChatUrl = () => {
    const activeTab = browserState.tabs[browserState.activeTabId];
    if (!activeTab) return;
    const url = getCurrentTabUrl(activeTab);
    try {
      void navigator.clipboard?.writeText(url)?.catch(() => {});
    } catch {
      // Ignore clipboard unavailability in headless contexts
    }
    setSnackbarMessage(`Copied chat URL: ${url}`);
  };

  const handleOpenExternalBrowser = () => {
    const activeTab = browserState.tabs[browserState.activeTabId];
    if (!activeTab) return;
    const url = getCurrentTabUrl(activeTab);
    setSnackbarMessage(`Android Intent ACTION_VIEW prepared for ${url}`);
  };

  const handleRestoreUnsentDraft = (tabId: string) => {
    setBrowserState((prev) => restoreTabDraft(prev, tabId));
    setSnackbarMessage('Restored unsent draft');
  };

  const handleDismissUnsentDraft = (tabId: string) => {
    setBrowserState((prev) => dismissTabDraftBackup(prev, tabId));
  };

  const handleLiveContextMeasured = (tabId: string, charCount: number) => {
    setBrowserState((prev) => updateTabLiveContextCharCount(prev, tabId, charCount));
  };

  const handleSummarizeFromLongChatAlert = (domContainer: HTMLElement | null) => {
    const targetId = longChatAlert?.tabId ?? browserState.activeTabId;
    setLongChatAlert(null);
    void handleExtractDomContainer(targetId, domContainer, 'summary_only');
  };

  const handleExtractFromLongChatAlert = (domContainer: HTMLElement | null) => {
    const targetId = longChatAlert?.tabId ?? browserState.activeTabId;
    setLongChatAlert(null);
    void handleExtractDomContainer(targetId, domContainer, 'transfer');
  };

  const handleCopyQuickSummary = () => {
    if (!quickSummaryDialog) return;
    try {
      void navigator.clipboard?.writeText(quickSummaryDialog.summaryText)?.catch(() => {});
    } catch {
      // Clipboard API may be unavailable in headless/unfocused contexts
    }
    setSnackbarMessage('Copied 5-section summary to clipboard');
  };

  const handleSimulateQuotaBanner = () => {
    const activeId = browserState.activeTabId;
    setBrowserState((prev) =>
      injectSimulatedQuotaBanner(
        prev,
        activeId,
        "You've reached your limit for this model. Please try again later."
      )
    );
  };

  const handleSimulateLongChat = () => {
    const activeId = browserState.activeTabId;
    setBrowserState((prev) => injectSimulatedLongChatMessages(prev, activeId, 26_000));
  };

  const handleTestFalsePositiveChat = () => {
    const activeId = browserState.activeTabId;
    setBrowserState((prev) =>
      sendTabMessage(
        prev,
        activeId,
        "Why do AI sites say 'You've reached your limit' or 'quota exceeded'?"
      )
    );
  };

  const handleDownloadMarkdown = (
    record: SavedTranscriptRecord,
    overrideFileName?: string
  ) => {
    const fileName = overrideFileName ?? record.fileName;
    const blob = new Blob([record.markdownContent], {
      type: 'text/markdown;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleDownloadActiveTabMarkdown = (domContainer: HTMLElement | null) => {
    if (!domContainer || isCompressing || isInjectingHandoff) return;
    const tabId = browserState.activeTabId;
    const targetTab = browserState.tabs[tabId];
    if (!targetTab) return;

    const currentUrl = getCurrentTabUrl(targetTab);
    const profile = scraperProfilesByPreset[targetTab.presetId];
    const preset = getPreset(targetTab.presetId);
    const timestampMs = Date.now();
    const record = extractTranscriptFromDomContainer({
      container: domContainer,
      profile,
      sourceUrl: currentUrl,
      pageTitle: targetTab.title,
      providerLabelOverride: targetTab.customLabel,
      chainId: targetTab.activeChainId ?? `chain_${timestampMs}`,
      hopNumber: targetTab.nextHopNumber,
      timestampMs,
    });
    const exportFileName = buildChatMarkdownDownloadFilename(
      preset.label,
      timestampMs
    );
    const exportedRecord: SavedTranscriptRecord = {
      ...record,
      fileName: exportFileName,
      publicDownloadUri: `content://media/external/downloads/${exportFileName}`,
    };

    setSavedTranscripts((prev) => [exportedRecord, ...prev]);
    handleDownloadMarkdown(exportedRecord, exportFileName);
    setSnackbarMessage(`Saved ${exportFileName} (.md)`);
  };

  const handleDownloadLatestMarkdown = () => {
    if (!latestHandoffReady) return;
    const matched = savedTranscripts.find(
      (item) => item.id === latestHandoffReady.transcriptId
    );
    if (!matched) return;
    const exportFileName = buildChatMarkdownDownloadFilename(
      latestHandoffReady.sourceProviderLabel,
      latestHandoffReady.createdAtEpochMs
    );
    handleDownloadMarkdown(matched, exportFileName);
    setSnackbarMessage(`Saved ${exportFileName} (.md)`);
  };

  const handleDownloadHandoffBrief = (record: SavedTranscriptRecord) => {
    if (!record.handoffBriefContent || !record.handoffFileName) return;
    const blob = new Blob([record.handoffBriefContent], {
      type: 'text/plain;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = record.handoffFileName;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleDeleteTranscript = (id: string) => {
    setSavedTranscripts((prev) => prev.filter((item) => item.id !== id));
  };

  const handleDownloadProject = () => {
    const zipBytes = buildZipBytes(
      ANDROID_PROJECT_FILES.map((file) => ({
        path: file.path,
        content:
          file.path === 'app/src/main/assets/scraper_profiles.json'
            ? scraperConfigJson
            : file.content,
      }))
    );
    const blob = new Blob([zipBytes.buffer as ArrayBuffer], {
      type: 'application/zip',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'MultiAiBrowser-Android.zip';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div id="top" className="min-h-screen bg-slate-50 text-slate-900">
      <input
        ref={fileBrowseInputRef}
        type="file"
        accept=".md,.txt,text/markdown,text/plain"
        className="sr-only"
        aria-hidden="true"
        tabIndex={-1}
        onChange={(e) => {
          const pickedFile = e.target.files?.[0];
          const tabId = browseTargetTabRef.current ?? browserState.activeTabId;
          browseTargetTabRef.current = null;
          if (pickedFile) {
            setBrowserState((prev) =>
              attachFileToTab(prev, tabId, pickedFile.name)
            );
            setSnackbarMessage(`Attached ${pickedFile.name}`);
          }
          e.currentTarget.value = '';
        }}
      />

      <TopStudioBar
        activeView={activeView}
        onSelectView={setActiveView}
        onDownloadProject={handleDownloadProject}
      />

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:py-8">
        {activeView === 'preview' && (
          <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-12">
            {/* Primary Interactive Android Compose Device Preview */}
            <section className="lg:col-span-5" aria-label="Interactive Android browser preview">
              <MobileDeviceSimulator
                simulatorRef={simulatorRef}
                state={browserState}
                scraperProfilesByPreset={scraperProfilesByPreset}
                snackbarMessage={snackbarMessage}
                quotaAlert={quotaAlert}
                longChatAlert={longChatAlert}
                quickSummaryDialog={quickSummaryDialog}
                compressionSettings={compressionSettings}
                isSettingsOpen={isSettingsOpen}
                showAddAccountDialog={showAddAccountDialog}
                showNewTopicDialog={showNewTopicDialog}
                isCompressing={isCompressing}
                compressionStatusMessage={compressionStatusMessage}
                isInjectingHandoff={isInjectingHandoff}
                injectionStatusMessage={injectionStatusMessage}
                latestHandoffReady={latestHandoffReady}
                showTargetPicker={showTargetPicker}
                activeHandoffBanner={activeHandoffBanner}
                autoAttachRawMd={autoAttachRawMd}
                hasPendingFileChooser={pendingFileChooserTabId !== null}
                nowEpochMs={nowEpochMs}
                scraperConfigJson={scraperConfigJson}
                onSaveScraperConfigJson={handleSaveScraperConfigJson}
                onResetScraperConfigJson={handleResetScraperConfigJson}
                onMarkActiveCooldown={handleMarkActiveCooldown}
                onClearCooldown={handleClearCooldown}
                onRetryConnection={handleRetryConnection}
                onDismissSnackbar={() => setSnackbarMessage(null)}
                onOpenTargetPicker={() => setShowTargetPicker(true)}
                onDismissTargetPicker={() => setShowTargetPicker(false)}
                onSelectTargetAi={(targetTabId, fresh, attachRawMd) => {
                  void handleSelectTargetAi(targetTabId, fresh, attachRawMd);
                }}
                onDismissHandoffBanner={() => setActiveHandoffBanner(null)}
                onToggleAutoAttachRawMd={setAutoAttachRawMd}
                onAttachRawMdBackup={handleAttachRawMdBackup}
                onCopyRawMdPath={() => {
                  void handleCopyRawMdPath();
                }}
                onShareRawMdFile={handleShareRawMdFile}
                onReinjectBrief={() => {
                  void handleReinjectBrief();
                }}
                onTriggerFileChooser={handleTriggerFileChooser}
                onResolveFileChooser={handleResolveFileChooser}
                onDetachFile={handleDetachFile}
                onInspectHandoffBrief={() => setActiveView('transcripts')}
                onOpenSettings={() => setIsSettingsOpen(true)}
                onCloseSettings={() => setIsSettingsOpen(false)}
                onToggleDarkModeForWebsites={(enabled) =>
                  setBrowserState((prev) =>
                    updateWebViewConfig(prev, { darkModeForWebsites: enabled })
                  )
                }
                onSaveCompressionSettings={handleSaveCompressionSettings}
                onResetCompressionSettings={handleResetCompressionSettings}
                onTestConnection={handleTestConnection}
                summarizationError={summarizationError}
                onDismissSummarizationError={() => setSummarizationError(null)}
                onOpenSettingsFromSummarizationError={() => {
                  setSummarizationError(null);
                  setIsSettingsOpen(true);
                }}
                onOpenAddAccountDialog={() => setShowAddAccountDialog(true)}
                onCloseAddAccountDialog={() => setShowAddAccountDialog(false)}
                onAddAccountSlot={handleAddAccountSlot}
                onRemoveAccountSlot={handleRemoveAccountSlot}
                onOpenNewTopicDialog={() => setShowNewTopicDialog(true)}
                onCloseNewTopicDialog={() => setShowNewTopicDialog(false)}
                onCreateTopic={handleCreateTopic}
                onSelectTopic={handleSelectTopic}
                onSelectTab={handleSelectTab}
                onToggleDesktopMode={handleToggleDesktopMode}
                onToggleMicVoiceMode={handleToggleMicVoiceMode}
                onDownloadGeneratedFile={handleDownloadGeneratedFile}
                onToggleLayout={handleToggleLayout}
                onBack={handleBack}
                onForward={handleForward}
                onReload={handleReload}
                onResetHome={handleResetHome}
                onUpdateDraft={handleUpdateDraft}
                onSendMessage={handleSendMessage}
                onTriggerOAuth={handleTriggerOAuth}
                onNavigateUrl={handleNavigateUrl}
                onUpdateScroll={handleUpdateScroll}
                onSummarizeActiveTab={(dom) => {
                  void handleExtractDomContainer(browserState.activeTabId, dom, 'summary_only');
                }}
                onExtractActiveTab={(dom) => {
                  void handleExtractDomContainer(browserState.activeTabId, dom, 'transfer');
                }}
                onDownloadMarkdownActiveTab={handleDownloadActiveTabMarkdown}
                onDownloadLatestMarkdown={handleDownloadLatestMarkdown}
                onQuotaDetected={handleQuotaDetected}
                onDismissQuotaAlert={handleDismissQuotaAlert}
                onExtractFromQuotaAlert={handleExtractFromQuotaAlert}
                onLongChatThresholdExceeded={handleLongChatThresholdExceeded}
                onDismissLongChatAlert={() => setLongChatAlert(null)}
                onSummarizeFromLongChatAlert={handleSummarizeFromLongChatAlert}
                onExtractFromLongChatAlert={handleExtractFromLongChatAlert}
                onCopyQuickSummary={() => {
                  void handleCopyQuickSummary();
                }}
                onDismissQuickSummary={() => setQuickSummaryDialog(null)}
                savedTranscripts={savedTranscripts}
                showSavedBriefsArchive={showSavedBriefsArchive}
                onOpenSavedBriefsArchive={() => setShowSavedBriefsArchive(true)}
                onCloseSavedBriefsArchive={() => setShowSavedBriefsArchive(false)}
                onReinjectSavedBrief={(record) => {
                  void handleReinjectSavedBrief(record);
                }}
                onCopySavedBrief={handleCopySavedBrief}
                onExportSavedTranscript={handleExportSavedTranscript}
                onCopyChatUrl={handleCopyChatUrl}
                onOpenExternalBrowser={handleOpenExternalBrowser}
                onContinueSameProviderFromQuota={(dom) =>
                  handleContinueSameProvider(
                    quotaAlert?.tabId ?? browserState.activeTabId,
                    dom
                  )
                }
                onContinueSameProviderFromLongChat={(dom) =>
                  handleContinueSameProvider(
                    longChatAlert?.tabId ?? browserState.activeTabId,
                    dom
                  )
                }
                onRestoreUnsentDraft={handleRestoreUnsentDraft}
                onDismissUnsentDraft={handleDismissUnsentDraft}
                onLiveContextMeasured={handleLiveContextMeasured}
              />
            </section>

            {/* Live Companion Architecture & Persistence Inspector */}
            <section className="flex flex-col gap-6 lg:col-span-7">
              <div className="border-b border-slate-200 pb-5">
                <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl [text-wrap:balance]">
                  Self-Contained Multi-Topic AI Relay Browser
                </h1>
                <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-600">
                  Organize independent <code className="font-mono text-xs text-slate-800">TopicEntity</code> workspaces across isolated account slots (<code className="font-mono text-xs text-slate-800">SessionIsolationManager</code>), summarize transcripts strictly via real AI (<code className="font-mono text-xs text-slate-800">Cookie-Safe Web-Tab AI</code> or <code className="font-mono text-xs text-slate-800">CookieJar.NO_COOKIES</code> External API), and keep mobile RAM lean with a <code className="font-mono text-xs text-slate-800">{MAX_ACTIVE_WEBVIEWS}-WebView LRU Pool</code>.
                </p>

                <div className="mt-4 flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => setShowNewTopicDialog(true)}
                    className="min-h-[44px] whitespace-nowrap rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-blue-600"
                  >
                    + New Topic
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowAddAccountDialog(true)}
                    className="min-h-[44px] whitespace-nowrap rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-blue-600"
                  >
                    + Add Account Tab
                  </button>
                  <button
                    type="button"
                    onClick={handleSimulateQuotaBanner}
                    className="min-h-[44px] rounded-lg bg-amber-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-amber-700 focus-visible:outline-2 focus-visible:outline-blue-600"
                  >
                    Simulate Quota Banner
                  </button>
                  <button
                    type="button"
                    onClick={handleSimulateLongChat}
                    className="min-h-[44px] rounded-lg border border-blue-300 bg-blue-50 px-4 py-2 text-xs font-semibold text-blue-900 transition-colors hover:bg-blue-100 focus-visible:outline-2 focus-visible:outline-blue-600"
                  >
                    Simulate Long Chat (&gt;25k chars)
                  </button>
                  <button
                    type="button"
                    onClick={handleTestFalsePositiveChat}
                    className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-blue-600"
                  >
                    Send Quota Phrase in Chat
                  </button>
                  <button
                    type="button"
                    data-testid="simulate-connection-error-btn"
                    onClick={handleSimulateConnectionError}
                    className="min-h-[44px] rounded-lg border border-red-200 bg-red-50 px-4 py-2 text-xs font-semibold text-red-900 transition-colors hover:bg-red-100 focus-visible:outline-2 focus-visible:outline-blue-600"
                  >
                    Simulate Connection Error
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsSettingsOpen(true)}
                    className="min-h-[44px] rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-blue-600"
                  >
                    Compression Settings
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveView('transcripts')}
                    className="min-h-[44px] rounded-lg px-3 py-2 text-xs font-semibold text-blue-700 transition-colors hover:bg-blue-50 tabular-nums focus-visible:outline-2 focus-visible:outline-blue-600"
                  >
                    Saved Transcripts ({savedTranscripts.length}) &rarr;
                  </button>
                </div>
              </div>

              <WebViewConfigPanel
                state={browserState}
                onUpdateConfig={handleUpdateConfig}
                compact
              />
            </section>
          </div>
        )}

        {activeView === 'transcripts' && (
          <div className="mx-auto max-w-5xl">
            <div className="mb-6">
              <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
                Extracted Transcripts &amp; Multi-Hop Relay Briefs
              </h1>
              <p className="mt-1 text-sm text-slate-600">
                Inspect Room-persisted Markdown exports (<code className="font-mono text-xs text-slate-800">chat_transcript_[timestamp].md</code>), merged multi-hop handoff briefs (<code className="font-mono text-xs text-slate-800">handoff_brief_[timestamp].txt</code>), and customize <code className="font-mono text-xs text-slate-800">scraper_profiles.json</code>.
              </p>
            </div>
            <TranscriptsPanel
              transcripts={savedTranscripts}
              scraperConfigJson={scraperConfigJson}
              onUpdateScraperConfigJson={(nextJson) => {
                setScraperConfigJson(nextJson);
                persistScraperConfigJson(nextJson);
              }}
              onResetScraperConfigJson={() => {
                void handleResetScraperConfigJson();
              }}
              onDeleteTranscript={handleDeleteTranscript}
              onDownloadMarkdown={handleDownloadMarkdown}
              onDownloadHandoffBrief={handleDownloadHandoffBrief}
            />
          </div>
        )}

        {activeView === 'config' && (
          <div className="mx-auto max-w-4xl">
            <div className="mb-6">
              <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
                WebView Configuration &amp; OAuth Diagnostics
              </h1>
              <p className="mt-1 text-sm text-slate-600">
                Toggle Android <code className="font-mono text-xs text-slate-800">WebSettings</code> and <code className="font-mono text-xs text-slate-800">CookieManager</code> options to test how AI web apps, isolated account slots, and Google OAuth behave in the preview.
              </p>
            </div>
            <WebViewConfigPanel
              state={browserState}
              onUpdateConfig={handleUpdateConfig}
            />
          </div>
        )}

        {activeView === 'source' && (
          <div>
            <div className="mb-6">
              <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
                Native Kotlin &amp; Jetpack Compose Project
              </h1>
              <p className="mt-1 text-sm text-slate-600">
                Complete Android Studio Gradle project located in <code className="font-mono text-xs text-slate-800">app/src/main/</code>.
              </p>
            </div>
            <KotlinSourceExplorer />
          </div>
        )}
      </main>
    </div>
  );
}
