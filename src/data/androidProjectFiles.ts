import settingsGradle from '../../settings.gradle.kts?raw';
import rootBuildGradle from '../../build.gradle.kts?raw';
import gradleProperties from '../../gradle.properties?raw';
import gradleWrapperProperties from '../../gradle/wrapper/gradle-wrapper.properties?raw';
import libsVersionsToml from '../../gradle/libs.versions.toml?raw';
import appBuildGradle from '../../app/build.gradle.kts?raw';
import proguardRules from '../../app/proguard-rules.pro?raw';
import androidManifest from '../../app/src/main/AndroidManifest.xml?raw';
import scraperProfilesJson from '../../app/src/main/assets/scraper_profiles.json?raw';
import stringsXml from '../../app/src/main/res/values/strings.xml?raw';
import themesXml from '../../app/src/main/res/values/themes.xml?raw';
import aiTabKt from '../../app/src/main/java/com/multiai/browser/model/AiTab.kt?raw';
import quotaDetectorBridgeKt from '../../app/src/main/java/com/multiai/browser/webview/QuotaDetectorBridge.kt?raw';
import sessionIsolationManagerKt from '../../app/src/main/java/com/multiai/browser/webview/SessionIsolationManager.kt?raw';
import userAgentSanitizerKt from '../../app/src/main/java/com/multiai/browser/webview/UserAgentSanitizer.kt?raw';
import webViewPoolKt from '../../app/src/main/java/com/multiai/browser/webview/WebViewPool.kt?raw';
import scraperConfigRepositoryKt from '../../app/src/main/java/com/multiai/browser/scraper/ScraperConfigRepository.kt?raw';
import transcriptExtractorKt from '../../app/src/main/java/com/multiai/browser/scraper/TranscriptExtractor.kt?raw';
import compressionServiceKt from '../../app/src/main/java/com/multiai/browser/scraper/CompressionService.kt?raw';
import handoffInjectorKt from '../../app/src/main/java/com/multiai/browser/scraper/HandoffInjector.kt?raw';
import compressionSettingsRepositoryKt from '../../app/src/main/java/com/multiai/browser/data/settings/CompressionSettingsRepository.kt?raw';
import sessionStateRepositoryKt from '../../app/src/main/java/com/multiai/browser/data/settings/SessionStateRepository.kt?raw';
import chatTranscriptEntityKt from '../../app/src/main/java/com/multiai/browser/data/local/ChatTranscriptEntity.kt?raw';
import chatTranscriptDaoKt from '../../app/src/main/java/com/multiai/browser/data/local/ChatTranscriptDao.kt?raw';
import topicEntityKt from '../../app/src/main/java/com/multiai/browser/data/local/TopicEntity.kt?raw';
import topicDaoKt from '../../app/src/main/java/com/multiai/browser/data/local/TopicDao.kt?raw';
import browserDatabaseKt from '../../app/src/main/java/com/multiai/browser/data/local/BrowserDatabase.kt?raw';
import transcriptExporterKt from '../../app/src/main/java/com/multiai/browser/data/export/TranscriptExporter.kt?raw';
import browserViewModelKt from '../../app/src/main/java/com/multiai/browser/ui/BrowserViewModel.kt?raw';
import persistentWebViewHostKt from '../../app/src/main/java/com/multiai/browser/ui/components/PersistentWebViewHost.kt?raw';
import browserBarsKt from '../../app/src/main/java/com/multiai/browser/ui/components/BrowserBars.kt?raw';
import browserScreenKt from '../../app/src/main/java/com/multiai/browser/ui/BrowserScreen.kt?raw';
import settingsScreenKt from '../../app/src/main/java/com/multiai/browser/ui/SettingsScreen.kt?raw';
import themeKt from '../../app/src/main/java/com/multiai/browser/ui/theme/Theme.kt?raw';
import mainActivityKt from '../../app/src/main/java/com/multiai/browser/MainActivity.kt?raw';
import filePathsXml from '../../app/src/main/res/xml/file_paths.xml?raw';
import userAgentSanitizerTestKt from '../../app/src/test/java/com/multiai/browser/UserAgentSanitizerTest.kt?raw';
import sessionIsolationManagerTestKt from '../../app/src/test/java/com/multiai/browser/SessionIsolationManagerTest.kt?raw';
import transcriptExtractorTestKt from '../../app/src/test/java/com/multiai/browser/TranscriptExtractorTest.kt?raw';
import quotaDetectorTestKt from '../../app/src/test/java/com/multiai/browser/QuotaDetectorTest.kt?raw';
import compressionServiceTestKt from '../../app/src/test/java/com/multiai/browser/CompressionServiceTest.kt?raw';
import handoffInjectorTestKt from '../../app/src/test/java/com/multiai/browser/HandoffInjectorTest.kt?raw';

