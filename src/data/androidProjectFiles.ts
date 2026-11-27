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
    summary: 'ComponentActivity with edge-to-edge insets, AppCompatDelegate/UiModeManager dark mode sync, SAF CreateDocument("text/markdown"), RECORD_AUDIO, and file chooser.',
    content: mainActivityKt,
  },
  {
    path: 'app/src/main/java/com/multiai/browser/ui/BrowserScreen.kt',
    name: 'BrowserScreen.kt',
    group: 'Kotlin UI',
    language: 'kotlin',
    summary: 'Unobstructed WebView Scaffold with WindowInsets/imePadding keyboard handling, floating Restore Unsent Draft pill, Saved Briefs & History dialog, Continue in Next Account sheets, and Target AI Picker.',
    content: browserScreenKt,
  },
  {
    path: 'app/src/main/java/com/multiai/browser/ui/SettingsScreen.kt',
    name: 'SettingsScreen.kt',
    group: 'Kotlin UI',
    language: 'kotlin',
    summary: 'Material 3 settings with Dark Mode for Websites, Auto-Continue Same-Provider Account (#1 -> #2) toggle, Operit Smart Local default, Quick Provider Presets, and live scraper_profiles.json editor.',
    content: settingsScreenKt,
  },
  {
    path: 'app/src/main/java/com/multiai/browser/ui/components/PersistentWebViewHost.kt',
    name: 'PersistentWebViewHost.kt',
    group: 'Kotlin UI',
    language: 'kotlin',
    summary: 'Persistent FrameLayout host keeping active LRU WebViews attached, detaching evicted Views, and rendering a Material 3 Connection Error — Tap to Retry overlay.',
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
    summary: '2-slot LRU WebView pool with DraftBackupBridge crash/reload protection, hardware layer acceleration, FORCE_DARK + ALGORITHMIC_DARKENING, CookieManager flush, async cookie swaps, and Downloads.',
    content: webViewPoolKt,
  },
  {
    path: 'app/src/main/java/com/multiai/browser/webview/SessionIsolationManager.kt',
    name: 'SessionIsolationManager.kt',
    group: 'WebView & Scraper',
    language: 'kotlin',
    summary: 'Preserves Google Sign-In & accounts.google.com cookies across non-Google switches and swaps domain cookies selectively via suspendCancellableCoroutine on same-provider slot changes.',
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
    summary: 'Strips "; wv" and Version/x.y tokens for Google OAuth and switches cleanly between Mobile Chrome and Desktop Chrome User-Agents.',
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
    summary: 'DOM scraper with <500ms short-chat fast-exit + 18s MutationObserver deep-scroll hydration, individual turn bubble extraction, and chronological ### Turn 1..N Markdown.',
    content: transcriptExtractorKt,
  },
  {
    path: 'app/src/main/java/com/multiai/browser/scraper/CompressionService.kt',
    name: 'CompressionService.kt',
    group: 'WebView & Scraper',
    language: 'kotlin',
    summary: 'Operit-Style Two-Tier Context Compactor (rolling verified state + verbatim last-6-turns tail) with auto-Send DOM trigger and CookieJar.NO_COOKIES.',
    content: compressionServiceKt,
  },
  {
    path: 'app/src/main/java/com/multiai/browser/scraper/HandoffInjector.kt',
    name: 'HandoffInjector.kt',
    group: 'WebView & Scraper',
    language: 'kotlin',
    summary: 'Link-free transfer prompt builder (stripExternalLinks), input readiness poller, DOM injector, and File/DataTransfer ClipboardEvent paste + input[type=file] .md attachment.',
    content: handoffInjectorKt,
  },
  {
    path: 'app/src/main/java/com/multiai/browser/ui/BrowserViewModel.kt',
    name: 'BrowserViewModel.kt',
    group: 'WebView & Scraper',
    language: 'kotlin',
    summary: 'Orchestrates strict same-provider #1 -> #2 auto-rotation + auto-Send, Saved Briefs archive actions, draft backup restore, live context badge telemetry, and SAF exports.',
    content: browserViewModelKt,
  },
  {
    path: 'app/src/main/java/com/multiai/browser/model/AiTab.kt',
    name: 'AiTab.kt',
    group: 'WebView & Scraper',
    language: 'kotlin',
    summary: 'AiPreset, TopicWorkspaceUiState, TabUiState (liveContextCharCount, restorableDraftText, cooldownUntilEpochMs), Saved Briefs archive UI state, and HandoffReadyEvent.',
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
    summary: 'EncryptedSharedPreferences persisting autoContinueSameProvider (default true), SummarizationMode (LOCAL_DETERMINISTIC default), and API settings.',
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
    summary: 'Customizable DOM selectors, inputSelectors, fileInputSelector, and quotaTriggers for ChatGPT, Claude, Gemini, and DeepSeek.',
    content: scraperProfilesJson,
  },
  {
    path: 'app/src/main/AndroidManifest.xml',
    name: 'AndroidManifest.xml',
    group: 'Gradle & Assets',
    language: 'xml',
    summary: 'Declares INTERNET, RECORD_AUDIO, maxSdkVersion=28 storage permission, FileProvider authority, and MainActivity configChanges.',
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
    path: 'app/src/test/java/com/multiai/browser/TranscriptExtractorTest.kt',
    name: 'TranscriptExtractorTest.kt',
    group: 'Tests',
    language: 'kotlin',
    summary: 'JUnit 4 unit tests verifying chronological Markdown formatting, ChatGPT/Claude/Gemini extraction, and 25-cycle / 18s MutationObserver deep-scroll hydration.',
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
    summary: 'JUnit 4 tests verifying Operit Two-Tier Context Compaction ([CONTEXT COMPACTION — VERIFIED STATE] + verbatim last-6-turns tail), CookieJar.NO_COOKIES, and zero webTabDelegate invocation.',
    content: compressionServiceTestKt,
  },
  {
    path: 'app/src/test/java/com/multiai/browser/HandoffInjectorTest.kt',
    name: 'HandoffInjectorTest.kt',
    group: 'Tests',
    language: 'kotlin',
    summary: 'JUnit 4 tests verifying quota-aware raw .md auto-suggest policy (<12k & non-strict), Brief-Only vs Raw .md prompts, and non-auto-submitting injection.',
    content: handoffInjectorTestKt,
  },
];
