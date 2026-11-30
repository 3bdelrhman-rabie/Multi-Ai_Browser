import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  ArrowRightLeft,
  Bot,
  CheckCircle2,
  Clock,
  Compass,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileText,
  History,
  Home,
  Loader2,
  Lock,
  Mic,
  MicOff,
  Monitor,
  MoreVertical,
  PanelBottom,
  Paperclip,
  Plus,
  RefreshCw,
  RotateCcw,
  RotateCw,
  ScrollText,
  Search,
  Send,
  Settings,
  Share2,
  ShieldAlert,
  Smartphone,
  Sparkles,
  UserCheck,
  WifiOff,
  X,
} from 'lucide-react';
import { type FormEvent, useEffect, useImperativeHandle, useRef, useState } from 'react';
import {
  AI_PRESETS,
  type AiPreset,
  type AiPresetId,
  type BrowserState,
  DEFAULT_ANDROID_WEBVIEW_UA,
  type TabSession,
  type TopicWorkspace,
  evaluateOAuthCompatibility,
  extractHost,
  formatCooldownRemaining,
  getCurrentTabUrl,
  getLiveContextUsage,
  getPreset,
} from '../utils/browserEngine';
import {
  type CompressionSettings,
  type ConnectionTestResult,
  DEFAULT_BASE_URLS,
  DEFAULT_COMPRESSION_SETTINGS,
  type HandoffReadyEvent,
  type LlmProviderFormat,
  QUICK_PROVIDER_PRESETS,
  type QuickProviderPreset,
  type SummarizationMode,
} from '../utils/compressionEngine';
import {
  type ActiveHandoffBanner,
  RAW_MD_AUTO_SUGGEST_CHAR_LIMIT,
  isStrictQuotaProvider,
  shouldDefaultAttachRawMd,
} from '../utils/handoffInjector';
import {
  type SavedTranscriptRecord,
  type ScraperProfile,
  detectQuotaTriggerInDom,
  evaluateLongChatThreshold,
  measureChatCharacterCountInDom,
} from '../utils/transcriptExtractor';

export interface QuotaAlertMirror {
  tabId: string;
  providerId: AiPresetId;
  providerLabel: string;
  reason: string;
}

export interface LongChatAlertMirror {
  tabId: string;
  providerId: AiPresetId;
  providerLabel: string;
  charCount: number;
  thresholdChars: number;
}

export interface QuickSummaryDialogMirror {
  transcriptId: string;
  providerLabel: string;
  summaryText: string;
  chunkCount: number;
  chainId: string;
  hopNumber: number;
}

export interface SummarizationErrorMirror {
  message: string;
  canOpenSettings: boolean;
}

export interface MobileDeviceSimulatorHandle {
  getTabContainer: (tabId: string) => HTMLElement | null;
}

interface MobileDeviceSimulatorProps {
  simulatorRef?: React.Ref<MobileDeviceSimulatorHandle>;
  state: BrowserState;
  scraperProfilesByPreset: Record<AiPresetId, ScraperProfile>;
  snackbarMessage: string | null;
  quotaAlert: QuotaAlertMirror | null;
  longChatAlert: LongChatAlertMirror | null;
  quickSummaryDialog: QuickSummaryDialogMirror | null;
  compressionSettings: CompressionSettings;
  isSettingsOpen: boolean;
  showAddAccountDialog: boolean;
  showNewTopicDialog: boolean;
  isCompressing: boolean;
  compressionStatusMessage: string | null;
  isInjectingHandoff: boolean;
  injectionStatusMessage: string | null;
  latestHandoffReady: HandoffReadyEvent | null;
  showTargetPicker: boolean;
  activeHandoffBanner: ActiveHandoffBanner | null;
  autoAttachRawMd: boolean;
  hasPendingFileChooser: boolean;
  nowEpochMs: number;
  scraperConfigJson: string;
  onSaveScraperConfigJson: (rawJson: string) => string | null;
  onResetScraperConfigJson: () => string;
  onMarkActiveCooldown: () => void;
  onClearCooldown: (tabId: string) => void;
  onRetryConnection: (tabId: string) => void;
  onDismissSnackbar: () => void;
  onOpenTargetPicker: () => void;
  onDismissTargetPicker: () => void;
  onSelectTargetAi: (
    targetTabId: string,
    startFreshChat: boolean,
    attachRawMd: boolean
  ) => void;
  onDismissHandoffBanner: () => void;
  onToggleAutoAttachRawMd: (enabled: boolean) => void;
  onAttachRawMdBackup: () => void;
  onCopyRawMdPath: () => void;
  onShareRawMdFile: () => void;
  onReinjectBrief: () => void;
  onTriggerFileChooser: (tabId: string) => void;
  onResolveFileChooser: (action: 'attach_raw_md' | 'browse_other' | 'cancel') => void;
  onDetachFile: (tabId: string) => void;
  onInspectHandoffBrief: () => void;
  onOpenSettings: () => void;
  onCloseSettings: () => void;
  onToggleDarkModeForWebsites: (enabled: boolean) => void;
  onSaveCompressionSettings: (updated: CompressionSettings) => void;
  onResetCompressionSettings: () => void;
  onTestConnection: (draft: CompressionSettings) => Promise<ConnectionTestResult>;
  summarizationError: SummarizationErrorMirror | null;
  onDismissSummarizationError: () => void;
  onOpenSettingsFromSummarizationError: () => void;
  onOpenAddAccountDialog: () => void;
  onCloseAddAccountDialog: () => void;
  onAddAccountSlot: (presetId: AiPresetId, customLabel: string) => void;
  onRemoveAccountSlot: (tabId: string) => void;
  onOpenNewTopicDialog: () => void;
  onCloseNewTopicDialog: () => void;
  onCreateTopic: (title: string, initialSlotId: string) => void;
  onSelectTopic: (topicId: string) => void;
  onSelectTab: (tabId: string) => void;
  onToggleDesktopMode: () => void;
  onToggleMicVoiceMode: (tabId: string) => void;
  onDownloadGeneratedFile: (tabId: string, fileName: string, content: string) => void;
  onToggleLayout: () => void;
  onBack: () => void;
  onForward: () => void;
  onReload: () => void;
  onResetHome: () => void;
  onUpdateDraft: (tabId: string, draft: string) => void;
  onSendMessage: (tabId: string, text: string) => void;
  onTriggerOAuth: (tabId: string) => void;
  onNavigateUrl: (tabId: string, url: string, title: string) => void;
  onUpdateScroll: (tabId: string, scrollY: number) => void;
  onSummarizeActiveTab: (activeDomContainer: HTMLElement | null) => void;
  onExtractActiveTab: (activeDomContainer: HTMLElement | null) => void;
  onDownloadMarkdownActiveTab: (activeDomContainer: HTMLElement | null) => void;
  onDownloadLatestMarkdown: () => void;
  onQuotaDetected: (tabId: string, reason: string) => void;
  onDismissQuotaAlert: () => void;
  onExtractFromQuotaAlert: (activeDomContainer: HTMLElement | null) => void;
  onLongChatThresholdExceeded: (tabId: string, charCount: number) => void;
  onDismissLongChatAlert: () => void;
  onSummarizeFromLongChatAlert: (activeDomContainer: HTMLElement | null) => void;
  onExtractFromLongChatAlert: (activeDomContainer: HTMLElement | null) => void;
  onCopyQuickSummary: () => void;
  onDismissQuickSummary: () => void;
  savedTranscripts: SavedTranscriptRecord[];
  showSavedBriefsArchive: boolean;
  onOpenSavedBriefsArchive: () => void;
  onCloseSavedBriefsArchive: () => void;
  onReinjectSavedBrief: (record: SavedTranscriptRecord) => void;
  onCopySavedBrief: (record: SavedTranscriptRecord) => void;
  onExportSavedTranscript: (record: SavedTranscriptRecord) => void;
  onCopyChatUrl: () => void;
  onOpenExternalBrowser: () => void;
  onContinueSameProviderFromQuota: (activeDomContainer: HTMLElement | null) => void;
  onContinueSameProviderFromLongChat: (activeDomContainer: HTMLElement | null) => void;
  onRestoreUnsentDraft: (tabId: string) => void;
  onDismissUnsentDraft: (tabId: string) => void;
  onLiveContextMeasured: (tabId: string, charCount: number) => void;
}

function PresetGlyph({ id, className }: { id: AiPresetId; className?: string }) {
  switch (id) {
    case 'chatgpt':
      return <Bot className={className} aria-hidden="true" />;
    case 'claude':
      return <Compass className={className} aria-hidden="true" />;
    case 'gemini':
      return <Sparkles className={className} aria-hidden="true" />;
    case 'deepseek':
      return <Search className={className} aria-hidden="true" />;
  }
}