export interface AndroidProjectFile {
  path: string;
  name: string;
  group: 'Kotlin UI' | 'WebView & Scraper' | 'Room & Export' | 'Gradle & Assets' | 'Tests';
  language: 'kotlin' | 'xml' | 'toml' | 'gradle' | 'json' | 'properties';
  summary: string;
  content: string;
}

export const BUNDLED_SCRAPER_PROFILES_JSON = scraperProfilesJson;

export const ANDROID_PROJECT_FILES: AndroidProjectFile[] = [
  {
    path: 'app/src/main/java/com/multiai/browser/MainActivity.kt',
    name: 'MainActivity.kt',
    group: 'Kotlin UI',
    language: 'kotlin',
    summary: 'ComponentActivity with edge-to-edge insets, deduplicated dark mode sync, onConfigurationChanged WebView theme refresh, SAF CreateDocument("text/markdown"), expanded image/code MIME file chooser, and clean teardown onDestroy.',
    content: mainActivityKt,
  },
  {
    path: 'app/src/main/java/com/multiai/browser/ui/BrowserScreen.kt',
    name: 'BrowserScreen.kt',
    group: 'Kotlin UI',
    language: 'kotlin',
    summary: 'Unobstructed WebView Scaffold with WindowInsets/imePadding keyboard handling, floating Restore Unsent Draft pill, SummarizationErrorState AlertDialog, Saved Briefs & History dialog, Continue in Next Account sheets, and Target AI Picker.',
    content: browserScreenKt,
  },
  {
    path: 'app/src/main/java/com/multiai/browser/ui/SettingsScreen.kt',
    name: 'SettingsScreen.kt',
    group: 'Kotlin UI',
    language: 'kotlin',
    summary: 'Material 3 settings with 6 Quick Provider Presets (Kilo AI, Gemini Free, Groq, OpenRouter, NVIDIA NIM, Cookie-Safe Web-Tab), Web-Tab AI slot selector, Test Connection probe, Dark Mode for Websites, Auto-Continue (#1 -> #2), Budget (4k-60k), and live scraper_profiles.json editor.',
    content: settingsScreenKt,
  },
  {
    path: 'app/src/main/java/com/multiai/browser/ui/components/PersistentWebViewHost.kt',
    name: 'PersistentWebViewHost.kt',
    group: 'Kotlin UI',
    language: 'kotlin',
    summary: 'Persistent FrameLayout host keeping active LRU WebViews attached without bringToFront IME thrashing, disabling focusability on hidden tabs or Connection Error overlays, calling syncTabVisibilityAndLifecycle, and rendering recovery UI.',
    content: persistentWebViewHostKt,
  },
  {
    path: 'app/src/main/java/com/multiai/browser/ui/components/BrowserBars.kt',
    name: 'BrowserBars.kt',
    group: 'Kotlin UI',
    language: 'kotlin',
    summary: 'Status-bar-padded Top Address Bar with 3-dot MoreVert menu (Saved Briefs & History, Copy Chat URL, Open in External Browser, Extract & Transfer, Quick Summary, Download .md, Cooldown), live context badge (0k/25k), and TopicSwitcherBar.',
    content: browserBarsKt,
  },
  {
    path: 'app/src/main/java/com/multiai/browser/ui/theme/Theme.kt',
    name: 'Theme.kt',
    group: 'Kotlin UI',
    language: 'kotlin',
    summary: 'Material 3 theme defaulting to darkTheme = true across Android versions with dark status/navigation bars.',
    content: themeKt,
  },
  {
    path: 'app/src/main/java/com/multiai/browser/webview/WebViewPool.kt',
    name: 'WebViewPool.kt',
    group: 'WebView & Scraper',
    language: 'kotlin',
    summary: '2-slot LRU WebView pool keeping busy summarizer WebViews resumed (isBusySummarizing / shouldKeepWebViewActive), plus IntersectionObserver hooks, X-Requested-With suppression, HTTPS upgrade, tracker blocking, fail-closed SSL, Draft Guardian, and RFC 5987 downloads.',
    content: webViewPoolKt,
  },
  {
    path: 'app/src/main/java/com/multiai/browser/webview/SessionIsolationManager.kt',
    name: 'SessionIsolationManager.kt',
    group: 'WebView & Scraper',
    language: 'kotlin',
    summary: 'Domain-partitioned isolation with dirty-checked cookie/storage writes, CookieManager runCatching guards, deleted-slot live cookie scrub, dual localStorage/sessionStorage v2 isolation, and shared OAuth protection.',
    content: sessionIsolationManagerKt,
  },
  {
    path: 'app/src/main/java/com/multiai/browser/webview/QuotaDetectorBridge.kt',
    name: 'QuotaDetectorBridge.kt',
    group: 'WebView & Scraper',
    language: 'kotlin',
    summary: '@JavascriptInterface bridge & debounced MutationObserver with passive onChatLengthUpdated telemetry, +25,000 char increment gating, and __multiAiThresholdSuppressed suppression.',
    content: quotaDetectorBridgeKt,
  },
  {
    path: 'app/src/main/java/com/multiai/browser/webview/UserAgentSanitizer.kt',
    name: 'UserAgentSanitizer.kt',
    group: 'WebView & Scraper',
    language: 'kotlin',
    summary: 'Strips control chars (\\u0000/\\r/\\n), "; wv", and Version/x.y tokens for Google OAuth while switching cleanly between Mobile Chrome and Desktop Chrome User-Agents.',
    content: userAgentSanitizerKt,
  },
  {
    path: 'app/src/main/java/com/multiai/browser/scraper/ScraperConfigRepository.kt',
    name: 'ScraperConfigRepository.kt',
    group: 'WebView & Scraper',
    language: 'kotlin',
    summary: 'Seeds filesDir/scraper_profiles.json from bundled assets and supports live Save & Reset to Defaults without rebuilding the APK.',
    content: scraperConfigRepositoryKt,
  },
  {
    path: 'app/src/main/java/com/multiai/browser/scraper/TranscriptExtractor.kt',
    name: 'TranscriptExtractor.kt',
    group: 'WebView & Scraper',
    language: 'kotlin',
    summary: 'Two-tier extractor (chatgpt-exporter + deepseek-exporter + SingleFile IntersectionObserver/lazy-resource hook + Turndown v7.2.5): Tier 1 session-API fetch + Tier 2 full-history hydration, Gemini English/Arabic visually-hidden heading stripping, KaTeX, GFM tables, and dynamic fences.',
    content: transcriptExtractorKt,
  },
  {
    path: 'app/src/main/java/com/multiai/browser/scraper/CompressionService.kt',
    name: 'CompressionService.kt',
    group: 'WebView & Scraper',
    language: 'kotlin',
    summary: 'Strict real-AI summarization compiler (Cookie-Safe Web-Tab AI delegate & External API via CookieJar.NO_COOKIES) with zero local/regex fallback, evaluateWebTabResponseCompletion (stop-button + 2.5s stability), Test Connection probe, split-only 413 retry, and normalizeConversationChainKey.',
    content: compressionServiceKt,
  },
  {
    path: 'app/src/main/java/com/multiai/browser/scraper/HandoffInjector.kt',
    name: 'HandoffInjector.kt',
    group: 'WebView & Scraper',
    language: 'kotlin',
    summary: 'ChatHub + ChatGPTBox injector: Shadow-DOM & iframe traversal, computed visibility/inert guards, IME compositionend, delta _valueTracker, didApplyPrompt verification, Trusted-Types <p> fallback, composed events, accept-type filter, and pasteHandled drag-drop.',
    content: handoffInjectorKt,
  },
  {
    path: 'app/src/main/java/com/multiai/browser/ui/BrowserViewModel.kt',
    name: 'BrowserViewModel.kt',
    group: 'WebView & Scraper',
    language: 'kotlin',
    summary: 'Orchestrates Tier 1/2 extraction, strict real-AI summarization, active Web-Tab AI polling (isBusySummarizing + initialTurnCount + 1000ms TranscriptExtractor reader), cross-chat chain isolation, same-provider rotation, Saved Briefs archive, and SAF exports.',
    content: browserViewModelKt,
  },
  {
    path: 'app/src/main/java/com/multiai/browser/model/AiTab.kt',
    name: 'AiTab.kt',
    group: 'WebView & Scraper',
    language: 'kotlin',
    summary: 'AiPreset, TopicWorkspaceUiState, TabUiState (isBusySummarizing, activeChainSourceKey, pendingChainContinuation, liveContextCharCount, cooldownUntilEpochMs), SummarizationErrorState, Saved Briefs archive UI state, and HandoffReadyEvent.',
    content: aiTabKt,
  },
  {
    path: 'app/src/main/java/com/multiai/browser/data/settings/SessionStateRepository.kt',
    name: 'SessionStateRepository.kt',
    group: 'Room & Export',
    language: 'kotlin',
    summary: 'Jetpack DataStore Preferences repository persisting activeTopicId, darkModeForWebsites, multi-account tabs, URLs, Desktop UA flags, cooldown timers, and relay chain state.',
    content: sessionStateRepositoryKt,
  },
  {
    path: 'app/src/main/java/com/multiai/browser/data/settings/CompressionSettingsRepository.kt',
    name: 'CompressionSettingsRepository.kt',
    group: 'Room & Export',
    language: 'kotlin',
    summary: 'EncryptedSharedPreferences persisting SummarizationMode (WEB_TAB_SUMMARIZER default / EXTERNAL_API), 6 provider presets, summarizerTabId, autoContinueSameProvider, targetBudgetChars (default 18k), and verbatimTailTurns (2-12).',
    content: compressionSettingsRepositoryKt,
  },
  {
    path: 'app/src/main/java/com/multiai/browser/data/local/TopicEntity.kt',
    name: 'TopicEntity.kt',
    group: 'Room & Export',
    language: 'kotlin',
    summary: 'Room database entity storing topicId, title, activeAccountSlotId, lastChatUrl, hopCount, activeChainId, latestHandoffBrief, and rawTranscriptPath.',
    content: topicEntityKt,
  },
  {
    path: 'app/src/main/java/com/multiai/browser/data/local/TopicDao.kt',
    name: 'TopicDao.kt',
    group: 'Room & Export',
    language: 'kotlin',
    summary: 'Room DAO for upserting, observing, counting, and deleting decoupled Topic Workspaces.',
    content: topicDaoKt,
  },
  {
    path: 'app/src/main/java/com/multiai/browser/data/local/ChatTranscriptEntity.kt',
    name: 'ChatTranscriptEntity.kt',
    group: 'Room & Export',
    language: 'kotlin',
    summary: 'Room database entity storing rawTranscriptPath (.md), handoffBriefPath (.txt), chainId, and hopNumber for multi-hop relay tracking.',
    content: chatTranscriptEntityKt,
  },
  {
    path: 'app/src/main/java/com/multiai/browser/data/local/ChatTranscriptDao.kt',
    name: 'ChatTranscriptDao.kt',
    group: 'Room & Export',
    language: 'kotlin',
    summary: 'Room DAO for inserting, observing all/by chainId, and deleting extracted transcripts.',
    content: chatTranscriptDaoKt,
  },
  {
    path: 'app/src/main/java/com/multiai/browser/data/local/BrowserDatabase.kt',
    name: 'BrowserDatabase.kt',
    group: 'Room & Export',
    language: 'kotlin',
    summary: 'Room database (v4) providing ChatTranscriptDao and TopicDao.',
    content: browserDatabaseKt,
  },
  {
    path: 'app/src/main/java/com/multiai/browser/data/export/TranscriptExporter.kt',
    name: 'TranscriptExporter.kt',
    group: 'Room & Export',
    language: 'kotlin',
    summary: 'Exports transcripts (.md), handoff briefs (.txt), and WebView binary/blob downloads to internal storage and MediaStore Downloads.',
    content: transcriptExporterKt,
  },
  {
    path: 'app/src/main/assets/scraper_profiles.json',
    name: 'scraper_profiles.json',
    group: 'Gradle & Assets',
    language: 'json',
    summary: 'Hardened DOM selectors ([data-turn-key], .bg-user-message), DeepSeek DeepThink/search/citation stripSelectors (.ds-think-content, .ds-thinking, .ds-markdown-cite), ChatGPT/Claude/Gemini/DeepSeek inputSelectors, fileInputSelector, and quotaTriggers.',
    content: scraperProfilesJson,
  },
  {
    path: 'app/src/main/AndroidManifest.xml',
    name: 'AndroidManifest.xml',
    group: 'Gradle & Assets',
    language: 'xml',
    summary: 'Declares INTERNET, RECORD_AUDIO, allowBackup=false, WebView.MetricsOptOut=true, FileProvider authority, and MainActivity configChanges (including smallestScreenSize and uiMode).',
    content: androidManifest,
  },
  {
    path: 'app/src/main/res/xml/file_paths.xml',
    name: 'file_paths.xml',
    group: 'Gradle & Assets',
    language: 'xml',
    summary: 'FileProvider XML paths exposing internal transcripts/ and handoffs/ folders safely via content:// URIs.',
    content: filePathsXml,
  },
  {
    path: 'app/build.gradle.kts',
    name: 'app/build.gradle.kts',
    group: 'Gradle & Assets',
    language: 'gradle',
    summary: 'Module Gradle build script with Compose BOM, androidx.webkit, Room, KSP, DataStore, OkHttp, unitTests.isReturnDefaultValues, and org.json test dependency.',
    content: appBuildGradle,
  },
  {
    path: 'gradle/wrapper/gradle-wrapper.properties',
    name: 'gradle-wrapper.properties',
    group: 'Gradle & Assets',
    language: 'properties',
    summary: 'Gradle 8.9 wrapper distribution configuration for GitHub Actions CI builds.',
    content: gradleWrapperProperties,
  },
  {
    path: 'gradle/libs.versions.toml',
    name: 'libs.versions.toml',
    group: 'Gradle & Assets',
    language: 'toml',
    summary: 'Version catalog for AGP 8.7.2, Kotlin 2.0.21, org.jetbrains.kotlin.plugin.compose, androidx.webkit 1.12.1, KSP, Compose BOM, Room, DataStore, OkHttp, and Security Crypto.',
    content: libsVersionsToml,
  },
  {
    path: 'build.gradle.kts',
    name: 'build.gradle.kts',
    group: 'Gradle & Assets',
    language: 'gradle',
    summary: 'Top-level Gradle plugins declaration including KSP.',
    content: rootBuildGradle,
  },
  {
    path: 'settings.gradle.kts',
    name: 'settings.gradle.kts',
    group: 'Gradle & Assets',
    language: 'gradle',
    summary: 'Project repositories and :app module registration.',
    content: settingsGradle,
  },
  {
    path: 'gradle.properties',
    name: 'gradle.properties',
    group: 'Gradle & Assets',
    language: 'gradle',
    summary: 'JVM memory and AndroidX configuration.',
    content: gradleProperties,
  },
  {
    path: 'app/proguard-rules.pro',
    name: 'proguard-rules.pro',
    group: 'Gradle & Assets',
    language: 'gradle',
    summary: 'ProGuard keep rules for release builds.',
    content: proguardRules,
  },
  {
    path: 'app/src/main/res/values/strings.xml',
    name: 'strings.xml',
    group: 'Gradle & Assets',
    language: 'xml',
    summary: 'Application string resources.',
    content: stringsXml,
  },
  {
    path: 'app/src/main/res/values/themes.xml',
    name: 'themes.xml',
    group: 'Gradle & Assets',
    language: 'xml',
    summary: 'Base Android window theme for Edge-to-Edge Compose hosting.',
    content: themesXml,
  },
  {
    path: 'app/src/test/java/com/multiai/browser/UserAgentSanitizerTest.kt',
    name: 'UserAgentSanitizerTest.kt',
    group: 'Tests',
    language: 'kotlin',
    summary: 'JUnit 4 unit tests verifying "; wv" removal, Chrome Mobile UA, and Desktop Chrome UA switching.',
    content: userAgentSanitizerTestKt,
  },
  {
    path: 'app/src/test/java/com/multiai/browser/SessionIsolationManagerTest.kt',
    name: 'SessionIsolationManagerTest.kt',
    group: 'Tests',
    language: 'kotlin',
    summary: 'JUnit 4 tests verifying Google/Apple/Auth0/Microsoft OAuth preservation, same-provider CookieSwapPlan, OAuth popup return, X-Requested-With suppression, RFC 5987 filenames, v2 sessionStorage, HTTPS upgrade, and tracker filtering.',
    content: sessionIsolationManagerTestKt,
  },
  {
    path: 'app/src/test/java/com/multiai/browser/TranscriptExtractorTest.kt',
    name: 'TranscriptExtractorTest.kt',
    group: 'Tests',
    language: 'kotlin',
    summary: 'JUnit 4 tests verifying SingleFile IntersectionObserver hydration hook, Gemini English/Arabic heading stripping, Tier 1 ChatGPT/Claude/DeepSeek parsers, and Tier 2 Turndown rules.',
    content: transcriptExtractorTestKt,
  },
  {
    path: 'app/src/test/java/com/multiai/browser/QuotaDetectorTest.kt',
    name: 'QuotaDetectorTest.kt',
    group: 'Tests',
    language: 'kotlin',
    summary: 'JUnit 4 unit tests verifying QuotaDetectorBridge observer script generation and chat-message exclusion.',
    content: quotaDetectorTestKt,
  },
  {
    path: 'app/src/test/java/com/multiai/browser/CompressionServiceTest.kt',
    name: 'CompressionServiceTest.kt',
    group: 'Tests',
    language: 'kotlin',
    summary: 'JUnit 4 tests verifying 6 provider presets, strict Web-Tab AI & External API validation, explicit errors on missing API keys, Test Connection probe, CookieJar.NO_COOKIES, and normalizeConversationChainKey.',
    content: compressionServiceTestKt,
  },
  {
    path: 'app/src/test/java/com/multiai/browser/HandoffInjectorTest.kt',
    name: 'HandoffInjectorTest.kt',
    group: 'Tests',
    language: 'kotlin',
    summary: 'JUnit 4 tests verifying quota-aware raw .md auto-suggest policy, Brief-Only vs Raw .md prompts, iframe/inert/visibility guards, IME compositionend, Trusted-Types <p> fallback, pasteHandled drag-drop, markdown file filter, and zero auto-submit.',
    content: handoffInjectorTestKt,
  },
];