export function MobileDeviceSimulator({
  simulatorRef,
  state,
  scraperProfilesByPreset,
  snackbarMessage,
  quotaAlert,
  longChatAlert,
  quickSummaryDialog,
  compressionSettings,
  isSettingsOpen,
  showAddAccountDialog,
  showNewTopicDialog,
  isCompressing,
  compressionStatusMessage,
  isInjectingHandoff,
  injectionStatusMessage,
  latestHandoffReady,
  showTargetPicker,
  activeHandoffBanner,
  autoAttachRawMd,
  hasPendingFileChooser,
  nowEpochMs,
  scraperConfigJson,
  onSaveScraperConfigJson,
  onResetScraperConfigJson,
  onMarkActiveCooldown,
  onClearCooldown,
  onRetryConnection,
  onDismissSnackbar,
  onOpenTargetPicker,
  onDismissTargetPicker,
  onSelectTargetAi,
  onDismissHandoffBanner,
  onToggleAutoAttachRawMd,
  onAttachRawMdBackup,
  onCopyRawMdPath,
  onShareRawMdFile,
  onReinjectBrief,
  onTriggerFileChooser,
  onResolveFileChooser,
  onDetachFile,
  onInspectHandoffBrief,
  onOpenSettings,
  onCloseSettings,
  onToggleDarkModeForWebsites,
  onSaveCompressionSettings,
  onResetCompressionSettings,
  onTestConnection,
  summarizationError,
  onDismissSummarizationError,
  onOpenSettingsFromSummarizationError,
  onOpenAddAccountDialog,
  onCloseAddAccountDialog,
  onAddAccountSlot,
  onRemoveAccountSlot,
  onOpenNewTopicDialog,
  onCloseNewTopicDialog,
  onCreateTopic,
  onSelectTopic,
  onSelectTab,
  onToggleDesktopMode,
  onToggleMicVoiceMode,
  onDownloadGeneratedFile,
  onToggleLayout,
  onBack,
  onForward,
  onReload,
  onResetHome,
  onUpdateDraft,
  onSendMessage,
  onTriggerOAuth,
  onNavigateUrl,
  onUpdateScroll,
  onSummarizeActiveTab,
  onExtractActiveTab,
  onDownloadMarkdownActiveTab,
  onDownloadLatestMarkdown,
  onQuotaDetected,
  onDismissQuotaAlert,
  onExtractFromQuotaAlert,
  onLongChatThresholdExceeded,
  onDismissLongChatAlert,
  onSummarizeFromLongChatAlert,
  onExtractFromLongChatAlert,
  onCopyQuickSummary,
  onDismissQuickSummary,
  savedTranscripts,
  showSavedBriefsArchive,
  onOpenSavedBriefsArchive,
  onCloseSavedBriefsArchive,
  onReinjectSavedBrief,
  onCopySavedBrief,
  onExportSavedTranscript,
  onCopyChatUrl,
  onOpenExternalBrowser,
  onContinueSameProviderFromQuota,
  onContinueSameProviderFromLongChat,
  onRestoreUnsentDraft,
  onDismissUnsentDraft,
  onLiveContextMeasured,
}: MobileDeviceSimulatorProps) {
  const activeTab = state.tabs[state.activeTabId] ?? state.tabs[state.tabOrder[0]];
  const activeCooldownLabel = formatCooldownRemaining(
    activeTab.cooldownUntilEpochMs,
    nowEpochMs
  );
  const activeProfile = scraperProfilesByPreset[activeTab.presetId];
  const liveUsage = getLiveContextUsage(
    activeTab.liveContextCharCount,
    activeProfile?.quotaTriggers.longChatThresholdChars ?? 25_000
  );
  const currentUrl = getCurrentTabUrl(activeTab);
  const canGoBack = activeTab.historyIndex > 0;
  const canGoForward = activeTab.historyIndex < activeTab.history.length - 1;
  const diagnostic = evaluateOAuthCompatibility(
    state.config,
    DEFAULT_ANDROID_WEBVIEW_UA,
    activeTab.isDesktopMode
  );
  const webViewRefs = useRef<Partial<Record<string, HTMLDivElement | null>>>({});
  const [isOverflowMenuOpen, setIsOverflowMenuOpen] = useState(false);

  useImperativeHandle(simulatorRef, () => ({
    getTabContainer: (tabId: string) => webViewRefs.current[tabId] ?? null,
  }));

  useEffect(() => {
    setIsOverflowMenuOpen(false);
  }, [state.activeTabId, isCompressing, isInjectingHandoff]);

  const orderedTabs = state.tabOrder
    .map((id) => state.tabs[id])
    .filter((t): t is TabSession => Boolean(t));

  return (
    <div
      className="relative mx-auto flex w-full max-w-[400px] flex-col overflow-hidden rounded-[28px] border border-slate-300 bg-white shadow-sm"
      data-testid="android-device-frame"
    >
      {/* Android Status Bar */}
      <div className="flex items-center justify-between bg-slate-900 px-5 py-2 text-[11px] font-medium text-slate-200">
        <span className="font-mono tabular-nums">9:04</span>
        <span>Android 15 · Compose WebView</span>
        <span className="font-mono tabular-nums">5G</span>
      </div>

      {isSettingsOpen ? (
        <SettingsScreenMirror
          currentSettings={compressionSettings}
          availableTabs={orderedTabs}
          darkModeForWebsites={state.config.darkModeForWebsites}
          onToggleDarkModeForWebsites={onToggleDarkModeForWebsites}
          scraperConfigJson={scraperConfigJson}
          onSaveScraperConfigJson={onSaveScraperConfigJson}
          onResetScraperConfigJson={onResetScraperConfigJson}
          onSaveSettings={(updated) => {
            onSaveCompressionSettings(updated);
            onCloseSettings();
          }}
          onResetDefaults={onResetCompressionSettings}
          onTestConnection={onTestConnection}
          onNavigateBack={onCloseSettings}
        />
      ) : (
        <>
          {/* Compose Top Address Bar */}
          <div className="border-b border-slate-200 bg-white px-1.5 py-1.5">
            <div className="flex items-center gap-0.5">
              <button
                type="button"
                onClick={onBack}
                disabled={!canGoBack}
                aria-label="Navigate back in active tab"
                className="flex h-9 w-7 shrink-0 items-center justify-center rounded-lg text-slate-700 transition-colors hover:bg-slate-100 disabled:text-slate-300 disabled:hover:bg-transparent focus-visible:outline-2 focus-visible:outline-blue-600"
              >
                <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={onForward}
                disabled={!canGoForward}
                aria-label="Navigate forward in active tab"
                className="flex h-9 w-7 shrink-0 items-center justify-center rounded-lg text-slate-700 transition-colors hover:bg-slate-100 disabled:text-slate-300 disabled:hover:bg-transparent focus-visible:outline-2 focus-visible:outline-blue-600"
              >
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>

              <div className="flex min-w-0 flex-1 items-center gap-1 px-1">
                <Lock className="h-3 w-3 shrink-0 text-blue-600" aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[11px] font-semibold text-slate-900">
                    {activeTab.nextHopNumber > 1
                      ? `${activeTab.customLabel} · Hop #${activeTab.nextHopNumber}`
                      : activeTab.customLabel}
                  </p>
                  <p className="truncate font-mono text-[10px] text-slate-500">
                    {extractHost(currentUrl)} · {activeTab.isDesktopMode ? 'Desktop' : 'Mobile'}
                  </p>
                </div>
              </div>

              <button
                type="button"
                data-testid="toggle-desktop-ua-btn"
                onClick={onToggleDesktopMode}
                aria-pressed={activeTab.isDesktopMode}
                aria-label={
                  activeTab.isDesktopMode
                    ? 'Switch to Mobile User-Agent'
                    : 'Switch to Desktop User-Agent'
                }
                title={
                  activeTab.isDesktopMode
                    ? 'Desktop Chrome UA active (tap for Mobile)'
                    : 'Mobile Chrome UA active (tap for Desktop)'
                }
                className={`flex h-9 w-7 shrink-0 items-center justify-center rounded-lg transition-colors focus-visible:outline-2 focus-visible:outline-blue-600 ${
                  activeTab.isDesktopMode
                    ? 'bg-blue-50 text-blue-700'
                    : 'text-slate-700 hover:bg-slate-100'
                }`}
              >
                {activeTab.isDesktopMode ? (
                  <Monitor className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <Smartphone className="h-3.5 w-3.5" aria-hidden="true" />
                )}
              </button>

              <button
                type="button"
                onClick={onReload}
                aria-label="Reload active WebView"
                className="flex h-9 w-7 shrink-0 items-center justify-center rounded-lg text-slate-700 transition-colors hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600"
              >
                <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={onResetHome}
                aria-label="Reset active tab to preset home URL"
                className="flex h-9 w-7 shrink-0 items-center justify-center rounded-lg text-slate-700 transition-colors hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600"
              >
                <Home className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={onToggleLayout}
                aria-label={
                  state.layoutMode === 'bottom_bar'
                    ? 'Switch to top tab switcher'
                    : 'Switch to bottom navigation bar'
                }
                title={
                  state.layoutMode === 'bottom_bar'
                    ? 'Switch to top tab switcher'
                    : 'Switch to bottom navigation bar'
                }
                className="flex h-9 w-7 shrink-0 items-center justify-center rounded-lg text-slate-700 transition-colors hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600"
              >
                <PanelBottom className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                data-testid="open-settings-button"
                onClick={onOpenSettings}
                aria-label="Open compression settings"
                title="Compression Settings"
                className="flex h-9 w-7 shrink-0 items-center justify-center rounded-lg text-slate-700 transition-colors hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600"
              >
                <Settings className="h-3.5 w-3.5" aria-hidden="true" />
              </button>

              <div className="relative">
                <button
                  type="button"
                  data-testid="top-bar-more-menu-btn"
                  aria-haspopup="menu"
                  aria-expanded={isOverflowMenuOpen}
                  aria-label="More chat actions"
                  title="Chat actions menu"
                  onClick={() => setIsOverflowMenuOpen((open) => !open)}
                  className="flex h-9 w-7 shrink-0 items-center justify-center rounded-lg text-slate-700 transition-colors hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600"
                >
                  {isCompressing || isInjectingHandoff ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-600" aria-hidden="true" />
                  ) : (
                    <MoreVertical className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                </button>

                {isOverflowMenuOpen && (
                  <>
                    <div
                      aria-hidden="true"
                      onClick={() => setIsOverflowMenuOpen(false)}
                      className="fixed inset-0 z-30 bg-transparent"
                    />
                    <div
                      role="menu"
                      aria-label="Chat actions"
                      data-testid="top-bar-overflow-menu"
                      className="absolute top-10 right-0 z-40 w-64 overflow-hidden rounded-2xl border border-slate-200 bg-white p-1.5 shadow-xl"
                    >
                      <button
                        type="button"
                        role="menuitem"
                        data-testid="menu-action-transfer"
                        disabled={isCompressing || isInjectingHandoff}
                        onClick={() => {
                          setIsOverflowMenuOpen(false);
                          onExtractActiveTab(webViewRefs.current[state.activeTabId] ?? null);
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium text-slate-900 transition-colors hover:bg-slate-100 disabled:opacity-50"
                      >
                        <ArrowRightLeft className="h-4 w-4 shrink-0 text-blue-600" aria-hidden="true" />
                        <span>Extract &amp; Transfer to Another AI</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        data-testid="menu-action-summarize"
                        disabled={isCompressing || isInjectingHandoff}
                        onClick={() => {
                          setIsOverflowMenuOpen(false);
                          onSummarizeActiveTab(webViewRefs.current[state.activeTabId] ?? null);
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium text-slate-900 transition-colors hover:bg-slate-100 disabled:opacity-50"
                      >
                        <ScrollText className="h-4 w-4 shrink-0 text-slate-700" aria-hidden="true" />
                        <span>Quick Summary (Current Chat)</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        data-testid="menu-action-download-md"
                        disabled={isCompressing || isInjectingHandoff}
                        onClick={() => {
                          setIsOverflowMenuOpen(false);
                          onDownloadMarkdownActiveTab(
                            webViewRefs.current[state.activeTabId] ?? null
                          );
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium text-slate-900 transition-colors hover:bg-slate-100 disabled:opacity-50"
                      >
                        <FileText className="h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
                        <span>Download Chat as Markdown (.md)</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        data-testid="menu-action-saved-briefs"
                        onClick={() => {
                          setIsOverflowMenuOpen(false);
                          onOpenSavedBriefsArchive();
                        }}
                        className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs font-medium text-slate-900 transition-colors hover:bg-slate-100"
                      >
                        <span className="flex items-center gap-2.5">
                          <History className="h-4 w-4 shrink-0 text-indigo-600" aria-hidden="true" />
                          <span>Saved Briefs &amp; History</span>
                        </span>
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums text-slate-700">
                          {savedTranscripts.length}
                        </span>
                      </button>
                      <div className="my-1 border-t border-slate-100" />
                      <button
                        type="button"
                        role="menuitem"
                        data-testid="menu-action-copy-url"
                        onClick={() => {
                          setIsOverflowMenuOpen(false);
                          onCopyChatUrl();
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium text-slate-900 transition-colors hover:bg-slate-100"
                      >
                        <Copy className="h-4 w-4 shrink-0 text-slate-600" aria-hidden="true" />
                        <span>Copy Chat URL</span>
                      </button>
                      <button
                        type="button"
                        role="menuitem"
                        data-testid="menu-action-open-external"
                        onClick={() => {
                          setIsOverflowMenuOpen(false);
                          onOpenExternalBrowser();
                        }}
                        className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-medium text-slate-900 transition-colors hover:bg-slate-100"
                      >
                        <ExternalLink className="h-4 w-4 shrink-0 text-slate-600" aria-hidden="true" />
                        <span>Open in External Browser</span>
                      </button>
                      <div className="my-1 border-t border-slate-100" />
                      <button
                        type="button"
                        role="menuitem"
                        data-testid="menu-action-cooldown"
                        onClick={() => {
                          setIsOverflowMenuOpen(false);
                          if (activeCooldownLabel) {
                            onClearCooldown(activeTab.tabId);
                          } else {
                            onMarkActiveCooldown();
                          }
                        }}
                        className="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs font-medium text-slate-900 transition-colors hover:bg-slate-100"
                      >
                        <span className="flex items-center gap-2.5">
                          <Clock
                            className={`h-4 w-4 shrink-0 ${
                              activeCooldownLabel ? 'text-amber-600' : 'text-slate-600'
                            }`}
                            aria-hidden="true"
                          />
                          <span>Mark Account Cooldown (5h)</span>
                        </span>
                        {activeCooldownLabel && (
                          <span className="rounded bg-amber-100 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-900">
                            {activeCooldownLabel}
                          </span>
                        )}
                      </button>
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Topic Workspace Switcher Bar (Decoupled from Account Tabs) */}
          <div
            data-testid="topic-switcher-bar"
            className="flex items-center gap-1.5 overflow-x-auto border-b border-slate-200 bg-slate-50 px-2.5 py-1.5"
          >
            {state.topics.map((topic) => {
              const isSelected = topic.topicId === state.activeTopicId;
              const slotLabel =
                state.tabs[topic.activeAccountSlotId]?.customLabel ??
                topic.activeAccountSlotId;
              return (
                <button
                  key={topic.topicId}
                  type="button"
                  data-testid={`topic-chip-${topic.topicId}`}
                  aria-pressed={isSelected}
                  onClick={() => onSelectTopic(topic.topicId)}
                  title={`${topic.title} · ${slotLabel} · ${topic.lastChatUrl}`}
                  className={`inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border px-2 text-[11px] font-semibold whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-blue-600 ${
                    isSelected
                      ? 'border-blue-600 bg-blue-600 text-white'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  <span>{topic.title}</span>
                  {topic.hopCount > 1 && (
                    <span
                      className={`font-mono text-[10px] tabular-nums ${
                        isSelected ? 'text-blue-100' : 'text-slate-500'
                      }`}
                    >
                      · H{topic.hopCount}
                    </span>
                  )}
                </button>
              );
            })}
            <button
              type="button"
              data-testid="new-topic-btn"
              onClick={onOpenNewTopicDialog}
              className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-dashed border-slate-300 bg-white px-2 text-[11px] font-semibold text-slate-700 hover:border-blue-500 hover:text-blue-700 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-blue-600"
            >
              <Plus className="h-3 w-3" aria-hidden="true" />
              <span>New Topic</span>
            </button>
            <button
              type="button"
              data-testid="mark-cooldown-btn"
              onClick={() =>
                activeCooldownLabel
                  ? onClearCooldown(activeTab.tabId)
                  : onMarkActiveCooldown()
              }
              title={
                activeCooldownLabel
                  ? `Clear cooldown on ${activeTab.customLabel}`
                  : `Mark 5h quota cooldown on ${activeTab.customLabel}`
              }
              className={`ml-auto inline-flex h-7 shrink-0 items-center rounded-md border px-2 font-mono text-[10px] font-semibold whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-blue-600 ${
                activeCooldownLabel
                  ? 'border-amber-300 bg-amber-50 text-amber-900 hover:bg-amber-100'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
              }`}
            >
              {activeCooldownLabel ? `Cooldown ${activeCooldownLabel} (Clear)` : 'Mark Cooldown (5h)'}
            </button>
            <span
              data-testid="live-context-badge"
              data-status={liveUsage.isAmberWarning ? 'warning' : 'normal'}
              title={`Live context length: ${activeTab.liveContextCharCount.toLocaleString()} chars`}
              className={`shrink-0 rounded-md border px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums whitespace-nowrap ${
                liveUsage.isAmberWarning
                  ? 'border-amber-300 bg-amber-100 text-amber-900'
                  : 'border-emerald-300 bg-emerald-50 text-emerald-800'
              }`}
            >
              {liveUsage.label}
            </span>
            <span
              data-testid="lru-pool-indicator"
              className="shrink-0 pl-0.5 font-mono text-[10px] tabular-nums text-slate-500 whitespace-nowrap"
            >
              RAM {state.lruActiveTabIds.length}/2
            </span>
          </div>

          {/* Optional Top Tab Switcher (Multi-Account Scrollable + Add Slot) */}
          {state.layoutMode === 'top_tabs' && (
            <div
              role="tablist"
              aria-label="AI account tabs"
              data-testid="top-tab-switcher"
              className="flex items-center border-b border-slate-200 bg-slate-50"
            >
              <div className="flex flex-1 items-center overflow-x-auto">
                {orderedTabs.map((tab) => {
                  const isSelected = state.activeTabId === tab.tabId;
                  const cooldownLabel = formatCooldownRemaining(
                    tab.cooldownUntilEpochMs,
                    nowEpochMs
                  );
                  return (
                    <button
                      key={tab.tabId}
                      type="button"
                      role="tab"
                      aria-selected={isSelected}
                      data-testid={`tab-btn-${tab.tabId}`}
                      onClick={() => onSelectTab(tab.tabId)}
                      className={`flex min-h-[46px] min-w-[82px] shrink-0 flex-col items-center justify-center gap-0.5 border-b-2 px-2 py-1 text-[11px] font-medium whitespace-nowrap focus-visible:outline-2 focus-visible:outline-blue-600 ${
                        isSelected
                          ? 'border-blue-600 bg-white text-blue-700'
                          : 'border-transparent text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      <PresetGlyph id={tab.presetId} className="h-3.5 w-3.5" />
                      <span className="max-w-[84px] truncate">{tab.customLabel}</span>
                      {cooldownLabel && (
                        <span
                          data-testid={`tab-cooldown-${tab.tabId}`}
                          className="rounded bg-amber-100 px-1 py-0.2 font-mono text-[9px] font-semibold leading-tight tabular-nums text-amber-900"
                        >
                          {cooldownLabel}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                data-testid="add-account-slot-btn"
                onClick={onOpenAddAccountDialog}
                aria-label="Add Account Tab"
                title="Add isolated account slot"
                className="mx-1.5 inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-slate-300 bg-white px-2 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-blue-600"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Add</span>
              </button>
            </div>
          )}

          {/* PersistentWebViewHost + Extract & Transfer FAB + Compressing Loading + Snackbar */}
          <div
            className="relative h-[500px] w-full bg-slate-50"
            data-testid="persistent-webview-host"
          >
            {orderedTabs.map((tab) => {
              if (!tab.isInitialized) return null;
              const preset = getPreset(tab.presetId);
              const isVisible = state.activeTabId === tab.tabId;
              const profile = scraperProfilesByPreset[tab.presetId];

              return (
                <PersistentWebViewViewport
                  key={tab.tabId}
                  containerRef={(el) => {
                    webViewRefs.current[tab.tabId] = el;
                  }}
                  preset={preset}
                  tab={tab}
                  profile={profile}
                  isVisible={isVisible}
                  canRemoveTab={orderedTabs.length > 1}
                  jsEnabled={state.config.javaScriptEnabled}
                  darkModeForWebsites={state.config.darkModeForWebsites}
                  canPassOAuth={diagnostic.canPassGoogleOAuth}
                  nowEpochMs={nowEpochMs}
                  onRetryConnection={() => onRetryConnection(tab.tabId)}
                  onUpdateDraft={(val) => onUpdateDraft(tab.tabId, val)}
                  onSendMessage={(text) => onSendMessage(tab.tabId, text)}
                  onTriggerFileChooser={() => onTriggerFileChooser(tab.tabId)}
                  onDetachFile={() => onDetachFile(tab.tabId)}
                  onTriggerOAuth={() => onTriggerOAuth(tab.tabId)}
                  onToggleMicVoice={() => onToggleMicVoiceMode(tab.tabId)}
                  onDownloadArtifact={(name, content) =>
                    onDownloadGeneratedFile(tab.tabId, name, content)
                  }
                  onCloseTab={() => onRemoveAccountSlot(tab.tabId)}
                  onNavigateUrl={(url, title) => onNavigateUrl(tab.tabId, url, title)}
                  onUpdateScroll={(scrollY) => onUpdateScroll(tab.tabId, scrollY)}
                  onQuotaDetected={(reason) => onQuotaDetected(tab.tabId, reason)}
                  onLongChatThresholdExceeded={(charCount) =>
                    onLongChatThresholdExceeded(tab.tabId, charCount)
                  }
                  onLiveContextMeasured={(charCount) =>
                    onLiveContextMeasured(tab.tabId, charCount)
                  }
                />
              );
            })}

            {/* Compressing or Injecting Progress Surface */}
            {(isCompressing || isInjectingHandoff) && (
              <div
                role="status"
                aria-live="polite"
                data-testid="compressing-status-banner"
                className="absolute top-3 right-3 left-3 z-25 flex items-center gap-2.5 rounded-2xl border border-blue-200 bg-blue-50/95 px-3.5 py-2.5 text-xs font-medium text-blue-950 shadow-md backdrop-blur-xs"
              >
                <Loader2 className="h-4 w-4 shrink-0 animate-spin text-blue-700" aria-hidden="true" />
                <span className="truncate">
                  {isInjectingHandoff
                    ? injectionStatusMessage || 'Waiting for target AI input...'
                    : compressionStatusMessage || 'Compressing transcript into 5-section handoff brief...'}
                </span>
              </div>
            )}

            {/* Floating Handoff Ready Banner */}
            {!isCompressing && !isInjectingHandoff && activeHandoffBanner && (
              <div
                data-testid="handoff-ready-banner"
                className="absolute top-2 right-2.5 left-2.5 z-30 rounded-2xl border border-emerald-300 bg-emerald-50/95 p-2.5 text-xs text-emerald-950 shadow-md backdrop-blur-xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" aria-hidden="true" />
                    <div className="min-w-0">
                      <p className="text-[11.5px] font-semibold leading-snug [overflow-wrap:anywhere]">
                        Handoff Ready · {activeHandoffBanner.targetProviderLabel} (Hop #{activeHandoffBanner.hopNumber + 1} armed)
                      </p>
                      <p className="mt-0.5 font-mono text-[9.5px] leading-snug text-emerald-800 [overflow-wrap:anywhere]">
                        {activeHandoffBanner.attachRawMdMode
                          ? `Attach ${activeHandoffBanner.rawFileName} before sending`
                          : `Brief-Only Mode (~10% tokens) · ${activeHandoffBanner.rawFileName} saved in Room DB`}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={onDismissHandoffBanner}
                    aria-label="Dismiss handoff ready banner"
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-emerald-800 hover:bg-emerald-100"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>

                <label className="mt-1.5 flex cursor-pointer items-center justify-between gap-2 rounded-lg bg-white/80 px-2.5 py-1 text-[11px] font-medium text-slate-800">
                  <span>Auto-attach raw .md on file picker</span>
                  <input
                    type="checkbox"
                    checked={autoAttachRawMd}
                    onChange={(e) => onToggleAutoAttachRawMd(e.target.checked)}
                    className="h-3.5 w-3.5 accent-emerald-700"
                  />
                </label>

                <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={onCopyRawMdPath}
                    className="inline-flex min-h-[30px] items-center justify-center gap-1 rounded-lg border border-emerald-300 bg-white px-2 py-1 text-[10.5px] font-semibold text-emerald-900 hover:bg-emerald-100 whitespace-nowrap"
                  >
                    <Copy className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span>Copy Raw .md Path</span>
                  </button>
                  <button
                    type="button"
                    onClick={onShareRawMdFile}
                    className="inline-flex min-h-[30px] items-center justify-center gap-1 rounded-lg border border-emerald-300 bg-white px-2 py-1 text-[10.5px] font-semibold text-emerald-900 hover:bg-emerald-100 whitespace-nowrap"
                  >
                    <Share2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span>Share .md File</span>
                  </button>
                  <button
                    type="button"
                    data-testid="attach-raw-md-backup-btn"
                    onClick={onAttachRawMdBackup}
                    className="inline-flex min-h-[30px] items-center justify-center gap-1 rounded-lg border border-emerald-400 bg-white px-2 py-1 text-[10.5px] font-semibold text-emerald-900 hover:bg-emerald-100 whitespace-nowrap"
                  >
                    <Paperclip className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span>Attach Raw .md Backup</span>
                  </button>
                  <button
                    type="button"
                    onClick={onReinjectBrief}
                    className="inline-flex min-h-[30px] items-center justify-center gap-1 rounded-lg bg-emerald-700 px-2 py-1 text-[10.5px] font-semibold text-white hover:bg-emerald-800 whitespace-nowrap"
                  >
                    <RefreshCw className="h-3 w-3 shrink-0" aria-hidden="true" />
                    <span>Re-inject Brief</span>
                  </button>
                </div>
              </div>
            )}

            {/* Quick reopen chip if handoff was generated and banner dismissed */}
            {!isCompressing &&
              !isInjectingHandoff &&
              !activeHandoffBanner &&
              latestHandoffReady &&
              !snackbarMessage && (
                <div
                  data-testid="handoff-picker-reopen"
                  className={`absolute right-3 left-3 z-25 flex items-center justify-between gap-2 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-950 shadow-sm ${
                    activeTab.attachedFileName
                      ? 'bottom-[164px]'
                      : activeTab.draftPrompt.length > 0
                        ? 'bottom-[124px]'
                        : 'bottom-[76px]'
                  }`}
                >
                  <span className="truncate font-medium">
                    Hop #{latestHandoffReady.hopNumber} brief ready ({latestHandoffReady.chunkCount} chunk{latestHandoffReady.chunkCount === 1 ? '' : 's'})
                  </span>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={onInspectHandoffBrief}
                      className="min-h-[30px] rounded-lg border border-blue-300 bg-white px-2 py-1 text-[11px] font-semibold text-blue-900 hover:bg-blue-100 whitespace-nowrap"
                    >
                      Inspect
                    </button>
                    <button
                      type="button"
                      onClick={onOpenTargetPicker}
                      className="min-h-[30px] rounded-lg bg-blue-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
                    >
                      Transfer
                    </button>
                  </div>
                </div>
              )}

            {/* Floating Restore Unsent Draft Pill (Crash & Reload Protection) */}
            {!isCompressing &&
              !isInjectingHandoff &&
              !activeHandoffBanner &&
              activeTab.restorableDraftText && (
                <div
                  data-testid="restore-unsent-draft-pill"
                  className="absolute bottom-[74px] left-1/2 z-25 flex -translate-x-1/2 items-center gap-1 rounded-full border border-indigo-200 bg-indigo-50/95 py-1 pr-1.5 pl-3 text-xs font-semibold text-indigo-950 shadow-md backdrop-blur-xs"
                >
                  <button
                    type="button"
                    data-testid="restore-unsent-draft-btn"
                    onClick={() => onRestoreUnsentDraft(activeTab.tabId)}
                    className="inline-flex min-h-[28px] items-center gap-1.5 whitespace-nowrap hover:text-indigo-700 focus-visible:outline-2 focus-visible:outline-blue-600"
                  >
                    <RotateCcw className="h-3.5 w-3.5 text-indigo-700" aria-hidden="true" />
                    <span>Restore Unsent Draft</span>
                  </button>
                  <button
                    type="button"
                    data-testid="dismiss-unsent-draft-btn"
                    onClick={() => onDismissUnsentDraft(activeTab.tabId)}
                    aria-label="Dismiss unsent draft"
                    className="flex h-6 w-6 items-center justify-center rounded-full text-indigo-700 hover:bg-indigo-100"
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                  </button>
                </div>
              )}

            {/* Confirmation Snackbar */}
            {snackbarMessage && (
              <div
                role="status"
                aria-live="polite"
                data-testid="extraction-snackbar"
                className={`absolute right-3 left-3 z-30 flex items-center justify-between gap-2 rounded-xl bg-slate-900 px-3.5 py-2.5 text-xs text-white shadow-lg ${
                  activeTab.attachedFileName
                    ? 'bottom-[164px]'
                    : activeTab.draftPrompt.length > 0
                      ? 'bottom-[124px]'
                      : 'bottom-[76px]'
                }`}
              >
                <span className="min-w-0 flex-1 leading-snug [overflow-wrap:anywhere]">
                  {snackbarMessage}
                </span>
                <button
                  type="button"
                  onClick={onDismissSnackbar}
                  aria-label="Dismiss confirmation notification"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-slate-300 hover:bg-slate-800 hover:text-white focus-visible:outline-2 focus-visible:outline-white"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            )}
          </div>

          {/* Scrollable Multi-Account Bottom Navigation Bar + Add Account Tab button */}
          {state.layoutMode === 'bottom_bar' && (
            <nav
              role="tablist"
              aria-label="AI account tabs"
              data-testid="bottom-nav-bar"
              className="flex items-center border-t border-slate-200 bg-white px-1 py-1"
            >
              <div className="flex flex-1 items-center gap-0.5 overflow-x-auto">
                {orderedTabs.map((tab) => {
                  const isSelected = state.activeTabId === tab.tabId;
                  const cooldownLabel = formatCooldownRemaining(
                    tab.cooldownUntilEpochMs,
                    nowEpochMs
                  );
                  return (
                    <button
                      key={tab.tabId}
                      type="button"
                      role="tab"
                      aria-selected={isSelected}
                      data-testid={`tab-btn-${tab.tabId}`}
                      onClick={() => onSelectTab(tab.tabId)}
                      className={`flex min-h-[48px] min-w-[64px] flex-1 shrink-0 flex-col items-center justify-center gap-0.5 rounded-xl px-1 py-1 text-[10.5px] font-medium whitespace-nowrap focus-visible:outline-2 focus-visible:outline-blue-600 ${
                        isSelected
                          ? 'bg-blue-50 text-blue-700'
                          : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                      }`}
                    >
                      <PresetGlyph id={tab.presetId} className="h-4 w-4" />
                      <span className="max-w-[74px] truncate">{tab.customLabel}</span>
                      {cooldownLabel && (
                        <span
                          data-testid={`tab-cooldown-${tab.tabId}`}
                          className="rounded bg-amber-100 px-1 py-0.2 font-mono text-[9px] font-semibold leading-tight tabular-nums text-amber-900"
                        >
                          {cooldownLabel}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
              <button
                type="button"
                data-testid="add-account-slot-btn"
                onClick={onOpenAddAccountDialog}
                aria-label="Add Account Tab"
                title="+ Add Account Tab"
                className="ml-1 flex h-[42px] shrink-0 items-center gap-0.5 rounded-xl border border-slate-200 bg-slate-50 px-2 text-[10.5px] font-semibold text-slate-800 hover:bg-slate-100 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-blue-600"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Add</span>
              </button>
            </nav>
          )}

          {/* Add Account Slot Modal Dialog */}
          {showAddAccountDialog && (
            <AddAccountSlotDialogMirror
              existingTabs={orderedTabs}
              onCreateSlot={onAddAccountSlot}
              onDismiss={onCloseAddAccountDialog}
            />
          )}

          {/* New Topic Workspace Modal Dialog */}
          {showNewTopicDialog && (
            <NewTopicWorkspaceDialogMirror
              existingTopicsCount={state.topics.length}
              availableTabs={orderedTabs}
              defaultSlotId={state.activeTabId}
              onCreateTopic={onCreateTopic}
              onDismiss={onCloseNewTopicDialog}
            />
          )}

          {/* Material 3 ModalBottomSheet Mirror for Quota Detection */}
          {quotaAlert && (
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="quota-sheet-title"
              data-testid="quota-modal-sheet"
              className="absolute inset-0 z-40 flex items-end bg-slate-950/45 backdrop-blur-[1px]"
            >
              <div className="w-full rounded-t-3xl bg-white px-5 pt-3 pb-6 shadow-xl">
                <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-slate-300" aria-hidden="true" />
                <div className="flex items-center gap-2.5">
                  <AlertTriangle className="h-5 w-5 shrink-0 text-amber-600" aria-hidden="true" />
                  <h3
                    id="quota-sheet-title"
                    className="font-display text-base font-semibold text-slate-900"
                  >
                    Rate Limit Detected
                  </h3>
                </div>

                <p className="mt-2.5 text-sm leading-relaxed text-slate-800">
                  Quota limit reached on {quotaAlert.providerLabel}. Extract, compress, and transfer this chat to another AI?
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Detected trigger: {quotaAlert.reason}
                </p>

                <div className="mt-4 flex flex-col gap-2">
                  <button
                    type="button"
                    data-testid="quota-auto-continue-btn"
                    onClick={() =>
                      onContinueSameProviderFromQuota(
                        webViewRefs.current[quotaAlert.tabId] ??
                          webViewRefs.current[state.activeTabId] ??
                          null
                      )
                    }
                    className="min-h-[44px] w-full rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-blue-600"
                  >
                    Continue in Next {getPreset(quotaAlert.providerId).label} Account
                  </button>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={onDismissQuotaAlert}
                      className="min-h-[42px] flex-1 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-blue-600"
                    >
                      Dismiss
                    </button>
                    <button
                      type="button"
                      data-testid="quota-manual-picker-btn"
                      onClick={() =>
                        onExtractFromQuotaAlert(
                          webViewRefs.current[quotaAlert.tabId] ??
                            webViewRefs.current[state.activeTabId] ??
                            null
                        )
                      }
                      className="min-h-[42px] flex-[1.4] rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-900 hover:bg-slate-50 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-blue-600"
                    >
                      Choose Another AI
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Material 3 ModalBottomSheet Mirror for Long-Chat Character Threshold (>25k chars) */}
          {longChatAlert && (
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="long-chat-sheet-title"
              data-testid="long-chat-modal-sheet"
              className="absolute inset-0 z-40 flex items-end bg-slate-950/45 backdrop-blur-[1px]"
            >
              <div className="w-full rounded-t-3xl bg-white px-5 pt-3 pb-6 shadow-xl">
                <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-slate-300" aria-hidden="true" />
                <div className="flex items-center gap-2.5">
                  <ScrollText className="h-5 w-5 shrink-0 text-blue-600" aria-hidden="true" />
                  <h3
                    id="long-chat-sheet-title"
                    className="font-display text-base font-semibold text-slate-900"
                  >
                    Long Chat Threshold Reached
                  </h3>
                </div>

                <p className="mt-2.5 text-sm leading-relaxed text-slate-800">
                  Scraped {longChatAlert.charCount.toLocaleString()} characters on {longChatAlert.providerLabel} (threshold: {longChatAlert.thresholdChars.toLocaleString()}). Summarize or compress before hitting a quota limit?
                </p>

                <button
                  type="button"
                  data-testid="long-chat-auto-continue-btn"
                  onClick={() =>
                    onContinueSameProviderFromLongChat(
                      webViewRefs.current[longChatAlert.tabId] ??
                        webViewRefs.current[state.activeTabId] ??
                        null
                    )
                  }
                  className="mt-4 min-h-[44px] w-full rounded-xl bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-blue-600"
                >
                  Continue in Next {getPreset(longChatAlert.providerId).label} Account
                </button>

                <div className="mt-2.5 grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() =>
                      onSummarizeFromLongChatAlert(
                        webViewRefs.current[longChatAlert.tabId] ??
                          webViewRefs.current[state.activeTabId] ??
                          null
                      )
                    }
                    className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-blue-600"
                  >
                    Summarize Chat Only
                  </button>
                  <button
                    type="button"
                    data-testid="long-chat-manual-picker-btn"
                    onClick={() =>
                      onExtractFromLongChatAlert(
                        webViewRefs.current[longChatAlert.tabId] ??
                          webViewRefs.current[state.activeTabId] ??
                          null
                      )
                    }
                    className="min-h-[42px] rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-900 hover:bg-slate-50 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-blue-600"
                  >
                    Choose Another AI
                  </button>
                </div>

                <button
                  type="button"
                  onClick={onDismissLongChatAlert}
                  className="mt-2 min-h-[38px] w-full rounded-xl px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-100"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          {/* Material 3 Saved Briefs & History Archive Dialog */}
          {showSavedBriefsArchive && (
            <SavedBriefsArchiveDialogMirror
              transcripts={savedTranscripts}
              topics={state.topics}
              onReinject={onReinjectSavedBrief}
              onCopyBrief={onCopySavedBrief}
              onExportMd={onExportSavedTranscript}
              onDismiss={onCloseSavedBriefsArchive}
            />
          )}

          {/* Material 3 AlertDialog Mirror for Quick Summary ('Summarize Chat Only') */}
          {quickSummaryDialog && (
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="quick-summary-title"
              data-testid="quick-summary-dialog"
              className="absolute inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-3.5 backdrop-blur-[1px]"
            >
              <div className="flex max-h-[88%] w-full flex-col rounded-2xl bg-white p-4 shadow-2xl">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <ScrollText className="h-5 w-5 shrink-0 text-blue-600" aria-hidden="true" />
                    <h3
                      id="quick-summary-title"
                      className="truncate font-display text-sm font-semibold text-slate-900"
                    >
                      Quick Summary · {quickSummaryDialog.providerLabel}
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={onDismissQuickSummary}
                    aria-label="Close quick summary dialog"
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>

                <p className="mt-1 text-[11px] text-slate-500">
                  Saved 5-section summary ({quickSummaryDialog.chunkCount} chunk{quickSummaryDialog.chunkCount === 1 ? '' : 's'} · Hop #{quickSummaryDialog.hopNumber}) to Room DB without switching tabs.
                </p>

                <pre
                  data-testid="quick-summary-text"
                  className="mt-2.5 max-h-64 flex-1 overflow-y-auto whitespace-pre-wrap break-words rounded-xl bg-slate-950 p-3 font-mono text-[10px] leading-relaxed text-slate-100"
                >
                  <code>{quickSummaryDialog.summaryText}</code>
                </pre>

                <div className="mt-3.5 flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onDismissQuickSummary}
                    className="min-h-[40px] flex-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Close
                  </button>
                  <button
                    type="button"
                    data-testid="copy-quick-summary-btn"
                    onClick={onCopyQuickSummary}
                    className="inline-flex min-h-[40px] flex-[1.5] items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
                  >
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Copy Summary</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Material 3 AlertDialog Mirror for Strict Real-AI Summarization Failure */}
          {summarizationError && (
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="summarization-error-title"
              data-testid="summarization-error-dialog"
              className="absolute inset-0 z-50 flex items-center justify-center bg-slate-950/55 p-4 backdrop-blur-[1px]"
            >
              <div className="w-full rounded-2xl bg-white p-5 shadow-2xl">
                <div className="flex items-center gap-2.5">
                  <ShieldAlert className="h-5 w-5 shrink-0 text-red-600" aria-hidden="true" />
                  <h3
                    id="summarization-error-title"
                    className="font-display text-sm font-semibold text-slate-900"
                  >
                    AI Summarization Failed
                  </h3>
                </div>
                <p
                  data-testid="summarization-error-message"
                  className="mt-2.5 text-xs leading-relaxed text-slate-700"
                >
                  {summarizationError.message}
                </p>
                <div className="mt-4 flex items-center gap-2">
                  <button
                    type="button"
                    data-testid="summarization-error-dismiss-btn"
                    onClick={onDismissSummarizationError}
                    className="min-h-[40px] flex-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Dismiss
                  </button>
                  {summarizationError.canOpenSettings && (
                    <button
                      type="button"
                      data-testid="summarization-error-settings-btn"
                      onClick={onOpenSettingsFromSummarizationError}
                      className="min-h-[40px] flex-[1.4] rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
                    >
                      Open Settings
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Material 3 ModalBottomSheet Mirror: Transfer to Target AI (supports same-provider multi-account slots) */}
          {showTargetPicker && latestHandoffReady && (
            <TargetAiPickerSheet
              handoff={latestHandoffReady}
              availableTabs={orderedTabs.filter(
                (t) => t.tabId !== latestHandoffReady.sourceTabId
              )}
              nowEpochMs={nowEpochMs}
              onSelectTarget={onSelectTargetAi}
              onDownloadMarkdown={onDownloadLatestMarkdown}
              onAddAccountInstead={() => {
                onDismissTargetPicker();
                onOpenAddAccountDialog();
              }}
              onDismiss={onDismissTargetPicker}
            />
          )}

          {/* Material 3 AlertDialog Mirror: WebChromeClient.onShowFileChooser helper */}
          {hasPendingFileChooser && (
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="file-chooser-dialog-title"
              data-testid="file-chooser-helper-dialog"
              className="absolute inset-0 z-50 flex items-center justify-center bg-slate-950/45 p-4 backdrop-blur-[1px]"
            >
              <div className="w-full rounded-2xl bg-white p-5 shadow-xl">
                <div className="flex items-center gap-2.5">
                  <Paperclip className="h-5 w-5 text-blue-600" aria-hidden="true" />
                  <h3
                    id="file-chooser-dialog-title"
                    className="font-display text-sm font-semibold text-slate-900"
                  >
                    Attach Raw Transcript (.md)?
                  </h3>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-slate-600">
                  {activeHandoffBanner
                    ? `Supply ${activeHandoffBanner.rawFileName} via Android FileProvider directly into this AI upload input, or browse device files.`
                    : 'Select a file to attach to the AI prompt.'}
                </p>
                <div className="mt-4 flex flex-col gap-2">
                  {activeHandoffBanner && (
                    <button
                      type="button"
                      onClick={() => onResolveFileChooser('attach_raw_md')}
                      className="min-h-[42px] w-full rounded-xl bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700"
                    >
                      Attach Raw Transcript (.md)
                    </button>
                  )}
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => onResolveFileChooser('cancel')}
                      className="min-h-[40px] flex-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => onResolveFileChooser('browse_other')}
                      className="min-h-[40px] flex-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      Browse Files
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}

interface AddAccountSlotDialogMirrorProps {
  existingTabs: TabSession[];
  onCreateSlot: (presetId: AiPresetId, customLabel: string) => void;
  onDismiss: () => void;
}

function AddAccountSlotDialogMirror({
  existingTabs,
  onCreateSlot,
  onDismiss,
}: AddAccountSlotDialogMirrorProps) {
  const [selectedPreset, setSelectedPreset] = useState<AiPresetId>('claude');
  const nextNumber =
    existingTabs.filter((t) => t.presetId === selectedPreset).length + 1;
  const presetLabel = getPreset(selectedPreset).label;
  const [customLabel, setCustomLabel] = useState(`${presetLabel} #${nextNumber}`);

  const handleSelectProvider = (presetId: AiPresetId) => {
    setSelectedPreset(presetId);
    const count = existingTabs.filter((t) => t.presetId === presetId).length + 1;
    setCustomLabel(`${getPreset(presetId).label} #${count}`);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    onCreateSlot(selectedPreset, customLabel);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-account-dialog-title"
      data-testid="add-account-dialog"
      className="absolute inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[1px]"
    >
      <form
        onSubmit={handleSubmit}
        className="w-full rounded-2xl bg-white p-5 shadow-2xl"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Plus className="h-5 w-5 text-blue-600" aria-hidden="true" />
            <h3
              id="add-account-dialog-title"
              className="font-display text-sm font-semibold text-slate-900"
            >
              Add Isolated Account Tab
            </h3>
          </div>
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Close add account dialog"
            className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
          Creates an isolated cookie-partitioned WebView slot so multiple accounts on the same AI provider stay logged in simultaneously.
        </p>

        <div className="mt-3 grid grid-cols-2 gap-1.5">
          {AI_PRESETS.map((preset) => {
            const active = selectedPreset === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                data-testid={`add-provider-option-${preset.id}`}
                onClick={() => handleSelectProvider(preset.id)}
                className={`flex min-h-[38px] items-center gap-2 rounded-xl border px-3 py-1.5 text-xs font-semibold ${
                  active
                    ? 'border-blue-600 bg-blue-50 text-blue-800'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <PresetGlyph id={preset.id} className="h-3.5 w-3.5" />
                <span>{preset.label}</span>
              </button>
            );
          })}
        </div>

        <div className="mt-3">
          <label
            htmlFor="add-account-label-input"
            className="block text-[11px] font-semibold text-slate-700"
          >
            Account Slot Label
          </label>
          <input
            id="add-account-label-input"
            data-testid="add-account-label-input"
            type="text"
            value={customLabel}
            onChange={(e) => setCustomLabel(e.target.value)}
            placeholder={`${presetLabel} #${nextNumber} (Work)`}
            className="mt-1 min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
          />
        </div>

        <div className="mt-4 flex items-center gap-2">
          <button
            type="button"
            onClick={onDismiss}
            className="min-h-[40px] flex-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            data-testid="confirm-add-account-btn"
            className="min-h-[40px] flex-[1.4] rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
          >
            Add Account Tab
          </button>
        </div>
      </form>
    </div>
  );
}

interface TargetAiPickerSheetProps {
  handoff: HandoffReadyEvent;
  availableTabs: TabSession[];
  nowEpochMs: number;
  onSelectTarget: (
    targetTabId: string,
    startFreshChat: boolean,
    attachRawMd: boolean
  ) => void;
  onDownloadMarkdown: () => void;
  onAddAccountInstead: () => void;
  onDismiss: () => void;
}

function TargetAiPickerSheet({
  handoff,
  availableTabs,
  nowEpochMs,
  onSelectTarget,
  onDownloadMarkdown,
  onAddAccountInstead,
  onDismiss,
}: TargetAiPickerSheetProps) {
  const [startFreshChat, setStartFreshChat] = useState(true);
  const hasStrictQuotaTarget = availableTabs.some((t) =>
    isStrictQuotaProvider(t.presetId)
  );
  const [attachRawMd, setAttachRawMd] = useState(() =>
    shouldDefaultAttachRawMd(
      handoff.rawTranscriptCharCount,
      hasStrictQuotaTarget
    )
  );
  const [showPreview, setShowPreview] = useState(false);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="target-picker-title"
      data-testid="target-ai-picker-sheet"
      className="absolute inset-0 z-40 flex items-end bg-slate-950/45 backdrop-blur-[1px]"
    >
      <div className="max-h-[90%] w-full overflow-y-auto rounded-t-3xl bg-white px-5 pt-3 pb-6 shadow-xl">
        <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-slate-300" aria-hidden="true" />
        <div className="flex items-center justify-between gap-2">
          <h3
            id="target-picker-title"
            className="font-display text-base font-semibold text-slate-900"
          >
            Transfer to Target AI · Hop #{handoff.hopNumber}
          </h3>
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Close target AI picker"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
          Compressed {handoff.sourceProviderLabel} ({handoff.chunkCount} chunk{handoff.chunkCount === 1 ? '' : 's'}, {handoff.rawTranscriptCharCount.toLocaleString()} raw chars, Chain <code className="font-mono">{handoff.chainId}</code>). Self-Sufficient State Snapshot ready for Brief-Only transfer.
        </p>

        <label className="mt-3 flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-xs font-medium text-slate-800">
          <span>Start fresh chat URL on target account</span>
          <input
            type="checkbox"
            checked={startFreshChat}
            onChange={(e) => setStartFreshChat(e.target.checked)}
            className="h-4 w-4 accent-blue-600"
          />
        </label>

        <div className="mt-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5">
          <label className="flex cursor-pointer items-center justify-between gap-2 text-xs font-semibold text-slate-900">
            <span>Attach Raw .md File (Uses More Quota)</span>
            <input
              type="checkbox"
              data-testid="attach-raw-md-toggle"
              checked={attachRawMd}
              onChange={(e) => setAttachRawMd(e.target.checked)}
              className="h-4 w-4 accent-blue-600"
            />
          </label>
          <p className="mt-1 text-[11px] leading-snug text-slate-600">
            {handoff.rawTranscriptCharCount >= RAW_MD_AUTO_SUGGEST_CHAR_LIMIT
              ? `Brief-Only Mode recommended (~10% tokens). Raw .md is ${handoff.rawTranscriptCharCount.toLocaleString()} chars (>=12,000) and stays saved in Room DB.`
              : hasStrictQuotaTarget
                ? 'Defaults OFF (Brief-Only Mode) for strict-quota targets like Claude. Auto-suggests ON only under 12,000 chars for non-strict targets.'
                : `Auto-suggested ON because raw .md is under 12,000 chars (${handoff.rawTranscriptCharCount.toLocaleString()} chars).`}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowPreview((v) => !v)}
          className="mt-2.5 min-h-[38px] w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          {showPreview ? 'Hide Compressed Brief' : 'Preview Compressed Brief'}
        </button>

        {showPreview && (
          <pre
            data-testid="picker-brief-preview"
            className="mt-2 max-h-36 overflow-y-auto whitespace-pre-wrap break-words rounded-xl bg-slate-950 p-3 font-mono text-[10px] leading-relaxed text-slate-100"
          >
            <code>{handoff.handoffBriefText}</code>
          </pre>
        )}

        <div className="mt-3.5 flex flex-col gap-2">
          {availableTabs.map((targetTab) => {
            const preset = getPreset(targetTab.presetId);
            const isSameProvider = targetTab.presetId === handoff.sourceProviderId;
            const cooldownLabel = formatCooldownRemaining(
              targetTab.cooldownUntilEpochMs,
              nowEpochMs
            );
            return (
              <button
                key={targetTab.tabId}
                type="button"
                data-testid={`transfer-target-${targetTab.tabId}`}
                onClick={() =>
                  onSelectTarget(targetTab.tabId, startFreshChat, attachRawMd)
                }
                className="flex min-h-[44px] w-full items-center justify-between gap-1.5 rounded-xl bg-slate-900 px-3 py-2 text-[11px] font-semibold text-white hover:bg-slate-800"
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <PresetGlyph id={targetTab.presetId} className="h-4 w-4 shrink-0" />
                  <span className="truncate">
                    {attachRawMd
                      ? `Inject Brief + Raw .md into ${targetTab.customLabel}`
                      : `Inject Brief-Only into ${targetTab.customLabel}`}
                  </span>
                </span>
                <span className="shrink-0 font-mono text-[9.5px] text-slate-300">
                  {cooldownLabel
                    ? `Cooldown ${cooldownLabel}`
                    : isSameProvider
                      ? 'Alt Account'
                      : startFreshChat
                        ? preset.host
                        : targetTab.cookiePartitionKey}
                </span>
              </button>
            );
          })}

          <button
            type="button"
            data-testid="picker-download-md-btn"
            onClick={onDownloadMarkdown}
            className="flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
          >
            <FileText className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
            <span>Download Markdown (.md)</span>
          </button>

          <button
            type="button"
            onClick={onAddAccountInstead}
            className="flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Add New Account Slot</span>
          </button>
        </div>
      </div>
    </div>
  );
}

function NewTopicWorkspaceDialogMirror({
  existingTopicsCount,
  availableTabs,
  defaultSlotId,
  onCreateTopic,
  onDismiss,
}: {
  existingTopicsCount: number;
  availableTabs: TabSession[];
  defaultSlotId: string;
  onCreateTopic: (title: string, initialSlotId: string) => void;
  onDismiss: () => void;
}) {
  const suggestedTitle = `Topic ${String.fromCharCode(65 + existingTopicsCount)}`;
  const [title, setTitle] = useState(suggestedTitle);
  const [slotId, setSlotId] = useState(defaultSlotId);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    onCreateTopic(title, slotId);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-topic-dialog-title"
      data-testid="new-topic-dialog"
      className="absolute inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-[1px]"
    >
      <form
        onSubmit={handleSubmit}
        className="w-full rounded-2xl bg-white p-5 shadow-2xl"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Plus className="h-5 w-5 text-blue-600" aria-hidden="true" />
            <h3
              id="new-topic-dialog-title"
              className="font-display text-sm font-semibold text-slate-900"
            >
              New Topic Workspace
            </h3>
          </div>
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Close new topic dialog"
            className="flex h-7 w-7 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
          Decoupled from account tabs: each topic tracks its own active slot, last chat URL, hop count, and brief.
        </p>

        <div className="mt-3">
          <label
            htmlFor="new-topic-title-input"
            className="block text-[11px] font-semibold text-slate-700"
          >
            Topic Name
          </label>
          <input
            id="new-topic-title-input"
            data-testid="new-topic-title-input"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={suggestedTitle}
            className="mt-1 min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
          />
        </div>

        <div className="mt-3">
          <span className="block text-[11px] font-semibold text-slate-700">
            Initial Account Slot
          </span>
          <div className="mt-1.5 grid grid-cols-2 gap-1.5 max-h-32 overflow-y-auto">
            {availableTabs.map((tab) => {
              const active = slotId === tab.tabId;
              return (
                <button
                  key={tab.tabId}
                  type="button"
                  data-testid={`new-topic-slot-${tab.tabId}`}
                  onClick={() => setSlotId(tab.tabId)}
                  className={`flex min-h-[36px] items-center gap-1.5 rounded-xl border px-2.5 py-1 text-[11px] font-semibold ${
                    active
                      ? 'border-blue-600 bg-blue-50 text-blue-800'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  <PresetGlyph id={tab.presetId} className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{tab.customLabel}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="mt-4 flex items-center gap-2">
          <button
            type="button"
            onClick={onDismiss}
            className="min-h-[40px] flex-1 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            data-testid="confirm-new-topic-btn"
            className="min-h-[40px] flex-[1.4] rounded-xl bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap"
          >
            Create Topic
          </button>
        </div>
      </form>
    </div>
  );
}

interface SettingsScreenMirrorProps {
  currentSettings: CompressionSettings;
  availableTabs: TabSession[];
  darkModeForWebsites: boolean;
  onToggleDarkModeForWebsites: (enabled: boolean) => void;
  scraperConfigJson: string;
  onSaveScraperConfigJson: (rawJson: string) => string | null;
  onResetScraperConfigJson: () => string;
  onSaveSettings: (updated: CompressionSettings) => void;
  onResetDefaults: () => void;
  onTestConnection: (draft: CompressionSettings) => Promise<ConnectionTestResult>;
  onNavigateBack: () => void;
}

function SettingsScreenMirror({
  currentSettings,
  availableTabs,
  darkModeForWebsites,
  onToggleDarkModeForWebsites,
  scraperConfigJson,
  onSaveScraperConfigJson,
  onResetScraperConfigJson,
  onSaveSettings,
  onResetDefaults,
  onTestConnection,
  onNavigateBack,
}: SettingsScreenMirrorProps) {
  const [summarizationMode, setSummarizationMode] = useState<SummarizationMode>(
    currentSettings.summarizationMode
  );
  const [summarizerTabId, setSummarizerTabId] = useState<string>(
    currentSettings.summarizerTabId
  );
  const [providerFormat, setProviderFormat] = useState<LlmProviderFormat>(
    currentSettings.providerFormat
  );
  const [baseUrl, setBaseUrl] = useState<string>(currentSettings.baseUrl);
  const [apiKey, setApiKey] = useState<string>(currentSettings.apiKey);
  const [modelName, setModelName] = useState<string>(currentSettings.modelName);
  const [chunkSizeText, setChunkSizeText] = useState<string>(
    String(currentSettings.chunkSizeChars)
  );
  const [targetBudgetText, setTargetBudgetText] = useState<string>(
    String(currentSettings.targetBudgetChars ?? DEFAULT_COMPRESSION_SETTINGS.targetBudgetChars)
  );
  const [verbatimTailText, setVerbatimTailText] = useState<string>(
    String(currentSettings.verbatimTailTurns ?? DEFAULT_COMPRESSION_SETTINGS.verbatimTailTurns ?? 6)
  );
  const [autoContinueSameProvider, setAutoContinueSameProvider] = useState<boolean>(
    currentSettings.autoContinueSameProvider ?? true
  );
  const [showApiKey, setShowApiKey] = useState(false);
  const [showScraperEditor, setShowScraperEditor] = useState(false);
  const [scraperJsonDraft, setScraperJsonDraft] = useState(scraperConfigJson);
  const [scraperEditorError, setScraperEditorError] = useState<string | null>(null);
  const [isTestingConnection, setIsTestingConnection] = useState(false);
  const [connectionTestResult, setConnectionTestResult] =
    useState<ConnectionTestResult | null>(null);

  useEffect(() => {
    setSummarizationMode(currentSettings.summarizationMode);
    setSummarizerTabId(currentSettings.summarizerTabId);
    setProviderFormat(currentSettings.providerFormat);
    setBaseUrl(currentSettings.baseUrl);
    setApiKey(currentSettings.apiKey);
    setModelName(currentSettings.modelName);
    setChunkSizeText(String(currentSettings.chunkSizeChars));
    setTargetBudgetText(
      String(currentSettings.targetBudgetChars ?? DEFAULT_COMPRESSION_SETTINGS.targetBudgetChars)
    );
    setVerbatimTailText(
      String(currentSettings.verbatimTailTurns ?? DEFAULT_COMPRESSION_SETTINGS.verbatimTailTurns ?? 6)
    );
    setAutoContinueSameProvider(currentSettings.autoContinueSameProvider ?? true);
    setConnectionTestResult(null);
  }, [currentSettings]);

  useEffect(() => {
    setScraperJsonDraft(scraperConfigJson);
  }, [scraperConfigJson]);

  const handleFormatChange = (nextFormat: LlmProviderFormat) => {
    const prevDefault = DEFAULT_BASE_URLS[providerFormat];
    setProviderFormat(nextFormat);
    setConnectionTestResult(null);
    if (!baseUrl.trim() || baseUrl.trim() === prevDefault) {
      setBaseUrl(DEFAULT_BASE_URLS[nextFormat]);
    }
  };

  const applyQuickPreset = (preset: QuickProviderPreset) => {
    setSummarizationMode(preset.summarizationMode);
    setConnectionTestResult(null);
    if (preset.providerFormat) {
      setProviderFormat(preset.providerFormat);
    }
    if (preset.baseUrl) {
      setBaseUrl(preset.baseUrl);
    }
    if (preset.modelName) {
      setModelName(preset.modelName);
    }
    if (preset.clearApiKey) {
      setApiKey('');
    }
  };

  const isQuickPresetSelected = (preset: QuickProviderPreset): boolean => {
    if (preset.summarizationMode !== summarizationMode) return false;
    if (preset.id === 'web-tab') return summarizationMode === 'web_tab';
    const normalizedBase = baseUrl.trim().toLowerCase();
    if (preset.id === 'kilo') return normalizedBase.includes('api.kilo.ai');
    if (preset.id === 'gemini-free') return normalizedBase.includes('generativelanguage.googleapis.com');
    if (preset.id === 'groq') return normalizedBase.includes('api.groq.com');
    if (preset.id === 'openrouter') return normalizedBase.includes('openrouter.ai');
    if (preset.id === 'nvidia') return normalizedBase.includes('nvidia.com');
    return false;
  };

  const buildDraftSettings = (): CompressionSettings => {
    const parsedChunk = Number.parseInt(chunkSizeText, 10);
    const parsedBudget = Number.parseInt(targetBudgetText, 10);
    const parsedTailTurns = Number.parseInt(verbatimTailText, 10);
    return {
      summarizationMode,
      summarizerTabId,
      providerFormat,
      baseUrl,
      apiKey,
      modelName,
      chunkSizeChars: Number.isFinite(parsedChunk)
        ? parsedChunk
        : DEFAULT_COMPRESSION_SETTINGS.chunkSizeChars,
      targetBudgetChars: Number.isFinite(parsedBudget)
        ? parsedBudget
        : DEFAULT_COMPRESSION_SETTINGS.targetBudgetChars,
      autoContinueSameProvider,
      verbatimTailTurns: Number.isFinite(parsedTailTurns)
        ? parsedTailTurns
        : (DEFAULT_COMPRESSION_SETTINGS.verbatimTailTurns ?? 6),
    };
  };

  const handleRunTestConnection = async () => {
    if (isTestingConnection) return;
    setIsTestingConnection(true);
    setConnectionTestResult(null);
    try {
      const result = await onTestConnection(buildDraftSettings());
      setConnectionTestResult(result);
    } finally {
      setIsTestingConnection(false);
    }
  };

  const handleSave = (e: FormEvent) => {
    e.preventDefault();
    onSaveSettings(buildDraftSettings());
  };

  return (
    <div
      data-testid="android-settings-screen"
      className="flex h-[608px] flex-col bg-white"
    >
      {/* Material 3 TopAppBar */}
      <div className="flex items-center gap-2 border-b border-slate-200 px-2 py-1.5">
        <button
          type="button"
          onClick={onNavigateBack}
          aria-label="Back to browser"
          className="flex h-10 w-10 items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-blue-600"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        </button>
        <h2 className="font-display text-sm font-semibold text-slate-900">
          Compression Settings
        </h2>
      </div>

      {/* Scrollable Material 3 Form */}
      <form
        onSubmit={handleSave}
        className="flex min-h-0 flex-1 flex-col"
      >
        <div className="flex flex-1 flex-col gap-3.5 overflow-y-auto px-4 py-4">
        <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5">
          <div className="min-w-0">
            <label
              htmlFor="settings-dark-mode-websites"
              className="block cursor-pointer text-xs font-semibold text-slate-900"
            >
              Dark Mode for Websites
            </label>
            <p className="mt-0.5 text-[10.5px] leading-snug text-slate-500">
              Enforces WebView algorithmic darkening, #121212 background, and native site dark themes.
            </p>
          </div>
          <button
            id="settings-dark-mode-websites"
            type="button"
            role="switch"
            aria-checked={darkModeForWebsites}
            data-testid="toggle-dark-mode-websites"
            onClick={() => onToggleDarkModeForWebsites(!darkModeForWebsites)}
            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
              darkModeForWebsites ? 'bg-blue-600' : 'bg-slate-300'
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                darkModeForWebsites ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>

        <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5">
          <div className="min-w-0">
            <label
              htmlFor="settings-auto-continue-same-provider"
              className="block cursor-pointer text-xs font-semibold text-slate-900"
            >
              Auto-Continue to Same-Provider Account (#1 → #2)
            </label>
            <p className="mt-0.5 text-[10.5px] leading-snug text-slate-500">
              Automatically rotates to another non-cooldown slot of the exact same AI provider and clicks Send. Falls back to picker if none exist.
            </p>
          </div>
          <button
            id="settings-auto-continue-same-provider"
            type="button"
            role="switch"
            aria-checked={autoContinueSameProvider}
            data-testid="toggle-auto-continue-same-provider"
            onClick={() => setAutoContinueSameProvider((v) => !v)}
            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 ${
              autoContinueSameProvider ? 'bg-blue-600' : 'bg-slate-300'
            }`}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                autoContinueSameProvider ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>

        <div>
          <p className="text-xs font-semibold text-slate-900">
            Real AI Summarization Engine
          </p>
          <p className="mt-0.5 text-[11px] leading-relaxed text-slate-500">
            Strictly summarizes via a real AI model: either a dedicated Cookie-Safe Web-Tab AI session or an isolated External API (<code className="font-mono">CookieJar.NO_COOKIES</code>). Zero silent local chopping.
          </p>
        </div>

        <div>
          <span className="block text-[11px] font-semibold text-slate-700">
            Quick Provider Preset
          </span>
          <div className="mt-1.5 flex gap-1.5 overflow-x-auto pb-1">
            {QUICK_PROVIDER_PRESETS.map((preset) => {
              const selected = isQuickPresetSelected(preset);
              return (
                <button
                  key={preset.id}
                  type="button"
                  data-testid={`quick-preset-${preset.id}`}
                  aria-pressed={selected}
                  onClick={() => applyQuickPreset(preset)}
                  className={`min-h-[32px] shrink-0 rounded-lg border px-2.5 py-1 text-[10.5px] font-semibold whitespace-nowrap transition-colors ${
                    selected
                      ? 'border-blue-600 bg-blue-50 text-blue-800'
                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
        </div>

        <div>
          <span className="block text-[11px] font-semibold text-slate-700">
            Summarization Mode
          </span>
          <div
            role="radiogroup"
            aria-label="Summarization Mode"
            className="mt-1.5 grid grid-cols-2 rounded-xl border border-slate-200 bg-slate-100 p-0.5"
          >
            <button
              type="button"
              role="radio"
              data-testid="mode-radio-web_tab"
              aria-checked={summarizationMode === 'web_tab'}
              onClick={() => {
                setSummarizationMode('web_tab');
                setConnectionTestResult(null);
              }}
              className={`min-h-[34px] rounded-[10px] px-2 py-1 text-[11px] font-semibold whitespace-nowrap ${
                summarizationMode === 'web_tab'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Web-Tab AI (No Key)
            </button>
            <button
              type="button"
              role="radio"
              data-testid="mode-radio-external_api"
              aria-checked={summarizationMode === 'external_api'}
              onClick={() => {
                setSummarizationMode('external_api');
                setConnectionTestResult(null);
              }}
              className={`min-h-[34px] rounded-[10px] px-2 py-1 text-[11px] font-semibold whitespace-nowrap ${
                summarizationMode === 'external_api'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              External API (No Cookies)
            </button>
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 text-[11px] leading-relaxed text-slate-700">
          {summarizationMode === 'web_tab' ? (
            <>
              <p className="font-semibold text-slate-900">
                Cookie-Safe Web-Tab AI Summarizer (Default · Zero API Key)
              </p>
              <p className="mt-1">
                Sends transcripts exclusively to the dedicated AI tab you pick below without touching your active source tab cookies or viewport.
              </p>
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {availableTabs.map((tab) => {
                  const selected = summarizerTabId === tab.tabId;
                  return (
                    <button
                      key={tab.tabId}
                      type="button"
                      data-testid={`web-tab-slot-${tab.tabId}`}
                      aria-pressed={selected}
                      onClick={() => {
                        setSummarizerTabId(tab.tabId);
                        setConnectionTestResult(null);
                      }}
                      className={`min-h-[32px] rounded-lg border px-2.5 py-1 text-[10.5px] font-semibold whitespace-nowrap ${
                        selected
                          ? 'border-blue-600 bg-blue-50 text-blue-800'
                          : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-100'
                      }`}
                    >
                      {tab.customLabel}
                    </button>
                  );
                })}
              </div>
            </>
          ) : (
            <>
              <p className="font-semibold text-slate-900">
                External OpenAI-Compatible / Gemini REST Endpoint (CookieJar.NO_COOKIES)
              </p>
              <p className="mt-1">
                Calls the configured remote or local LLM endpoint cleanly isolated from WebView session cookies. API key is required for all non-loopback hosts.
              </p>
            </>
          )}
        </div>

        {summarizationMode === 'external_api' && (
          <>
            <div>
              <span className="block text-[11px] font-semibold text-slate-700">
                Provider Format
              </span>
              <div
                role="radiogroup"
                aria-label="Provider Format"
                className="mt-1.5 grid grid-cols-2 rounded-xl border border-slate-200 bg-slate-100 p-0.5"
              >
                <button
                  type="button"
                  role="radio"
                  aria-checked={providerFormat === 'openai_compatible'}
                  onClick={() => handleFormatChange('openai_compatible')}
                  className={`min-h-[36px] rounded-[10px] px-2 py-1 text-[11px] font-semibold whitespace-nowrap ${
                    providerFormat === 'openai_compatible'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  OpenAI-Compatible
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={providerFormat === 'gemini_rest'}
                  onClick={() => handleFormatChange('gemini_rest')}
                  className={`min-h-[36px] rounded-[10px] px-2 py-1 text-[11px] font-semibold whitespace-nowrap ${
                    providerFormat === 'gemini_rest'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Gemini REST API
                </button>
              </div>
            </div>

            <div>
              <label
                htmlFor="settings-base-url"
                className="block text-[11px] font-semibold text-slate-700"
              >
                Base URL
              </label>
              <input
                id="settings-base-url"
                type="url"
                value={baseUrl}
                onChange={(e) => {
                  setBaseUrl(e.target.value);
                  setConnectionTestResult(null);
                }}
                placeholder={DEFAULT_BASE_URLS[providerFormat]}
                className="mt-1 min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="settings-api-key"
                className="block text-[11px] font-semibold text-slate-700"
              >
                API Key (required for remote hosts; optional on 127.0.0.1 / localhost)
              </label>
              <div className="relative mt-1">
                <input
                  id="settings-api-key"
                  type={showApiKey ? 'text' : 'password'}
                  value={apiKey}
                  onChange={(e) => {
                    setApiKey(e.target.value);
                    setConnectionTestResult(null);
                  }}
                  placeholder="Enter provider API key"
                  className="min-h-[40px] w-full rounded-xl border border-slate-300 bg-white py-2 pr-10 pl-3 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowApiKey((v) => !v)}
                  aria-label={showApiKey ? 'Hide API key' : 'Show API key'}
                  className="absolute top-1/2 right-1 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
                >
                  {showApiKey ? (
                    <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            <div>
              <label
                htmlFor="settings-model-name"
                className="block text-[11px] font-semibold text-slate-700"
              >
                Model Name
              </label>
              <input
                id="settings-model-name"
                type="text"
                value={modelName}
                onChange={(e) => {
                  setModelName(e.target.value);
                  setConnectionTestResult(null);
                }}
                placeholder="kilo/auto"
                className="mt-1 min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
          </>
        )}

        <div className="flex flex-col gap-2">
          <button
            type="button"
            data-testid="test-connection-btn"
            disabled={isTestingConnection}
            onClick={() => {
              void handleRunTestConnection();
            }}
            className="inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-60"
          >
            {isTestingConnection && (
              <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-600" aria-hidden="true" />
            )}
            <span>{isTestingConnection ? 'Testing Connection...' : 'Test Connection'}</span>
          </button>
          {connectionTestResult && (
            <div
              role="status"
              data-testid="connection-test-result"
              data-ok={connectionTestResult.ok ? 'true' : 'false'}
              className={`rounded-xl border px-3 py-2 text-[11px] leading-snug ${
                connectionTestResult.ok
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                  : 'border-red-200 bg-red-50 text-red-900'
              }`}
            >
              {connectionTestResult.message}
            </div>
          )}
        </div>

        <div>
          <label
            htmlFor="settings-chunk-size"
            className="block text-[11px] font-semibold text-slate-700"
          >
            Chunk Size (chars)
          </label>
          <input
            id="settings-chunk-size"
            type="number"
            min={500}
            max={100000}
            step={500}
            value={chunkSizeText}
            onChange={(e) => setChunkSizeText(e.target.value)}
            className="mt-1 min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-xs tabular-nums text-slate-900 focus:border-blue-600 focus:outline-none"
          />
        </div>

        <div>
          <label
            htmlFor="settings-target-budget"
            className="block text-[11px] font-semibold text-slate-700"
          >
            Target Handoff Budget (chars)
          </label>
          <input
            id="settings-target-budget"
            type="number"
            min={4000}
            max={60000}
            step={1000}
            value={targetBudgetText}
            onChange={(e) => setTargetBudgetText(e.target.value)}
            className="mt-1 min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-xs tabular-nums text-slate-900 focus:border-blue-600 focus:outline-none"
          />
          <p className="mt-1 text-[10px] leading-snug text-slate-500">
            Adaptive Cline/Roo token budget (4,000–60,000 chars · ~
            {Math.floor(
              (Number.parseInt(targetBudgetText, 10) ||
                DEFAULT_COMPRESSION_SETTINGS.targetBudgetChars) / 3.8
            )}{' '}
            tokens) so briefs fit destination quotas without truncation.
          </p>
        </div>

        <div>
          <label
            htmlFor="settings-verbatim-tail-turns"
            className="block text-[11px] font-semibold text-slate-700"
          >
            Verbatim Tail Window (turns)
          </label>
          <input
            id="settings-verbatim-tail-turns"
            data-testid="settings-verbatim-tail-turns"
            type="number"
            min={2}
            max={12}
            step={1}
            value={verbatimTailText}
            onChange={(e) => setVerbatimTailText(e.target.value)}
            className="mt-1 min-h-[40px] w-full rounded-xl border border-slate-300 bg-white px-3 font-mono text-xs tabular-nums text-slate-900 focus:border-blue-600 focus:outline-none"
          />
          <p className="mt-1 text-[10px] leading-snug text-slate-500">
            Operit Tier-2 recent turns kept 100% untouched at the bottom (2–12 turns; adapts down automatically if budget is tight).
          </p>
        </div>

        {/* In-App Live scraper_profiles.json Selector Editor */}
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-[11px] font-semibold text-slate-900">
                Edit Scraper Selectors
              </p>
              <p className="text-[10px] leading-snug text-slate-500">
                Live filesDir/scraper_profiles.json override without APK rebuild.
              </p>
            </div>
            <button
              type="button"
              data-testid="edit-scraper-selectors-toggle"
              aria-expanded={showScraperEditor}
              onClick={() => {
                setShowScraperEditor((v) => !v);
                setScraperEditorError(null);
              }}
              className="min-h-[34px] shrink-0 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-800 hover:bg-slate-100 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-blue-600"
            >
              {showScraperEditor ? 'Hide JSON' : 'Edit JSON'}
            </button>
          </div>

          {showScraperEditor && (
            <div className="mt-2.5 flex flex-col gap-2">
              <label htmlFor="scraper-selectors-editor" className="sr-only">
                scraper_profiles.json JSON editor
              </label>
              <textarea
                id="scraper-selectors-editor"
                data-testid="scraper-selectors-editor"
                rows={7}
                value={scraperJsonDraft}
                onChange={(e) => {
                  setScraperJsonDraft(e.target.value);
                  setScraperEditorError(null);
                }}
                className="w-full rounded-xl border border-slate-300 bg-slate-950 p-2.5 font-mono text-[10px] leading-relaxed text-slate-100 focus:border-blue-500 focus:outline-none"
              />
              {scraperEditorError && (
                <p
                  data-testid="scraper-selectors-error"
                  role="alert"
                  className="text-[10.5px] font-medium text-red-700"
                >
                  {scraperEditorError}
                </p>
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="reset-scraper-selectors-btn"
                  onClick={() => {
                    const resetJson = onResetScraperConfigJson();
                    setScraperJsonDraft(resetJson);
                    setScraperEditorError(null);
                  }}
                  className="min-h-[36px] flex-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                >
                  Reset to Defaults
                </button>
                <button
                  type="button"
                  data-testid="save-scraper-selectors-btn"
                  onClick={() => {
                    const err = onSaveScraperConfigJson(scraperJsonDraft);
                    setScraperEditorError(err);
                  }}
                  className="min-h-[36px] flex-1 rounded-lg bg-slate-900 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
                >
                  Save
                </button>
              </div>
            </div>
          )}
        </div>

        </div>

        <div className="flex shrink-0 items-center gap-2.5 border-t border-slate-200 bg-white px-4 py-3">
          <button
            type="button"
            onClick={onResetDefaults}
            className="min-h-[42px] flex-1 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-blue-600"
          >
            Reset Defaults
          </button>
          <button
            type="submit"
            data-testid="save-compression-settings-btn"
            className="min-h-[42px] flex-[1.4] rounded-xl bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-700 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-blue-600"
          >
            Save Settings
          </button>
        </div>
      </form>
    </div>
  );
}

interface PersistentWebViewViewportProps {
  containerRef: (el: HTMLDivElement | null) => void;
  preset: AiPreset;
  tab: TabSession;
  profile: ScraperProfile;
  isVisible: boolean;
  canRemoveTab: boolean;
  jsEnabled: boolean;
  darkModeForWebsites: boolean;
  canPassOAuth: boolean;
  nowEpochMs: number;
  onRetryConnection: () => void;
  onUpdateDraft: (val: string) => void;
  onSendMessage: (text: string) => void;
  onTriggerFileChooser: () => void;
  onDetachFile: () => void;
  onTriggerOAuth: () => void;
  onToggleMicVoice: () => void;
  onDownloadArtifact: (fileName: string, content: string) => void;
  onCloseTab: () => void;
  onNavigateUrl: (url: string, title: string) => void;
  onUpdateScroll: (scrollY: number) => void;
  onQuotaDetected: (reason: string) => void;
  onLongChatThresholdExceeded: (charCount: number) => void;
  onLiveContextMeasured: (charCount: number) => void;
}

function PersistentWebViewViewport({
  containerRef,
  preset,
  tab,
  profile,
  isVisible,
  canRemoveTab,
  jsEnabled,
  darkModeForWebsites,
  canPassOAuth,
  nowEpochMs,
  onRetryConnection,
  onUpdateDraft,
  onSendMessage,
  onTriggerFileChooser,
  onDetachFile,
  onTriggerOAuth,
  onToggleMicVoice,
  onDownloadArtifact,
  onCloseTab,
  onNavigateUrl,
  onUpdateScroll,
  onQuotaDetected,
  onLongChatThresholdExceeded,
  onLiveContextMeasured,
}: PersistentWebViewViewportProps) {
  const localRootRef = useRef<HTMLDivElement | null>(null);
  const contentEditableRef = useRef<HTMLDivElement | null>(null);
  const lastTriggeredRef = useRef<number>(0);
  const lastLongChatTriggeredRef = useRef<number>(0);
  const lastAlertedCharCountRef = useRef<number>(0);
  const onQuotaDetectedRef = useRef(onQuotaDetected);
  const onLongChatThresholdRef = useRef(onLongChatThresholdExceeded);
  const onLiveContextMeasuredRef = useRef(onLiveContextMeasured);
  onQuotaDetectedRef.current = onQuotaDetected;
  onLongChatThresholdRef.current = onLongChatThresholdExceeded;
  onLiveContextMeasuredRef.current = onLiveContextMeasured;

  const usesContentEditable = preset.id === 'claude' || preset.id === 'gemini';

  useEffect(() => {
    if (tab.messages.length === 0) {
      lastAlertedCharCountRef.current = 0;
    }
  }, [tab.messages.length]);

  useEffect(() => {
    const el = contentEditableRef.current;
    if (!usesContentEditable || !el) return;
    if ((el.textContent ?? '') !== tab.draftPrompt) {
      el.textContent = tab.draftPrompt;
    }
  }, [usesContentEditable, tab.draftPrompt]);

  // Debounced MutationObserver mirroring WebViewPool's injected QuotaDetectorBridge observer
  useEffect(() => {
    const root = localRootRef.current;
    if (!root || !jsEnabled) return;

    let timerId: number | null = null;
    let charTimerId: number | null = null;

    const runScan = () => {
      const now = Date.now();
      const reason = detectQuotaTriggerInDom({
        container: root,
        profile,
        nowMs: now,
        lastTriggeredAtMs: lastTriggeredRef.current,
      });
      if (reason) {
        lastTriggeredRef.current = now;
        onQuotaDetectedRef.current(reason);
      }
    };

    const runCharThresholdScan = () => {
      const now = Date.now();
      const charCount = measureChatCharacterCountInDom(root, profile);
      onLiveContextMeasuredRef.current(charCount);
      const evalRes = evaluateLongChatThreshold({
        charCount,
        thresholdChars: profile.quotaTriggers.longChatThresholdChars,
        nowMs: now,
        lastTriggeredAtMs: lastLongChatTriggeredRef.current,
        cooldownMs: profile.quotaTriggers.cooldownMs,
        lastAlertedCharCount: lastAlertedCharCountRef.current,
      });
      if (evalRes.triggered) {
        lastLongChatTriggeredRef.current = now;
        lastAlertedCharCountRef.current = evalRes.nextLastAlertedCharCount;
        onLongChatThresholdRef.current(evalRes.charCount);
      }
    };

    const scheduleScan = () => {
      if (timerId !== null) window.clearTimeout(timerId);
      timerId = window.setTimeout(() => {
        timerId = null;
        runScan();
      }, profile.quotaTriggers.debounceMs);
    };

    const scheduleCharThresholdScan = () => {
      if (charTimerId !== null) window.clearTimeout(charTimerId);
      charTimerId = window.setTimeout(() => {
        charTimerId = null;
        runCharThresholdScan();
      }, Math.max(profile.quotaTriggers.debounceMs, 250));
    };

    const observer = new MutationObserver(() => {
      scheduleScan();
      scheduleCharThresholdScan();
    });

    observer.observe(root, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
    });

    if (tab.quotaBannerReason) {
      scheduleScan();
    }
    if (tab.messages.length > 0) {
      scheduleCharThresholdScan();
    }

    return () => {
      observer.disconnect();
      if (timerId !== null) window.clearTimeout(timerId);
      if (charTimerId !== null) window.clearTimeout(charTimerId);
    };
  }, [jsEnabled, profile, tab.quotaBannerReason, tab.messages.length]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!tab.draftPrompt.trim()) return;
    onSendMessage(tab.draftPrompt);
  };

  return (
    <div
      ref={(el) => {
        localRootRef.current = el;
        containerRef(el);
      }}
      data-testid={`webview-instance-${tab.tabId}`}
      data-mounted="true"
      data-visible={isVisible ? 'true' : 'false'}
      data-dark-mode={darkModeForWebsites ? 'true' : 'false'}
      style={{ display: isVisible ? 'flex' : 'none' }}
      className={`h-full w-full flex-col transition-colors ${
        darkModeForWebsites
          ? 'bg-[#121212] text-slate-100'
          : 'bg-white text-slate-900'
      }`}
    >
      {/* Web page header inside simulated WebView */}
      <div
        className={`flex items-center justify-between gap-2 border-b px-3 py-2 ${
          darkModeForWebsites ? 'border-neutral-800' : 'border-slate-100'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-white"
            style={{ backgroundColor: preset.accentHex }}
          >
            <PresetGlyph id={preset.id} className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <p
                className={`truncate text-xs font-semibold ${
                  darkModeForWebsites ? 'text-slate-100' : 'text-slate-900'
                }`}
              >
                {tab.customLabel}
              </p>
              {formatCooldownRemaining(tab.cooldownUntilEpochMs, nowEpochMs) && (
                <span className="shrink-0 rounded bg-amber-100 px-1 py-0.5 font-mono text-[9px] font-semibold tabular-nums text-amber-900">
                  {formatCooldownRemaining(tab.cooldownUntilEpochMs, nowEpochMs)}
                </span>
              )}
            </div>
            <p
              className={`truncate font-mono text-[10px] tabular-nums ${
                darkModeForWebsites ? 'text-slate-400' : 'text-slate-500'
              }`}
            >
              {tab.cookiePartitionKey} · mounts {tab.mountCount}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {tab.signedInAccount ? (
            <span
              data-testid={`signed-in-account-${tab.tabId}`}
              className={`inline-flex max-w-[120px] items-center gap-1 text-[10px] font-medium ${
                darkModeForWebsites ? 'text-emerald-400' : 'text-emerald-700'
              }`}
            >
              <UserCheck className="h-3 w-3 shrink-0" aria-hidden="true" />
              <span className="truncate">{tab.signedInAccount}</span>
            </span>
          ) : (
            <button
              type="button"
              data-testid={`oauth-signin-btn-${tab.tabId}`}
              onClick={onTriggerOAuth}
              className={`min-h-[32px] rounded-lg border px-2 py-1 text-[10px] font-semibold transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-blue-600 ${
                darkModeForWebsites
                  ? 'border-neutral-700 bg-neutral-900 text-slate-100 hover:bg-neutral-800'
                  : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50'
              }`}
            >
              Google Sign-In
            </button>
          )}

          <button
            type="button"
            data-testid={`mic-voice-btn-${tab.tabId}`}
            onClick={onToggleMicVoice}
            aria-pressed={tab.micVoiceModeActive}
            aria-label={
              tab.micVoiceModeActive
                ? `Disable microphone voice mode on ${tab.customLabel}`
                : `Enable microphone voice mode on ${tab.customLabel}`
            }
            title="WebChromeClient.onPermissionRequest (RESOURCE_AUDIO_CAPTURE)"
            className={`flex h-8 w-8 items-center justify-center rounded-lg border transition-colors focus-visible:outline-2 focus-visible:outline-blue-600 ${
              tab.micVoiceModeActive
                ? 'border-blue-400 bg-blue-950/60 text-blue-300'
                : darkModeForWebsites
                  ? 'border-neutral-700 bg-neutral-900 text-slate-300 hover:bg-neutral-800'
                  : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
            }`}
          >
            {tab.micVoiceModeActive ? (
              <Mic className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <MicOff className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>

          {canRemoveTab && !tab.tabId.endsWith('-1') && (
            <button
              type="button"
              data-testid={`close-slot-btn-${tab.tabId}`}
              onClick={onCloseTab}
              aria-label={`Close ${tab.customLabel}`}
              title={`Close ${tab.customLabel}`}
              className={`flex h-8 w-8 items-center justify-center rounded-lg border ${
                darkModeForWebsites
                  ? 'border-neutral-700 bg-neutral-900 text-slate-400 hover:bg-red-950 hover:text-red-300'
                  : 'border-slate-200 bg-white text-slate-500 hover:bg-red-50 hover:text-red-700'
              }`}
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* Simulated Rate-Limit Banner outside chat messages (watched by MutationObserver) */}
      {tab.quotaBannerReason && (
        <div
          role="alert"
          data-role="quota-banner"
          className="mx-4 mt-3 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-900"
        >
          {tab.quotaBannerReason}
        </div>
      )}

      {/* Scrollable WebView document area + Connection Error Recovery Overlay */}
      <div className="relative flex flex-1 flex-col overflow-hidden">
        {tab.connectionError && (
          <div
            role="status"
            data-role="connection-error-overlay"
            data-testid={`connection-error-overlay-${tab.tabId}`}
            className="absolute inset-0 z-15 flex items-center justify-center bg-white/95 p-5 backdrop-blur-[1px]"
          >
            <div className="w-full max-w-[300px] rounded-2xl border border-slate-200 bg-white p-5 text-center shadow-lg">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-red-50 text-red-600">
                <WifiOff className="h-5 w-5" aria-hidden="true" />
              </div>
              <h3 className="mt-3 font-display text-sm font-semibold text-slate-900">
                Connection Error — Tap to Retry
              </h3>
              <p className="mt-1 font-mono text-[10.5px] text-slate-600">
                {tab.connectionError.description} ({tab.connectionError.errorCode})
              </p>
              <p className="mt-0.5 truncate font-mono text-[10px] text-slate-500">
                {tab.connectionError.failingUrl}
              </p>
              <button
                type="button"
                data-testid={`retry-connection-btn-${tab.tabId}`}
                onClick={onRetryConnection}
                className="mt-4 inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-blue-600"
              >
                <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Tap to Retry</span>
              </button>
            </div>
          </div>
        )}

        <div
          className="flex-1 overflow-y-auto px-4 pt-4 pb-4"
          onScroll={(e) => onUpdateScroll(e.currentTarget.scrollTop)}
        >
          {!jsEnabled ? (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
            <p className="font-semibold">JavaScript Disabled</p>
            <p className="mt-1 leading-relaxed">
              {tab.customLabel} requires <code className="font-mono">javaScriptEnabled = true</code> in WebSettings to hydrate and accept input.
            </p>
          </div>
        ) : tab.oauthError ? (
          <div
            data-testid={`oauth-error-${tab.tabId}`}
            className="rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-900"
          >
            <div className="flex items-start gap-2">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-red-600" aria-hidden="true" />
              <div>
                <p className="font-semibold">Google OAuth Blocked (403)</p>
                <p className="mt-1 leading-relaxed">{tab.oauthError}</p>
                <p className="mt-2 text-red-700">
                  Enable &ldquo;Strip ; wv flag&rdquo; and Third-Party Cookies in WebView Config, then retry Google Sign-In.
                </p>
              </div>
            </div>
          </div>
        ) : tab.messages.length === 0 ? (
          <div className="flex h-full flex-col justify-between gap-4">
            <div className="pt-2">
              <h3
                className={`font-display text-lg font-semibold ${
                  darkModeForWebsites ? 'text-slate-100' : 'text-slate-900'
                }`}
              >
                {preset.welcomePrompt}
              </h3>
              <p
                className={`mt-1 text-xs leading-relaxed ${
                  darkModeForWebsites ? 'text-slate-400' : 'text-slate-500'
                }`}
              >
                Isolated jar{' '}
                <span
                  className={`font-mono ${
                    darkModeForWebsites ? 'text-slate-200' : 'text-slate-700'
                  }`}
                >
                  {tab.cookiePartitionKey}
                </span>{' '}
                on{' '}
                <span
                  className={`font-mono ${
                    darkModeForWebsites ? 'text-slate-200' : 'text-slate-700'
                  }`}
                >
                  {preset.homeUrl}
                </span>
                . Send a prompt or tap a sample below.
              </p>

              <div className="mt-4 flex flex-col gap-2">
                {preset.samplePrompts.map((sample) => (
                  <button
                    key={sample}
                    type="button"
                    onClick={() => onSendMessage(sample)}
                    className={`min-h-[44px] rounded-xl border px-3 py-2 text-left text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-blue-600 ${
                      darkModeForWebsites
                        ? 'border-neutral-800 bg-neutral-900 text-slate-200 hover:border-neutral-700 hover:bg-neutral-800'
                        : 'border-slate-200 bg-slate-50 text-slate-700 hover:border-slate-300 hover:bg-slate-100'
                    }`}
                  >
                    {sample}
                  </button>
                ))}
              </div>
            </div>

            {preset.id === 'gemini' && (
              <div
                className={`border-t pt-3 ${
                  darkModeForWebsites ? 'border-neutral-800' : 'border-slate-100'
                }`}
              >
                <button
                  type="button"
                  onClick={() =>
                    onNavigateUrl('https://gemini.google.com/app', 'Gemini Web App')
                  }
                  className={`text-xs font-medium hover:underline focus-visible:outline-2 focus-visible:outline-blue-600 ${
                    darkModeForWebsites ? 'text-blue-400' : 'text-blue-700'
                  }`}
                >
                  Open gemini.google.com/app inside this tab &rarr;
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {tab.messages.map((msg) => (
              <div
                key={msg.id}
                data-role="chat-message"
                data-author={msg.role}
                data-message-author-role={msg.role}
                className={`max-w-[92%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed ${
                  msg.role === 'user'
                    ? darkModeForWebsites
                      ? 'self-end bg-neutral-800 text-slate-100'
                      : 'self-end bg-slate-900 text-white'
                    : darkModeForWebsites
                      ? 'self-start border border-neutral-800 bg-neutral-900 text-slate-100'
                      : 'self-start border border-slate-200 bg-slate-50 text-slate-800'
                }`}
              >
                <p>{msg.text}</p>
                {msg.codeBlocks?.map((block, i) => (
                  <div key={i} className="mt-2 overflow-hidden rounded-lg bg-slate-950">
                    <div className="flex items-center justify-between border-b border-slate-800 px-2.5 py-1 text-[10px] text-slate-400">
                      <span className="font-mono">{block.language || 'code'}</span>
                      <button
                        type="button"
                        data-testid={`download-artifact-btn-${tab.tabId}`}
                        onClick={() =>
                          onDownloadArtifact(
                            `${tab.presetId}_artifact_${i + 1}.kt`,
                            block.code
                          )
                        }
                        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-medium text-slate-200 hover:bg-slate-800"
                      >
                        <Download className="h-3 w-3" aria-hidden="true" />
                        <span>Download</span>
                      </button>
                    </div>
                    <pre className="overflow-x-auto p-2.5 font-mono text-[11px] leading-relaxed text-slate-100">
                      <code className={`language-${block.language}`}>{block.code}</code>
                    </pre>
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}
        </div>
      </div>

      {/* Composer form inside simulated WebView */}
      <form
        onSubmit={handleSubmit}
        className={`border-t p-3 ${
          darkModeForWebsites
            ? 'border-neutral-800 bg-[#181818]'
            : 'border-slate-200 bg-white'
        }`}
      >
        {tab.attachedFileName && (
          <div
            data-testid={`attached-file-${tab.tabId}`}
            className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-[11px] text-blue-900"
          >
            <span className="flex min-w-0 items-center gap-1.5 font-mono">
              <FileText className="h-3.5 w-3.5 shrink-0 text-blue-700" aria-hidden="true" />
              <span className="truncate">{tab.attachedFileName}</span>
            </span>
            <button
              type="button"
              onClick={onDetachFile}
              aria-label={`Remove ${tab.attachedFileName}`}
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-blue-700 hover:bg-blue-100"
            >
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          </div>
        )}

        <div className="flex items-end gap-1.5">
          <button
            type="button"
            data-testid={`attach-file-btn-${tab.tabId}`}
            disabled={!jsEnabled}
            onClick={onTriggerFileChooser}
            aria-label={`Attach file to ${tab.customLabel}`}
            title="Trigger WebChromeClient.onShowFileChooser"
            className={`flex h-11 w-10 shrink-0 items-center justify-center rounded-xl border disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-blue-600 ${
              darkModeForWebsites
                ? 'border-neutral-700 bg-neutral-900 text-slate-300 hover:bg-neutral-800'
                : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
            }`}
          >
            <Paperclip className="h-4 w-4" aria-hidden="true" />
          </button>

          <label htmlFor={`prompt-${tab.tabId}`} className="sr-only">
            Message {tab.customLabel}
          </label>

          {usesContentEditable ? (
            <div
              ref={contentEditableRef}
              id={`prompt-${tab.tabId}`}
              role="textbox"
              aria-label={`Message ${tab.customLabel}`}
              contentEditable={jsEnabled}
              suppressContentEditableWarning
              onInput={(e) => onUpdateDraft(e.currentTarget.textContent ?? '')}
              data-placeholder={
                canPassOAuth
                  ? `Message ${tab.customLabel}...`
                  : `Message ${tab.customLabel} (OAuth blocked)...`
              }
              className={`ProseMirror max-h-24 min-h-[44px] flex-1 overflow-y-auto rounded-xl border px-3 py-2.5 text-xs empty:before:content-[attr(data-placeholder)] focus:border-blue-500 focus:outline-none ${
                darkModeForWebsites
                  ? 'border-neutral-700 bg-neutral-900 text-slate-100 empty:before:text-slate-500 focus:bg-neutral-900'
                  : 'border-slate-200 bg-slate-50 text-slate-900 empty:before:text-slate-400 focus:bg-white'
              }`}
            />
          ) : (
            <textarea
              id={preset.id === 'chatgpt' ? 'prompt-textarea' : 'chat-input'}
              rows={1}
              value={tab.draftPrompt}
              disabled={!jsEnabled}
              onChange={(e) => onUpdateDraft(e.target.value)}
              onInput={(e) => onUpdateDraft((e.target as HTMLTextAreaElement).value)}
              placeholder={
                canPassOAuth
                  ? `Message ${tab.customLabel}...`
                  : `Message ${tab.customLabel} (OAuth blocked)...`
              }
              className={`max-h-24 min-h-[44px] flex-1 resize-none rounded-xl border px-3 py-2.5 text-xs focus:border-blue-500 focus:outline-none disabled:opacity-60 ${
                darkModeForWebsites
                  ? 'border-neutral-700 bg-neutral-900 text-slate-100 placeholder:text-slate-500 focus:bg-neutral-900'
                  : 'border-slate-200 bg-slate-50 text-slate-900 placeholder:text-slate-400 focus:bg-white'
              }`}
            />
          )}

          <button
            type="submit"
            disabled={!jsEnabled || !tab.draftPrompt.trim()}
            aria-label={`Send prompt to ${tab.customLabel}`}
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl transition-colors focus-visible:outline-2 focus-visible:outline-blue-600 ${
              darkModeForWebsites
                ? 'bg-blue-600 text-white hover:bg-blue-500 disabled:bg-neutral-800 disabled:text-neutral-500'
                : 'bg-slate-900 text-white hover:bg-slate-800 disabled:bg-slate-200 disabled:text-slate-400'
            }`}
          >
            <Send className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </form>
    </div>
  );
}

function SavedBriefsArchiveDialogMirror({
  transcripts,
  topics,
  onReinject,
  onCopyBrief,
  onExportMd,
  onDismiss,
}: {
  transcripts: SavedTranscriptRecord[];
  topics: TopicWorkspace[];
  onReinject: (record: SavedTranscriptRecord) => void;
  onCopyBrief: (record: SavedTranscriptRecord) => void;
  onExportMd: (record: SavedTranscriptRecord) => void;
  onDismiss: () => void;
}) {
  const [selectedTopicFilter, setSelectedTopicFilter] = useState<string>('ALL');

  const filtered =
    selectedTopicFilter === 'ALL'
      ? transcripts
      : (() => {
          const topic = topics.find((t) => t.topicId === selectedTopicFilter);
          const chainId = topic?.activeChainId;
          return chainId ? transcripts.filter((item) => item.chainId === chainId) : [];
        })();

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="saved-briefs-archive-title"
      data-testid="saved-briefs-archive-dialog"
      className="absolute inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-3.5 backdrop-blur-[1px]"
    >
      <div className="flex max-h-[88%] w-full flex-col rounded-2xl bg-white p-4 shadow-2xl">
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <History className="h-5 w-5 shrink-0 text-indigo-600" aria-hidden="true" />
            <h3
              id="saved-briefs-archive-title"
              className="truncate font-display text-sm font-semibold text-slate-900"
            >
              Saved Briefs &amp; History ({filtered.length})
            </h3>
          </div>
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Close saved briefs archive"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-2.5 flex items-center gap-1.5 overflow-x-auto pb-1">
          <button
            type="button"
            data-testid="archive-filter-ALL"
            onClick={() => setSelectedTopicFilter('ALL')}
            className={`min-h-[30px] shrink-0 rounded-lg border px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap ${
              selectedTopicFilter === 'ALL'
                ? 'border-blue-600 bg-blue-600 text-white'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            All Topics
          </button>
          {topics.slice(0, 3).map((topic) => (
            <button
              key={topic.topicId}
              type="button"
              data-testid={`archive-filter-${topic.topicId}`}
              onClick={() => setSelectedTopicFilter(topic.topicId)}
              className={`min-h-[30px] shrink-0 rounded-lg border px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap ${
                selectedTopicFilter === topic.topicId
                  ? 'border-blue-600 bg-blue-600 text-white'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              {topic.title}
            </button>
          ))}
        </div>

        <div className="mt-2.5 flex-1 space-y-2.5 overflow-y-auto pr-0.5">
          {filtered.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50 p-4 text-center text-xs text-slate-500">
              No saved briefs match this topic yet. Extract or summarize any chat to store it here.
            </div>
          ) : (
            filtered.map((entry) => {
              const dt = new Date(entry.createdAtEpochMs);
              const tsLabel = `${dt.toLocaleDateString()} · ${dt.toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
              })}`;
              return (
                <div
                  key={entry.id}
                  data-testid={`archive-entry-${entry.id}`}
                  className="rounded-xl border border-slate-200 bg-slate-50 p-2.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-xs font-semibold text-slate-900">
                      {entry.providerLabel} · Hop #{entry.hopNumber}
                    </span>
                    <span className="shrink-0 font-mono text-[10px] text-slate-500 tabular-nums">
                      {entry.markdownContent.length.toLocaleString()} chars
                    </span>
                  </div>
                  <p className="mt-0.5 text-[10.5px] text-slate-500">
                    {tsLabel} · {entry.messageCount} msgs
                  </p>
                  <div className="mt-2 grid grid-cols-3 gap-1.5">
                    <button
                      type="button"
                      data-testid={`archive-reinject-${entry.id}`}
                      onClick={() => onReinject(entry)}
                      className="min-h-[32px] rounded-lg bg-slate-900 px-2 py-1 text-[10.5px] font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
                    >
                      Re-inject
                    </button>
                    <button
                      type="button"
                      data-testid={`archive-copy-${entry.id}`}
                      onClick={() => onCopyBrief(entry)}
                      className="min-h-[32px] rounded-lg border border-slate-300 bg-white px-2 py-1 text-[10.5px] font-semibold text-slate-800 hover:bg-slate-100 whitespace-nowrap"
                    >
                      Copy Brief
                    </button>
                    <button
                      type="button"
                      data-testid={`archive-export-${entry.id}`}
                      onClick={() => onExportMd(entry)}
                      className="min-h-[32px] rounded-lg border border-slate-300 bg-white px-2 py-1 text-[10.5px] font-semibold text-slate-800 hover:bg-slate-100 whitespace-nowrap"
                    >
                      Export .md
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        <button
          type="button"
          onClick={onDismiss}
          className="mt-3 min-h-[38px] w-full rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          Close
        </button>
      </div>
    </div>
  );
}
