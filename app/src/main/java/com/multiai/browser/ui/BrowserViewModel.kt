package com.multiai.browser.ui

import android.Manifest
import android.app.Application
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebView
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.multiai.browser.data.export.TranscriptExporter
import com.multiai.browser.data.local.BrowserDatabase
import com.multiai.browser.data.local.ChatTranscriptEntity
import com.multiai.browser.data.local.TopicEntity
import com.multiai.browser.data.settings.CompressionSettings
import com.multiai.browser.data.settings.CompressionSettingsRepository
import com.multiai.browser.data.settings.PersistedSessionState
import com.multiai.browser.data.settings.PersistedTabSlot
import com.multiai.browser.data.settings.SessionStateRepository
import com.multiai.browser.model.ActiveHandoffBannerState
import com.multiai.browser.model.AiPreset
import com.multiai.browser.model.BrowserUiState
import com.multiai.browser.model.COOLDOWN_FIVE_HOURS_MS
import com.multiai.browser.model.HandoffReadyEvent
import com.multiai.browser.model.LongChatThresholdAlertState
import com.multiai.browser.model.NavigationLayoutMode
import com.multiai.browser.model.QuickSummaryDialogState
import com.multiai.browser.model.QuotaAlertState
import com.multiai.browser.model.SummarizationErrorState
import com.multiai.browser.model.TabUiState
import com.multiai.browser.model.TopicWorkspaceUiState
import com.multiai.browser.model.WebViewErrorState
import com.multiai.browser.scraper.CompressionService
import com.multiai.browser.scraper.ConnectionTestResult
import com.multiai.browser.scraper.HandoffInjector
import com.multiai.browser.scraper.ScraperConfigRepository
import com.multiai.browser.scraper.TranscriptExtractor
import com.multiai.browser.scraper.WebTabSummarizerDelegate
import com.multiai.browser.webview.WebViewEventListener
import com.multiai.browser.webview.WebViewPool
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.launchIn
import kotlinx.coroutines.flow.onEach
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.withTimeoutOrNull
import org.json.JSONObject
import java.io.File

enum class PendingFileChooserAction {
    ATTACH_RAW_MD,
    CHOOSE_OTHER_FILE,
    CANCEL
}

class BrowserViewModel(application: Application) : AndroidViewModel(application), WebViewEventListener {

    private val _uiState = MutableStateFlow(BrowserUiState())
    val uiState: StateFlow<BrowserUiState> = _uiState.asStateFlow()

    private val _popupWebView = MutableStateFlow<WebView?>(null)
    val popupWebView: StateFlow<WebView?> = _popupWebView.asStateFlow()

    private val _snackbarEvents = MutableSharedFlow<String>(extraBufferCapacity = 6)
    val snackbarEvents: SharedFlow<String> = _snackbarEvents.asSharedFlow()

    private val _handoffReadyEvents = MutableSharedFlow<HandoffReadyEvent>(extraBufferCapacity = 4)
    val handoffReadyEvents: SharedFlow<HandoffReadyEvent> = _handoffReadyEvents.asSharedFlow()

    var launchSystemFileChooser: ((ValueCallback<Array<Uri>>?, WebChromeClient.FileChooserParams?) -> Boolean)? = null
    var launchAudioPermissionPrompt: (() -> Unit)? = null
    var launchCreateMarkdownDocument: ((suggestedFileName: String, markdownContent: String) -> Unit)? = null

    private var heldFilePathCallback: ValueCallback<Array<Uri>>? = null
    private var heldFileChooserParams: WebChromeClient.FileChooserParams? = null
    private var pendingAudioPermissionRequest: PermissionRequest? = null

    private val scraperConfigRepository = ScraperConfigRepository(application.applicationContext)
    private val settingsRepository = CompressionSettingsRepository(application.applicationContext)
    private val sessionStateRepository = SessionStateRepository(application.applicationContext)
    private val compressionService = CompressionService()
    private val database = BrowserDatabase.getInstance(application)
    private val transcriptDao = database.chatTranscriptDao()
    private val topicDao = database.topicDao()
    private val transcriptExporter = TranscriptExporter(application.applicationContext)
    val webViewPool = WebViewPool(
        appContext = application.applicationContext,
        scraperConfigRepository = scraperConfigRepository,
        transcriptExporter = transcriptExporter,
        listener = this
    )

    val compressionSettings: StateFlow<CompressionSettings> = settingsRepository.settings

    private val lastQuotaAlertEpochByTab = mutableMapOf<String, Long>()
    private val lastLongChatAlertEpochByTab = mutableMapOf<String, Long>()
    private val lastThresholdAlertCharCountByTab = mutableMapOf<String, Int>()
    private var activeInjectionJob: Job? = null
    private var persistSessionJob: Job? = null

    init {
        viewModelScope.launch {
            val restored = withContext(Dispatchers.IO) {
                sessionStateRepository.loadSession()
            }
            if (restored != null && restored.tabs.isNotEmpty()) {
                val restoredTabs = linkedMapOf<String, TabUiState>()
                val restoredOrder = mutableListOf<String>()
                restored.tabs.forEach { slot ->
                    val preset = AiPreset.entries.firstOrNull { it.id == slot.presetId } ?: return@forEach
                    restoredOrder += slot.tabId
                    restoredTabs[slot.tabId] = TabUiState(
                        tabId = slot.tabId,
                        preset = preset,
                        customLabel = slot.customLabel,
                        currentUrl = slot.lastVisitedUrl,
                        title = slot.customLabel,
                        isDesktopMode = slot.isDesktopMode,
                        cookiePartitionKey = webViewPool.sessionIsolationManager.buildPartitionKey(slot.tabId, preset.id),
                        activeChainId = slot.activeChainId,
                        nextHopNumber = slot.nextHopNumber,
                        previousHandoffBrief = slot.previousHandoffBrief,
                        activeChainSourceKey = slot.activeChainSourceKey
                            ?: CompressionService.normalizeConversationChainKey(slot.lastVisitedUrl),
                        pendingChainContinuation = slot.pendingChainContinuation,
                        cooldownUntilEpochMs = slot.cooldownUntilEpochMs
                    )
                }
                if (restoredOrder.isNotEmpty()) {
                    _uiState.update { state ->
                        state.copy(
                            tabOrder = restoredOrder,
                            activeTabId = restored.activeTabId,
                            activeTopicId = restored.activeTopicId.ifBlank { state.activeTopicId },
                            layoutMode = restored.layoutMode,
                            darkModeForWebsites = restored.darkModeForWebsites,
                            tabs = restoredTabs
                        )
                    }
                    webViewPool.setDarkModeForWebsites(restored.darkModeForWebsites)
                } else {
                    webViewPool.setDarkModeForWebsites(_uiState.value.darkModeForWebsites)
                }
            } else {
                webViewPool.setDarkModeForWebsites(_uiState.value.darkModeForWebsites)
            }

            withContext(Dispatchers.IO) {
                if (topicDao.count() == 0) {
                    val activeTab = _uiState.value.activeTab
                    topicDao.upsert(
                        TopicEntity(
                            topicId = "topic-a",
                            title = "Topic A",
                            activeAccountSlotId = activeTab.tabId,
                            lastChatUrl = activeTab.currentUrl,
                            hopCount = activeTab.nextHopNumber,
                            activeChainId = activeTab.activeChainId,
                            latestHandoffBrief = activeTab.previousHandoffBrief
                        )
                    )
                }
            }

            ensureTabInitialized(_uiState.value.activeTabId)
        }

        topicDao.observeAll()
            .onEach { entities ->
                if (entities.isNotEmpty()) {
                    _uiState.update { state ->
                        val mapped = entities.map { entity ->
                            TopicWorkspaceUiState(
                                topicId = entity.topicId,
                                title = entity.title,
                                activeAccountSlotId = entity.activeAccountSlotId,
                                lastChatUrl = entity.lastChatUrl,
                                hopCount = entity.hopCount,
                                activeChainId = entity.activeChainId,
                                latestHandoffBrief = entity.latestHandoffBrief,
                                rawTranscriptPath = entity.rawTranscriptPath,
                                updatedAtEpochMs = entity.updatedAtEpochMs
                            )
                        }
                        val resolvedActiveTopic = if (mapped.any { it.topicId == state.activeTopicId }) {
                            state.activeTopicId
                        } else {
                            mapped.first().topicId
                        }
                        state.copy(
                            topics = mapped,
                            activeTopicId = resolvedActiveTopic
                        )
                    }
                }
            }
            .launchIn(viewModelScope)

        transcriptDao.observeCount()
            .onEach { count ->
                _uiState.update { it.copy(savedTranscriptCount = count) }
            }
            .launchIn(viewModelScope)

        transcriptDao.observeAll()
            .onEach { entities ->
                _uiState.update { it.copy(savedTranscripts = entities) }
            }
            .launchIn(viewModelScope)
    }

    fun selectTab(tabId: String) {
        if (!_uiState.value.tabs.containsKey(tabId)) return
        _uiState.update { state ->
            state.copy(activeTabId = tabId)
        }
        val activeTab = _uiState.value.activeTab
        updateActiveTopicSnapshot(
            activeAccountSlotId = activeTab.tabId,
            lastChatUrl = activeTab.currentUrl
        )
        schedulePersistSession()
        viewModelScope.launch {
            ensureTabInitializedAsync(tabId)
        }
    }

    fun openNewTopicDialog() {
        _uiState.update { it.copy(showNewTopicDialog = true) }
    }

    fun dismissNewTopicDialog() {
        _uiState.update { it.copy(showNewTopicDialog = false) }
    }

    fun createTopic(rawTitle: String, initialSlotId: String) {
        val currentState = _uiState.value
        val outgoingTopic = currentState.activeTopic
        val outgoingTab = currentState.activeTab
        val resolvedSlot = currentState.tabs[initialSlotId] ?: outgoingTab
        val cleanTitle = rawTitle.trim().ifBlank { "Topic ${currentState.topics.size + 1}" }
        val newTopicId = "topic-${System.currentTimeMillis()}"
        val now = System.currentTimeMillis()

        val savedOutgoing = TopicEntity(
            topicId = outgoingTopic.topicId,
            title = outgoingTopic.title,
            activeAccountSlotId = outgoingTab.tabId,
            lastChatUrl = outgoingTab.currentUrl,
            hopCount = outgoingTab.nextHopNumber,
            activeChainId = outgoingTab.activeChainId,
            latestHandoffBrief = outgoingTab.previousHandoffBrief,
            rawTranscriptPath = outgoingTopic.rawTranscriptPath,
            updatedAtEpochMs = outgoingTopic.updatedAtEpochMs
        )
        val createdEntity = TopicEntity(
            topicId = newTopicId,
            title = cleanTitle,
            activeAccountSlotId = resolvedSlot.tabId,
            lastChatUrl = resolvedSlot.preset.homeUrl,
            hopCount = 1,
            activeChainId = null,
            latestHandoffBrief = null,
            rawTranscriptPath = null,
            updatedAtEpochMs = now
        )

        viewModelScope.launch(Dispatchers.IO) {
            topicDao.upsert(savedOutgoing)
            topicDao.upsert(createdEntity)
        }

        _uiState.update { state ->
            val updatedSlot = resolvedSlot.copy(
                currentUrl = resolvedSlot.preset.homeUrl,
                activeChainId = null,
                nextHopNumber = 1,
                previousHandoffBrief = null,
                activeChainSourceKey = CompressionService.normalizeConversationChainKey(resolvedSlot.preset.homeUrl),
                pendingChainContinuation = false,
                liveContextCharCount = 0,
                restorableDraftText = null
            )
            state.copy(
                showNewTopicDialog = false,
                activeTopicId = newTopicId,
                activeTabId = resolvedSlot.tabId,
                tabs = state.tabs + (resolvedSlot.tabId to updatedSlot),
                topics = state.topics + TopicWorkspaceUiState(
                    topicId = newTopicId,
                    title = cleanTitle,
                    activeAccountSlotId = resolvedSlot.tabId,
                    lastChatUrl = resolvedSlot.preset.homeUrl,
                    hopCount = 1,
                    updatedAtEpochMs = now
                )
            )
        }
        schedulePersistSession()
        viewModelScope.launch {
            ensureTabInitializedAsync(resolvedSlot.tabId)
            webViewPool.loadUrl(resolvedSlot.tabId, resolvedSlot.preset.homeUrl)
        }
        _snackbarEvents.tryEmit("Created workspace \"$cleanTitle\" on ${resolvedSlot.customLabel}")
    }

    fun selectTopic(targetTopicId: String) {
        val currentState = _uiState.value
        if (targetTopicId == currentState.activeTopicId) return
        val targetTopic = currentState.topics.firstOrNull { it.topicId == targetTopicId } ?: return
        val outgoingTopic = currentState.activeTopic
        val outgoingTab = currentState.activeTab

        val savedOutgoing = TopicEntity(
            topicId = outgoingTopic.topicId,
            title = outgoingTopic.title,
            activeAccountSlotId = outgoingTab.tabId,
            lastChatUrl = outgoingTab.currentUrl,
            hopCount = outgoingTab.nextHopNumber,
            activeChainId = outgoingTab.activeChainId,
            latestHandoffBrief = outgoingTab.previousHandoffBrief,
            rawTranscriptPath = outgoingTopic.rawTranscriptPath,
            updatedAtEpochMs = outgoingTopic.updatedAtEpochMs
        )
        viewModelScope.launch(Dispatchers.IO) {
            topicDao.upsert(savedOutgoing)
        }

        val resolvedSlotId = if (currentState.tabs.containsKey(targetTopic.activeAccountSlotId)) {
            targetTopic.activeAccountSlotId
        } else {
            currentState.activeTabId
        }
        val targetSlot = currentState.tabs[resolvedSlotId] ?: currentState.activeTab
        val resumeUrl = targetTopic.lastChatUrl.ifBlank { targetSlot.preset.homeUrl }
        val needsUrlLoad = targetSlot.currentUrl != resumeUrl

        _uiState.update { state ->
            val updatedTopics = state.topics.map { t ->
                if (t.topicId == outgoingTopic.topicId) {
                    t.copy(
                        activeAccountSlotId = outgoingTab.tabId,
                        lastChatUrl = outgoingTab.currentUrl,
                        hopCount = outgoingTab.nextHopNumber,
                        activeChainId = outgoingTab.activeChainId,
                        latestHandoffBrief = outgoingTab.previousHandoffBrief
                    )
                } else {
                    t
                }
            }
            val updatedSlot = targetSlot.copy(
                currentUrl = resumeUrl,
                activeChainId = targetTopic.activeChainId,
                nextHopNumber = targetTopic.hopCount,
                previousHandoffBrief = targetTopic.latestHandoffBrief,
                activeChainSourceKey = CompressionService.normalizeConversationChainKey(resumeUrl),
                pendingChainContinuation = false
            )
            state.copy(
                topics = updatedTopics,
                activeTopicId = targetTopicId,
                activeTabId = resolvedSlotId,
                tabs = state.tabs + (resolvedSlotId to updatedSlot)
            )
        }

        schedulePersistSession()
        viewModelScope.launch {
            ensureTabInitializedAsync(resolvedSlotId)
            if (needsUrlLoad) {
                webViewPool.loadUrl(resolvedSlotId, resumeUrl)
            }
        }
        _snackbarEvents.tryEmit(
            "Switched to \"${targetTopic.title}\" · ${targetSlot.customLabel} (Hop #${targetTopic.hopCount})"
        )
    }

    fun openAddAccountDialog() {
        _uiState.update { it.copy(showAddAccountDialog = true) }
    }

    fun dismissAddAccountDialog() {
        _uiState.update { it.copy(showAddAccountDialog = false) }
    }

    fun addAccountSlot(preset: AiPreset, rawLabel: String) {
        val currentState = _uiState.value
        val existingCount = currentState.tabs.values.count { it.preset == preset }
        val nextIndex = existingCount + 1
        var candidateId = "${preset.id}-$nextIndex"
        var suffix = nextIndex
        while (currentState.tabs.containsKey(candidateId)) {
            suffix += 1
            candidateId = "${preset.id}-$suffix"
        }

        val cleanLabel = rawLabel.trim().ifBlank { "${preset.label} #$nextIndex" }
        val partitionKey = webViewPool.sessionIsolationManager.buildPartitionKey(candidateId, preset.id)
        val newTab = TabUiState(
            tabId = candidateId,
            preset = preset,
            customLabel = cleanLabel,
            currentUrl = preset.homeUrl,
            title = cleanLabel,
            cookiePartitionKey = partitionKey
        )

        _uiState.update { state ->
            state.copy(
                showAddAccountDialog = false,
                tabOrder = state.tabOrder + candidateId,
                activeTabId = candidateId,
                tabs = state.tabs + (candidateId to newTab)
            )
        }
        schedulePersistSession()
        viewModelScope.launch {
            ensureTabInitializedAsync(candidateId)
        }
        _snackbarEvents.tryEmit("Added isolated account slot $cleanLabel ($partitionKey)")
    }

    fun removeAccountSlot(tabId: String) {
        val currentState = _uiState.value
        if (currentState.tabOrder.size <= 1) {
            _snackbarEvents.tryEmit("At least one AI account tab must remain open.")
            return
        }
        val removed = currentState.tabs[tabId] ?: return
        val nextOrder = currentState.tabOrder.filter { it != tabId }
        val nextTabs = currentState.tabs - tabId
        val nextActiveId = if (currentState.activeTabId == tabId) {
            nextOrder.first()
        } else {
            currentState.activeTabId
        }

        webViewPool.destroyTab(tabId)
        _uiState.update { state ->
            state.copy(
                tabOrder = nextOrder,
                tabs = nextTabs,
                activeTabId = nextActiveId
            )
        }
        viewModelScope.launch {
            ensureTabInitializedAsync(nextActiveId)
        }
        schedulePersistSession()
        _snackbarEvents.tryEmit("Closed ${removed.customLabel}")
    }

    fun toggleDesktopModeActiveTab() {
        val active = _uiState.value.activeTab
        val nextDesktop = !active.isDesktopMode
        _uiState.update { state ->
            val current = state.tabs[active.tabId] ?: return@update state
            state.copy(
                tabs = state.tabs + (active.tabId to current.copy(isDesktopMode = nextDesktop))
            )
        }
        webViewPool.setDesktopMode(active.tabId, nextDesktop)
        schedulePersistSession()
        _snackbarEvents.tryEmit(
            if (nextDesktop) "${active.customLabel}: Desktop User-Agent enabled"
            else "${active.customLabel}: Mobile User-Agent restored"
        )
    }

    fun toggleNavigationLayout() {
        _uiState.update { state ->
            val nextMode = if (state.layoutMode == NavigationLayoutMode.BOTTOM_BAR) {
                NavigationLayoutMode.TOP_TABS
            } else {
                NavigationLayoutMode.BOTTOM_BAR
            }
            state.copy(layoutMode = nextMode)
        }
        schedulePersistSession()
    }

    fun openSettings() {
        _uiState.update { it.copy(isSettingsOpen = true) }
    }

    fun closeSettings() {
        _uiState.update { it.copy(isSettingsOpen = false) }
    }

    fun saveCompressionSettings(updated: CompressionSettings) {
        settingsRepository.saveSettings(updated)
        _snackbarEvents.tryEmit("Compression settings saved (${updated.summarizationMode.displayName})")
    }

    fun resetCompressionSettings() {
        settingsRepository.resetDefaults()
        _snackbarEvents.tryEmit("Compression settings reset to defaults")
    }

    fun dismissSummarizationError() {
        _uiState.update { it.copy(summarizationError = null) }
    }

    fun testCompressionConnection(
        settings: CompressionSettings,
        onResult: (ConnectionTestResult) -> Unit
    ) {
        viewModelScope.launch {
            val result = compressionService.testConnection(settings)
            onResult(result)
        }
    }

    fun getEditableScraperProfilesJson(): String {
        return scraperConfigRepository.getEditableJsonText()
    }

    fun saveScraperProfilesJson(rawJson: String): String? {
        return try {
            scraperConfigRepository.saveEditableJson(rawJson)
            _snackbarEvents.tryEmit("Saved live scraper_profiles.json selectors")
            null
        } catch (e: Exception) {
            e.localizedMessage ?: "Invalid scraper_profiles.json format"
        }
    }

    fun resetScraperProfilesToDefaults(): String {
        val defaults = scraperConfigRepository.resetToBundledDefaults()
        _snackbarEvents.tryEmit("Reset scraper_profiles.json to bundled defaults")
        return defaults
    }

    fun markActiveTabCooldownFiveHours() {
        val active = _uiState.value.activeTab
        markTabCooldown(active.tabId, COOLDOWN_FIVE_HOURS_MS)
        _snackbarEvents.tryEmit("${active.customLabel} marked on 5h cooldown")
    }

    fun clearTabCooldown(tabId: String) {
        val tab = _uiState.value.tabs[tabId] ?: return
        _uiState.update { state ->
            val current = state.tabs[tabId] ?: return@update state
            state.copy(tabs = state.tabs + (tabId to current.copy(cooldownUntilEpochMs = null)))
        }
        schedulePersistSession()
        _snackbarEvents.tryEmit("Cleared cooldown for ${tab.customLabel}")
    }

    private fun markTabCooldown(tabId: String, durationMs: Long = COOLDOWN_FIVE_HOURS_MS) {
        val until = System.currentTimeMillis() + durationMs
        _uiState.update { state ->
            val current = state.tabs[tabId] ?: return@update state
            state.copy(tabs = state.tabs + (tabId to current.copy(cooldownUntilEpochMs = until)))
        }
        schedulePersistSession()
    }

    fun retryActiveTabConnection() {
        val active = _uiState.value.activeTab
        val error = active.connectionError
        _uiState.update { state ->
            val current = state.tabs[active.tabId] ?: return@update state
            state.copy(tabs = state.tabs + (active.tabId to current.copy(connectionError = null)))
        }
        ensureTabInitialized(active.tabId)
        val failingUrl = error?.failingUrl?.takeIf { it.isNotBlank() }
        if (failingUrl != null && webViewPool.getIfInitialized(active.tabId)?.url.isNullOrBlank()) {
            webViewPool.loadUrl(active.tabId, failingUrl)
        } else {
            webViewPool.reload(active.tabId)
        }
    }

    fun goBackInActiveTab() {
        webViewPool.goBack(_uiState.value.activeTabId)
    }

    fun goForwardInActiveTab() {
        webViewPool.goForward(_uiState.value.activeTabId)
    }

    fun reloadOrStopActiveTab() {
        val active = _uiState.value.activeTab
        if (active.isLoading) {
            webViewPool.stopLoading(active.tabId)
        } else {
            _uiState.update { state ->
                val current = state.tabs[active.tabId] ?: return@update state
                state.copy(tabs = state.tabs + (active.tabId to current.copy(connectionError = null)))
            }
            webViewPool.reload(active.tabId)
        }
    }

    fun resetActiveTabToPresetHome() {
        val active = _uiState.value.activeTab
        lastThresholdAlertCharCountByTab.remove(active.tabId)
        _uiState.update { state ->
            val current = state.tabs[active.tabId] ?: return@update state
            state.copy(
                tabs = state.tabs + (
                    active.tabId to current.copy(
                        currentUrl = active.preset.homeUrl,
                        activeChainId = null,
                        nextHopNumber = 1,
                        previousHandoffBrief = null,
                        activeChainSourceKey = CompressionService.normalizeConversationChainKey(active.preset.homeUrl),
                        pendingChainContinuation = false,
                        connectionError = null,
                        liveContextCharCount = 0
                    )
                )
            )
        }
        schedulePersistSession()
        webViewPool.loadHome(active.tabId, active.preset)
    }

    fun dismissQuotaAlert() {
        _uiState.update { it.copy(quotaAlert = null) }
    }

    fun extractAndTransferFromQuotaAlert() {
        val alertTabId = _uiState.value.quotaAlert?.tabId
        _uiState.update { it.copy(quotaAlert = null) }
        runExtractAndCompress(targetTabId = alertTabId ?: _uiState.value.activeTabId, openTargetPicker = true)
    }

    fun dismissLongChatAlert() {
        _uiState.update { it.copy(longChatAlert = null) }
    }

    fun summarizeFromLongChatAlert() {
        val alertTabId = _uiState.value.longChatAlert?.tabId
        _uiState.update { it.copy(longChatAlert = null) }
        runExtractAndCompress(targetTabId = alertTabId ?: _uiState.value.activeTabId, openTargetPicker = false)
    }

    fun extractAndTransferFromLongChatAlert() {
        val alertTabId = _uiState.value.longChatAlert?.tabId
        _uiState.update { it.copy(longChatAlert = null) }
        runExtractAndCompress(targetTabId = alertTabId ?: _uiState.value.activeTabId, openTargetPicker = true)
    }

    fun findAvailableSameProviderSlot(
        sourceTabId: String,
        nowMs: Long = System.currentTimeMillis()
    ): TabUiState? {
        val state = _uiState.value
        val sourceTab = state.tabs[sourceTabId] ?: return null
        return state.orderedTabs.firstOrNull { tab ->
            tab.tabId != sourceTabId &&
                tab.preset == sourceTab.preset &&
                (tab.cooldownUntilEpochMs == null || tab.cooldownUntilEpochMs <= nowMs)
        }
    }

    fun continueInNextSameProviderAccountOrPicker(sourceTabId: String = _uiState.value.activeTabId) {
        _uiState.update { it.copy(quotaAlert = null, longChatAlert = null) }
        val autoEnabled = settingsRepository.getCurrent().autoContinueSameProvider
        val nextSlot = if (autoEnabled) findAvailableSameProviderSlot(sourceTabId) else null
        if (nextSlot != null) {
            runExtractAndCompress(
                targetTabId = sourceTabId,
                openTargetPicker = false,
                autoTargetTabId = nextSlot.tabId,
                autoSend = true
            )
        } else {
            runExtractAndCompress(
                targetTabId = sourceTabId,
                openTargetPicker = true
            )
        }
    }

    fun summarizeChatOnlyActiveTab() {
        runExtractAndCompress(targetTabId = _uiState.value.activeTabId, openTargetPicker = false)
    }

    fun extractAndTransferActiveTab() {
        runExtractAndCompress(targetTabId = _uiState.value.activeTabId, openTargetPicker = true)
    }

    fun openSavedBriefsArchive() {
        _uiState.update { it.copy(showSavedBriefsArchive = true) }
    }

    fun dismissSavedBriefsArchive() {
        _uiState.update { it.copy(showSavedBriefsArchive = false) }
    }

    fun reinjectSavedTranscriptIntoActiveTab(transcript: ChatTranscriptEntity) {
        val activeTab = _uiState.value.activeTab
        val brief = transcript.handoffBriefContent?.takeIf { it.isNotBlank() } ?: transcript.markdownContent
        val rawFileName = File(transcript.rawTranscriptPath).name.ifBlank { "transcript.md" }
        val profile = scraperConfigRepository.getProfile(
            providerId = activeTab.preset.id,
            currentUrl = activeTab.currentUrl
        )
        val promptText = HandoffInjector.buildTransferPrompt(
            handoffBriefContent = brief,
            sourceProviderLabel = transcript.providerLabel,
            rawTranscriptFileName = rawFileName,
            attachRawMd = false
        )
        val injectScript = HandoffInjector.buildInjectPromptScript(profile, promptText)
        _uiState.update { it.copy(showSavedBriefsArchive = false) }
        viewModelScope.launch {
            ensureTabInitializedAsync(activeTab.tabId)
            val rawResult = webViewPool.evaluateJavascriptAsync(activeTab.tabId, injectScript)
            val parsed = HandoffInjector.parseInjectionResult(rawResult)
            _snackbarEvents.tryEmit(
                if (parsed.injected) {
                    "Re-injected Hop #${transcript.hopNumber} brief into ${activeTab.customLabel}"
                } else {
                    "Could not locate prompt box in ${activeTab.customLabel} (${parsed.reason ?: "focus input"})"
                }
            )
        }
    }

    fun copySavedBrief(transcript: ChatTranscriptEntity) {
        val text = transcript.handoffBriefContent?.takeIf { it.isNotBlank() } ?: transcript.markdownContent
        val app = getApplication<Application>()
        val clipboard = app.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        clipboard.setPrimaryClip(ClipData.newPlainText("Saved Brief (${transcript.providerLabel})", text))
        _snackbarEvents.tryEmit("Copied saved brief (${transcript.providerLabel})")
    }

    fun exportOrShareSavedTranscript(transcript: ChatTranscriptEntity) {
        val suggestedName = transcriptExporter.buildChatMarkdownFileName(
            providerName = transcript.providerLabel,
            timestampMs = transcript.createdAtEpochMs
        )
        val launcher = launchCreateMarkdownDocument
        if (launcher != null) {
            launcher.invoke(suggestedName, transcript.markdownContent)
            return
        }
        val contentUri = getShareableRawMdUri(transcript.rawTranscriptPath)
        if (contentUri != null) {
            val app = getApplication<Application>()
            val shareIntent = Intent(Intent.ACTION_SEND).apply {
                type = "text/markdown"
                putExtra(Intent.EXTRA_STREAM, contentUri)
                putExtra(Intent.EXTRA_SUBJECT, suggestedName)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            val chooser = Intent.createChooser(shareIntent, "Share $suggestedName").apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            app.startActivity(chooser)
        } else {
            _snackbarEvents.tryEmit("Raw transcript file not available on disk")
        }
    }

    fun copyActiveChatUrl() {
        val activeUrl = _uiState.value.activeTab.currentUrl
        val app = getApplication<Application>()
        val clipboard = app.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        clipboard.setPrimaryClip(ClipData.newPlainText("AI Chat URL", activeUrl))
        _snackbarEvents.tryEmit("Copied chat URL")
    }

    fun openActiveChatInExternalBrowser() {
        val activeUrl = _uiState.value.activeTab.currentUrl
        val app = getApplication<Application>()
        try {
            val intent = Intent(Intent.ACTION_VIEW, Uri.parse(activeUrl)).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            }
            app.startActivity(intent)
        } catch (e: Exception) {
            _snackbarEvents.tryEmit("Could not open external browser: ${e.localizedMessage ?: "No browser found"}")
        }
    }

    fun restoreUnsentDraftActiveTab() {
        val activeTab = _uiState.value.activeTab
        val draftText = activeTab.restorableDraftText?.takeIf { it.isNotBlank() } ?: return
        val profile = scraperConfigRepository.getProfile(
            providerId = activeTab.preset.id,
            currentUrl = activeTab.currentUrl
        )
        val injectScript = HandoffInjector.buildInjectPromptScript(profile, draftText)
        _uiState.update { state ->
            val current = state.tabs[activeTab.tabId] ?: return@update state
            state.copy(tabs = state.tabs + (activeTab.tabId to current.copy(restorableDraftText = null)))
        }
        viewModelScope.launch {
            val rawResult = webViewPool.evaluateJavascriptAsync(activeTab.tabId, injectScript)
            val parsed = HandoffInjector.parseInjectionResult(rawResult)
            _snackbarEvents.tryEmit(
                if (parsed.injected) "Restored unsent draft" else "Draft copied back (focus input box)"
            )
        }
    }

    fun dismissUnsentDraftPill() {
        val activeTab = _uiState.value.activeTab
        _uiState.update { state ->
            val current = state.tabs[activeTab.tabId] ?: return@update state
            state.copy(tabs = state.tabs + (activeTab.tabId to current.copy(restorableDraftText = null)))
        }
        viewModelScope.launch {
            webViewPool.evaluateJavascriptAsync(
                activeTab.tabId,
                WebViewPool.buildClearDraftBackupScript(activeTab.tabId)
            )
        }
    }

    fun scrollActiveInputIntoView() {
        webViewPool.scrollActiveElementIntoView(_uiState.value.activeTabId)
    }

    fun downloadActiveTabAsMarkdown() {
        val targetTab = _uiState.value.activeTab
        if (_uiState.value.isExtracting || _uiState.value.isCompressing) return

        val timestampMs = System.currentTimeMillis()
        val chainId = targetTab.activeChainId ?: "chain_$timestampMs"
        val hopNumber = targetTab.nextHopNumber
        val profile = scraperConfigRepository.getProfile(
            providerId = targetTab.preset.id,
            currentUrl = targetTab.currentUrl
        )

        _uiState.update {
            it.copy(
                isExtracting = true,
                longChatAlert = null,
                compressionStatusMessage = "Hydrating full chat history..."
            )
        }

        viewModelScope.launch {
            try {
                val transcript = extractTranscriptWithHydration(
                    tabId = targetTab.tabId,
                    providerId = targetTab.preset.id,
                    providerLabel = targetTab.customLabel,
                    fallbackUrl = targetTab.currentUrl,
                    fallbackTitle = targetTab.title,
                    profile = profile,
                    timestampMs = timestampMs
                )

                val rawExport = withContext(Dispatchers.IO) {
                    transcriptExporter.exportMarkdown(
                        markdownContent = transcript.markdownContent,
                        timestampMs = timestampMs
                    )
                }

                withContext(Dispatchers.IO) {
                    transcriptDao.insert(
                        ChatTranscriptEntity(
                            providerId = transcript.providerId,
                            providerLabel = transcript.providerLabel,
                            sourceUrl = transcript.sourceUrl,
                            pageTitle = transcript.pageTitle,
                            messageCount = transcript.messages.size,
                            codeBlockCount = transcript.codeBlockCount,
                            markdownContent = transcript.markdownContent,
                            rawTranscriptPath = rawExport.internalFilePath,
                            handoffBriefPath = null,
                            handoffBriefContent = null,
                            publicDownloadUri = rawExport.publicDownloadUri,
                            publicHandoffUri = null,
                            chainId = chainId,
                            hopNumber = hopNumber,
                            createdAtEpochMs = timestampMs
                        )
                    )
                }

                val suggestedName = transcriptExporter.buildChatMarkdownFileName(
                    providerName = targetTab.preset.label,
                    timestampMs = timestampMs
                )
                val launcher = launchCreateMarkdownDocument
                if (launcher != null) {
                    launcher.invoke(suggestedName, transcript.markdownContent)
                } else {
                    _snackbarEvents.tryEmit("Saved ${rawExport.fileName} to Downloads")
                }
            } catch (e: Exception) {
                _snackbarEvents.tryEmit(
                    "Markdown export failed: ${e.localizedMessage ?: "Unknown error"}"
                )
            } finally {
                _uiState.update {
                    it.copy(
                        isExtracting = false,
                        compressionStatusMessage = null
                    )
                }
            }
        }
    }

    fun downloadHandoffMarkdown(handoff: HandoffReadyEvent) {
        viewModelScope.launch {
            val content = withContext(Dispatchers.IO) {
                File(handoff.rawTranscriptPath).takeIf { it.exists() }?.readText(Charsets.UTF_8)
            }
            if (content.isNullOrBlank()) {
                downloadActiveTabAsMarkdown()
                return@launch
            }
            val suggestedName = transcriptExporter.buildChatMarkdownFileName(
                providerName = handoff.sourceProviderLabel,
                timestampMs = handoff.timestampMs
            )
            val launcher = launchCreateMarkdownDocument
            if (launcher != null) {
                launcher.invoke(suggestedName, content)
            } else {
                _snackbarEvents.tryEmit("Saved raw transcript at ${handoff.rawTranscriptPath}")
            }
        }
    }

    fun onMarkdownDocumentSaved(
        saved: Boolean,
        cancelled: Boolean,
        suggestedName: String?,
        errorMessage: String? = null
    ) {
        when {
            saved -> _snackbarEvents.tryEmit("Saved ${suggestedName ?: "chat transcript"} (.md)")
            cancelled -> _snackbarEvents.tryEmit("Markdown export cancelled")
            else -> _snackbarEvents.tryEmit(
                "Could not save Markdown file: ${errorMessage ?: "Unknown error"}"
            )
        }
    }

    fun dismissQuickSummaryDialog() {
        _uiState.update { it.copy(quickSummaryDialog = null) }
    }

    fun copyQuickSummaryToClipboard() {
        val summary = _uiState.value.quickSummaryDialog?.summaryText ?: return
        val app = getApplication<Application>()
        val clipboard = app.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        clipboard.setPrimaryClip(ClipData.newPlainText("Quick Chat Summary", summary))
        _snackbarEvents.tryEmit("Copied 5-section summary to clipboard")
    }

    fun dismissTargetPicker() {
        _uiState.update { it.copy(showTargetPicker = false) }
    }

    fun openTargetPicker() {
        if (_uiState.value.latestHandoffReady != null) {
            _uiState.update { it.copy(showTargetPicker = true) }
        }
    }

    fun dismissHandoffBanner() {
        _uiState.update { it.copy(activeHandoffBanner = null) }
    }

    fun setAutoAttachRawMd(enabled: Boolean) {
        _uiState.update { it.copy(autoAttachRawMdOnFileChooser = enabled) }
    }

    fun transferHandoffToTarget(
        targetTabId: String,
        startFreshChat: Boolean,
        attachRawMd: Boolean = false,
        autoSend: Boolean = false
    ) {
        val handoff = _uiState.value.latestHandoffReady ?: return
        val targetTab = _uiState.value.tabs[targetTabId] ?: return
        val targetPreset = targetTab.preset

        val targetUrl = if (startFreshChat) targetPreset.freshChatUrl else targetTab.currentUrl
        val now = System.currentTimeMillis()
        val normalizedTargetKey = CompressionService.normalizeConversationChainKey(targetUrl)

        _uiState.update { state ->
            val updatedTarget = targetTab.copy(
                currentUrl = targetUrl,
                activeChainId = handoff.chainId,
                nextHopNumber = handoff.hopNumber + 1,
                previousHandoffBrief = handoff.handoffBriefContent,
                activeChainSourceKey = normalizedTargetKey,
                pendingChainContinuation = startFreshChat,
                liveContextCharCount = if (startFreshChat) 0 else targetTab.liveContextCharCount,
                restorableDraftText = if (startFreshChat) null else targetTab.restorableDraftText
            )
            val updatedTopics = state.topics.map { topic ->
                if (topic.topicId == state.activeTopicId) {
                    topic.copy(
                        activeAccountSlotId = targetTabId,
                        lastChatUrl = targetUrl,
                        hopCount = handoff.hopNumber + 1,
                        activeChainId = handoff.chainId,
                        latestHandoffBrief = handoff.handoffBriefContent,
                        rawTranscriptPath = handoff.rawTranscriptPath,
                        updatedAtEpochMs = now
                    )
                } else {
                    topic
                }
            }
            state.copy(
                showTargetPicker = false,
                activeTabId = targetTabId,
                autoAttachRawMdOnFileChooser = attachRawMd,
                isInjectingHandoff = true,
                injectionStatusMessage = "Waiting for ${targetTab.customLabel} input box...",
                tabs = state.tabs + (targetTabId to updatedTarget),
                topics = updatedTopics
            )
        }
        val activeTopicNow = _uiState.value.activeTopic
        viewModelScope.launch(Dispatchers.IO) {
            topicDao.upsert(
                TopicEntity(
                    topicId = activeTopicNow.topicId,
                    title = activeTopicNow.title,
                    activeAccountSlotId = targetTabId,
                    lastChatUrl = targetUrl,
                    hopCount = handoff.hopNumber + 1,
                    activeChainId = handoff.chainId,
                    latestHandoffBrief = handoff.handoffBriefContent,
                    rawTranscriptPath = handoff.rawTranscriptPath,
                    updatedAtEpochMs = now
                )
            )
        }

        schedulePersistSession()

        activeInjectionJob?.cancel()
        activeInjectionJob = viewModelScope.launch {
            ensureTabInitializedAsync(targetTabId)
            if (startFreshChat) {
                webViewPool.loadUrl(targetTabId, targetPreset.freshChatUrl)
                delay(350L)
            }

            val profile = scraperConfigRepository.getProfile(
                providerId = targetPreset.id,
                currentUrl = _uiState.value.tabs[targetTabId]?.currentUrl ?: targetPreset.homeUrl
            )
            val readyScript = HandoffInjector.buildReadyCheckScript(profile)

            val isReady = withTimeoutOrNull(15_000L) {
                while (true) {
                    val tabLoading = _uiState.value.tabs[targetTabId]?.isLoading == true
                    if (!tabLoading) {
                        val eval = webViewPool.evaluateJavascriptAsync(targetTabId, readyScript)
                        if (HandoffInjector.parseReadyCheckResult(eval)) {
                            return@withTimeoutOrNull true
                        }
                    }
                    delay(250L)
                }
                @Suppress("UNREACHABLE_CODE")
                false
            } ?: false

            val rawFileName = File(handoff.rawTranscriptPath).name
            val promptText = HandoffInjector.buildTransferPrompt(
                handoffBriefContent = handoff.handoffBriefContent,
                sourceProviderLabel = handoff.sourceProviderLabel,
                rawTranscriptFileName = rawFileName,
                attachRawMd = attachRawMd
            )
            val injectScript = HandoffInjector.buildInjectPromptScript(profile, promptText)

            _uiState.update {
                it.copy(injectionStatusMessage = "Injecting Hop #${handoff.hopNumber} brief into ${targetTab.customLabel}...")
            }

            val rawInjectResult = webViewPool.evaluateJavascriptAsync(targetTabId, injectScript)
            val injectResult = HandoffInjector.parseInjectionResult(rawInjectResult)

            var fileAttachedViaDom = false
            if (attachRawMd) {
                val rawMdContent = withContext(Dispatchers.IO) {
                    File(handoff.rawTranscriptPath).takeIf { it.exists() }?.readText(Charsets.UTF_8)
                }
                if (!rawMdContent.isNullOrBlank()) {
                    val attachScript = HandoffInjector.buildAttachMarkdownFileScript(
                        profile = profile,
                        fileName = rawFileName,
                        fileContent = rawMdContent
                    )
                    val attachEval = webViewPool.evaluateJavascriptAsync(targetTabId, attachScript)
                    fileAttachedViaDom = HandoffInjector.parseAttachmentResult(attachEval).attached
                }
            }

            var autoSendClicked = false
            if (injectResult.injected && autoSend) {
                delay(180L)
                val submitEval = webViewPool.evaluateJavascriptAsync(
                    targetTabId,
                    CompressionService.buildClickSubmitScript(profile)
                )
                autoSendClicked = submitEval?.let {
                    parseEvalJsonObject(it)?.optBoolean("clicked", false)
                } == true
            }

            _uiState.update {
                it.copy(
                    isInjectingHandoff = false,
                    injectionStatusMessage = null,
                    activeHandoffBanner = ActiveHandoffBannerState(
                        event = handoff,
                        targetTabId = targetTabId,
                        targetProviderId = targetPreset.id,
                        targetProviderLabel = targetTab.customLabel,
                        rawFileName = rawFileName,
                        injectionSucceeded = injectResult.injected,
                        attachRawMdMode = attachRawMd
                    )
                )
            }

            if (injectResult.injected) {
                _snackbarEvents.tryEmit(
                    when {
                        autoSend && autoSendClicked ->
                            "Auto-continued Hop #${handoff.hopNumber + 1} on ${targetTab.customLabel} and clicked Send."
                        autoSend ->
                            "Injected Hop #${handoff.hopNumber + 1} into ${targetTab.customLabel}. Tap Send."
                        attachRawMd && fileAttachedViaDom ->
                            "Brief + $rawFileName injected into ${targetTab.customLabel} (Hop #${handoff.hopNumber + 1}). Tap Send."
                        attachRawMd ->
                            "Brief injected into ${targetTab.customLabel}. FileChooser armed for $rawFileName."
                        else ->
                            "High-Density Brief injected into ${targetTab.customLabel} (Brief-Only Mode · Raw .md kept in Room DB)."
                    }
                )
            } else {
                val hint = if (!isReady) "Page timed out waiting for input box." else (injectResult.reason ?: "Selector mismatch")
                _snackbarEvents.tryEmit(
                    "Ready on ${targetTab.customLabel} ($hint). Use Re-inject Brief or paste."
                )
            }
        }
    }

    fun attachRawMdBackupFromBanner() {
        val banner = _uiState.value.activeHandoffBanner ?: return
        val activeTab = _uiState.value.tabs[banner.targetTabId] ?: _uiState.value.activeTab
        val profile = scraperConfigRepository.getProfile(
            providerId = activeTab.preset.id,
            currentUrl = activeTab.currentUrl
        )
        _uiState.update {
            it.copy(
                autoAttachRawMdOnFileChooser = true,
                activeHandoffBanner = it.activeHandoffBanner?.copy(attachRawMdMode = true)
            )
        }
        viewModelScope.launch {
            val rawMdContent = withContext(Dispatchers.IO) {
                File(banner.event.rawTranscriptPath).takeIf { it.exists() }?.readText(Charsets.UTF_8)
            }
            if (!rawMdContent.isNullOrBlank()) {
                val attachScript = HandoffInjector.buildAttachMarkdownFileScript(
                    profile = profile,
                    fileName = banner.rawFileName,
                    fileContent = rawMdContent
                )
                val attachResult = webViewPool.evaluateJavascriptAsync(activeTab.tabId, attachScript)
                if (HandoffInjector.parseAttachmentResult(attachResult).attached) {
                    _snackbarEvents.tryEmit("Attached ${banner.rawFileName} via DataTransfer paste/file input.")
                    return@launch
                }
            }
            val clickFileScript = HandoffInjector.buildClickFileInputScript(profile)
            val rawResult = webViewPool.evaluateJavascriptAsync(activeTab.tabId, clickFileScript)
            val clicked = rawResult?.contains("\"clicked\":true") == true
            if (clicked) {
                _snackbarEvents.tryEmit("Attaching ${banner.rawFileName} backup from Room DB...")
            } else {
                _snackbarEvents.tryEmit("Auto-attach armed for ${banner.rawFileName}; tap page upload or Share .md File.")
            }
        }
    }

    fun reinjectActiveHandoffBrief() {
        val banner = _uiState.value.activeHandoffBanner ?: return
        val activeTab = _uiState.value.tabs[banner.targetTabId] ?: _uiState.value.activeTab
        val profile = scraperConfigRepository.getProfile(
            providerId = activeTab.preset.id,
            currentUrl = activeTab.currentUrl
        )
        val promptText = HandoffInjector.buildTransferPrompt(
            handoffBriefContent = banner.event.handoffBriefContent,
            sourceProviderLabel = banner.event.sourceProviderLabel,
            rawTranscriptFileName = banner.rawFileName,
            attachRawMd = banner.attachRawMdMode
        )
        val injectScript = HandoffInjector.buildInjectPromptScript(profile, promptText)

        viewModelScope.launch {
            val rawResult = webViewPool.evaluateJavascriptAsync(activeTab.tabId, injectScript)
            val parsed = HandoffInjector.parseInjectionResult(rawResult)
            _uiState.update {
                it.copy(
                    activeHandoffBanner = it.activeHandoffBanner?.copy(injectionSucceeded = parsed.injected)
                )
            }
            _snackbarEvents.tryEmit(
                if (parsed.injected) {
                    "Re-injected compressed brief into ${activeTab.customLabel}"
                } else {
                    "Could not locate input box (${parsed.reason ?: "try focusing prompt box"})"
                }
            )
        }
    }

    fun copyRawTranscriptPath() {
        val path = _uiState.value.activeHandoffBanner?.event?.rawTranscriptPath
            ?: _uiState.value.latestHandoffReady?.rawTranscriptPath
            ?: return
        val app = getApplication<Application>()
        val clipboard = app.getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        clipboard.setPrimaryClip(ClipData.newPlainText("Raw Markdown Transcript Path", path))
        _snackbarEvents.tryEmit("Copied path: $path")
    }

    fun shareRawTranscriptFile() {
        val banner = _uiState.value.activeHandoffBanner ?: return
        val contentUri = getShareableRawMdUri(banner.event.rawTranscriptPath)
        if (contentUri == null) {
            _snackbarEvents.tryEmit("Raw file not found at ${banner.event.rawTranscriptPath}")
            return
        }
        val app = getApplication<Application>()
        val shareIntent = Intent(Intent.ACTION_SEND).apply {
            type = "text/markdown"
            putExtra(Intent.EXTRA_STREAM, contentUri)
            putExtra(Intent.EXTRA_SUBJECT, banner.rawFileName)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        val chooser = Intent.createChooser(shareIntent, "Share ${banner.rawFileName}").apply {
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        app.startActivity(chooser)
    }

    fun resolvePendingFileChooser(action: PendingFileChooserAction) {
        val callback = heldFilePathCallback
        val params = heldFileChooserParams
        heldFilePathCallback = null
        heldFileChooserParams = null
        _uiState.update { it.copy(hasPendingFileChooserPrompt = false) }

        when (action) {
            PendingFileChooserAction.ATTACH_RAW_MD -> {
                val banner = _uiState.value.activeHandoffBanner
                val rawUri = banner?.let { getShareableRawMdUri(it.event.rawTranscriptPath) }
                if (rawUri != null) {
                    callback?.onReceiveValue(arrayOf(rawUri))
                    _snackbarEvents.tryEmit("Attached ${banner.rawFileName} via FileProvider")
                } else {
                    callback?.onReceiveValue(null)
                    _snackbarEvents.tryEmit("Could not resolve pending .md FileProvider URI")
                }
            }
            PendingFileChooserAction.CHOOSE_OTHER_FILE -> {
                val launched = launchSystemFileChooser?.invoke(callback, params) ?: false
                if (!launched) {
                    callback?.onReceiveValue(null)
                }
            }
            PendingFileChooserAction.CANCEL -> {
                callback?.onReceiveValue(null)
            }
        }
    }

    fun onAudioRuntimePermissionResult(granted: Boolean) {
        val request = pendingAudioPermissionRequest ?: return
        pendingAudioPermissionRequest = null
        if (granted && request.resources.contains(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) {
            request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
            _snackbarEvents.tryEmit("Microphone access granted for AI voice mode")
        } else {
            request.deny()
            _snackbarEvents.tryEmit("Microphone permission denied")
        }
    }

    private fun getShareableRawMdUri(rawTranscriptPath: String): Uri? {
        val file = File(rawTranscriptPath)
        if (!file.exists()) return null
        val app = getApplication<Application>()
        return try {
            FileProvider.getUriForFile(app, "${app.packageName}.fileprovider", file)
        } catch (_: Exception) {
            null
        }
    }

    private suspend fun extractTranscriptWithHydration(
        tabId: String,
        providerId: String,
        providerLabel: String,
        fallbackUrl: String,
        fallbackTitle: String,
        profile: com.multiai.browser.scraper.ScraperProfile,
        timestampMs: Long
    ) = withContext(Dispatchers.Main) {
        // Tier 1: Fast read-only same-origin session-API fetch (ChatGPT, Claude, DeepSeek)
        val tier1StartRaw = webViewPool.evaluateJavascriptAsync(
            tabId,
            TranscriptExtractor.buildSessionApiFetchScript(providerId)
        )
        val tier1StartObj = tier1StartRaw?.let { parseEvalJsonObject(it) }
        val tier1Supported = tier1StartObj?.optBoolean("supported", false) == true &&
            tier1StartObj.optBoolean("started", false)
        if (tier1Supported) {
            val statusScript = TranscriptExtractor.buildSessionApiStatusScript()
            val tier1Payload = withTimeoutOrNull(3_800L) {
                while (true) {
                    delay(50L)
                    val statusRaw = webViewPool.evaluateJavascriptAsync(tabId, statusScript)
                    val statusObj = statusRaw?.let { parseEvalJsonObject(it) }
                    val done = statusObj?.optBoolean("done", true) ?: true
                    if (done) {
                        val ok = statusObj?.optBoolean("ok", false) == true
                        val payload = statusObj?.optString("payload").orEmpty()
                        return@withTimeoutOrNull if (ok && payload.isNotBlank()) payload else null
                    }
                }
                @Suppress("UNREACHABLE_CODE")
                null
            }
            if (!tier1Payload.isNullOrBlank()) {
                val parsedTier1 = withContext(Dispatchers.Default) {
                    TranscriptExtractor.parseEvaluateJavascriptResult(
                        rawEvalResult = tier1Payload,
                        providerId = providerId,
                        providerLabel = providerLabel,
                        fallbackUrl = fallbackUrl,
                        fallbackTitle = fallbackTitle,
                        timestampMs = timestampMs
                    )
                }
                if (parsedTier1.messages.isNotEmpty()) {
                    return@withContext parsedTier1
                }
            }
        }

        // Tier 2: SingleFile-style deep lazy-load hydration + chatgpt-exporter DOM-to-Markdown
        val startEval = webViewPool.evaluateJavascriptAsync(
            tabId,
            TranscriptExtractor.buildScrollUpHydrationScript(18_000L)
        )
        val fastExit = startEval?.let { parseEvalJsonObject(it)?.optBoolean("immediate", false) } == true
        if (!fastExit) {
            val statusScript = TranscriptExtractor.buildHydrationStatusScript()
            withTimeoutOrNull(18_500L) {
                while (true) {
                    delay(100L)
                    val statusRaw = webViewPool.evaluateJavascriptAsync(tabId, statusScript)
                    val done = statusRaw?.let { parseEvalJsonObject(it)?.optBoolean("done", true) } ?: true
                    if (done) return@withTimeoutOrNull true
                }
                @Suppress("UNREACHABLE_CODE")
                true
            }
        }
        val rawJsonResult = webViewPool.evaluateJavascriptAsync(
            tabId,
            TranscriptExtractor.buildExtractionScript(profile)
        )
        withContext(Dispatchers.Default) {
            TranscriptExtractor.parseEvaluateJavascriptResult(
                rawEvalResult = rawJsonResult,
                providerId = providerId,
                providerLabel = providerLabel,
                fallbackUrl = fallbackUrl,
                fallbackTitle = fallbackTitle,
                timestampMs = timestampMs
            )
        }
    }

    private fun runExtractAndCompress(
        targetTabId: String,
        openTargetPicker: Boolean,
        autoTargetTabId: String? = null,
        autoSend: Boolean = false
    ) {
        val targetTab = _uiState.value.tabs[targetTabId] ?: _uiState.value.activeTab
        if (_uiState.value.isExtracting || _uiState.value.isCompressing) return

        val timestampMs = System.currentTimeMillis()
        val chainId = targetTab.activeChainId ?: "chain_$timestampMs"
        val hopNumber = targetTab.nextHopNumber
        val priorBrief = targetTab.previousHandoffBrief

        val sourceChainKey = CompressionService.normalizeConversationChainKey(targetTab.currentUrl)
        _uiState.update { state ->
            val current = state.tabs[targetTab.tabId]
            val updatedTabs = if (current != null && current.activeChainSourceKey == null) {
                state.tabs + (targetTab.tabId to current.copy(activeChainSourceKey = sourceChainKey))
            } else {
                state.tabs
            }
            state.copy(
                tabs = updatedTabs,
                isExtracting = true,
                longChatAlert = null,
                summarizationError = null,
                compressionStatusMessage = "Hydrating full chat history..."
            )
        }

        val profile = scraperConfigRepository.getProfile(
            providerId = targetTab.preset.id,
            currentUrl = targetTab.currentUrl
        )

        viewModelScope.launch {
            webViewPool.evaluateJavascriptAsync(
                targetTab.tabId,
                "window.__multiAiThresholdSuppressed = true;"
            )
            try {
                val transcript = extractTranscriptWithHydration(
                    tabId = targetTab.tabId,
                    providerId = targetTab.preset.id,
                    providerLabel = targetTab.customLabel,
                    fallbackUrl = targetTab.currentUrl,
                    fallbackTitle = targetTab.title,
                    profile = profile,
                    timestampMs = timestampMs
                )

                val rawExport = withContext(Dispatchers.IO) {
                    transcriptExporter.exportMarkdown(
                        markdownContent = transcript.markdownContent,
                        timestampMs = timestampMs
                    )
                }

                _uiState.update {
                    it.copy(
                        isExtracting = false,
                        isCompressing = true,
                        longChatAlert = null,
                        compressionStatusMessage = "Summarizing conversation with AI..."
                    )
                }

                val settings = settingsRepository.getCurrent()
                val webTabDelegate = WebTabSummarizerDelegate { summarizerTabId, promptText, onProgress ->
                    summarizeViaWebTabPool(
                        sourceTab = targetTab,
                        summarizerTabId = summarizerTabId,
                        promptText = promptText,
                        onProgress = onProgress
                    )
                }

                val compressionResult = try {
                    compressionService.compressTranscript(
                        markdownTranscript = transcript.markdownContent,
                        settings = settings,
                        previousHandoffBrief = priorBrief,
                        chainId = chainId,
                        hopNumber = hopNumber,
                        sourceProviderLabel = targetTab.customLabel,
                        sourceUrl = targetTab.currentUrl,
                        webTabDelegate = webTabDelegate,
                        onProgress = { status ->
                            _uiState.update { it.copy(compressionStatusMessage = status) }
                        }
                    )
                } catch (e: Exception) {
                    val errorMsg = e.localizedMessage?.takeIf { it.isNotBlank() }
                        ?: "AI summarization failed. Check your API key, base URL, or Web-Tab login."
                    withContext(Dispatchers.IO) {
                        transcriptDao.insert(
                            ChatTranscriptEntity(
                                providerId = transcript.providerId,
                                providerLabel = transcript.providerLabel,
                                sourceUrl = transcript.sourceUrl,
                                pageTitle = transcript.pageTitle,
                                messageCount = transcript.messages.size,
                                codeBlockCount = transcript.codeBlockCount,
                                markdownContent = transcript.markdownContent,
                                rawTranscriptPath = rawExport.internalFilePath,
                                handoffBriefPath = null,
                                handoffBriefContent = null,
                                publicDownloadUri = rawExport.publicDownloadUri,
                                publicHandoffUri = null,
                                chainId = chainId,
                                hopNumber = hopNumber,
                                createdAtEpochMs = timestampMs
                            )
                        )
                    }
                    _uiState.update {
                        it.copy(
                            latestHandoffReady = null,
                            showTargetPicker = false,
                            quickSummaryDialog = null,
                            summarizationError = SummarizationErrorState(
                                title = "AI Summarization Failed",
                                message = errorMsg,
                                canOpenSettings = true
                            )
                        )
                    }
                    _snackbarEvents.tryEmit(errorMsg)
                    return@launch
                }

                val briefExport = withContext(Dispatchers.IO) {
                    transcriptExporter.exportHandoffBrief(
                        handoffBriefContent = compressionResult.handoffBriefText,
                        timestampMs = timestampMs
                    )
                }
                val handoffBriefPath = briefExport.internalFilePath
                val handoffBriefContent = compressionResult.handoffBriefText
                val publicHandoffUri = briefExport.publicDownloadUri
                val handoffFileName = briefExport.fileName
                val chunkCount = compressionResult.chunkCount

                val insertedId = withContext(Dispatchers.IO) {
                    transcriptDao.insert(
                        ChatTranscriptEntity(
                            providerId = transcript.providerId,
                            providerLabel = transcript.providerLabel,
                            sourceUrl = transcript.sourceUrl,
                            pageTitle = transcript.pageTitle,
                            messageCount = transcript.messages.size,
                            codeBlockCount = transcript.codeBlockCount,
                            markdownContent = transcript.markdownContent,
                            rawTranscriptPath = rawExport.internalFilePath,
                            handoffBriefPath = handoffBriefPath,
                            handoffBriefContent = handoffBriefContent,
                            publicDownloadUri = rawExport.publicDownloadUri,
                            publicHandoffUri = publicHandoffUri,
                            chainId = chainId,
                            hopNumber = hopNumber,
                            createdAtEpochMs = timestampMs
                        )
                    )
                }

                val event = HandoffReadyEvent(
                    transcriptId = insertedId,
                    sourceTabId = targetTab.tabId,
                    sourceProviderId = transcript.providerId,
                    sourceProviderLabel = targetTab.customLabel,
                    rawTranscriptPath = rawExport.internalFilePath,
                    rawTranscriptCharCount = transcript.markdownContent.length,
                    handoffBriefPath = handoffBriefPath,
                    handoffBriefContent = handoffBriefContent,
                    chunkCount = chunkCount,
                    chainId = chainId,
                    hopNumber = hopNumber,
                    timestampMs = timestampMs
                )
                if (autoTargetTabId != null) {
                    _uiState.update {
                        it.copy(
                            latestHandoffReady = event,
                            showTargetPicker = false,
                            summarizationError = null
                        )
                    }
                    _handoffReadyEvents.tryEmit(event)
                    transferHandoffToTarget(
                        targetTabId = autoTargetTabId,
                        startFreshChat = true,
                        attachRawMd = false,
                        autoSend = autoSend
                    )
                } else if (openTargetPicker) {
                    _uiState.update {
                        it.copy(
                            latestHandoffReady = event,
                            showTargetPicker = true,
                            summarizationError = null
                        )
                    }
                    _handoffReadyEvents.tryEmit(event)
                    _snackbarEvents.tryEmit(
                        "Saved Hop #$hopNumber (${rawExport.fileName} & $handoffFileName)"
                    )
                } else {
                    _uiState.update {
                        it.copy(
                            latestHandoffReady = event,
                            showTargetPicker = false,
                            summarizationError = null,
                            quickSummaryDialog = QuickSummaryDialogState(
                                transcriptId = insertedId,
                                providerLabel = targetTab.customLabel,
                                summaryText = handoffBriefContent,
                                chunkCount = chunkCount,
                                chainId = chainId,
                                hopNumber = hopNumber
                            )
                        )
                    }
                    _snackbarEvents.tryEmit(
                        "Saved 5-section summary ($handoffFileName) to Room"
                    )
                }
            } catch (e: Exception) {
                val msg = e.localizedMessage?.takeIf { it.isNotBlank() } ?: "Extraction failed"
                _uiState.update {
                    it.copy(
                        latestHandoffReady = null,
                        showTargetPicker = false,
                        quickSummaryDialog = null,
                        summarizationError = SummarizationErrorState(
                            title = "Extraction Failed",
                            message = msg,
                            canOpenSettings = false
                        )
                    )
                }
                _snackbarEvents.tryEmit("Extraction failed: $msg")
            } finally {
                webViewPool.evaluateJavascriptAsync(
                    targetTab.tabId,
                    "window.__multiAiThresholdSuppressed = false;"
                )
                _uiState.update {
                    it.copy(
                        isExtracting = false,
                        isCompressing = false,
                        compressionStatusMessage = null
                    )
                }
            }
        }
    }

    private suspend fun summarizeViaWebTabPool(
        sourceTab: TabUiState,
        summarizerTabId: String,
        promptText: String,
        onProgress: (String) -> Unit
    ): String = withContext(Dispatchers.Main) {
        if (summarizerTabId == sourceTab.tabId) {
            throw IllegalStateException(
                "Web-Tab AI summarizer tab ($summarizerTabId) matches the active source tab. Pick a different AI tab or configure an External API key in Settings."
            )
        }
        val sumTab = _uiState.value.tabs[summarizerTabId]
            ?: throw IllegalStateException("Selected Web-Tab AI summarizer ($summarizerTabId) was not found.")

        onProgress("Summarizing conversation with AI (preparing ${sumTab.customLabel})...")
        webViewPool.setTabBusySummarizing(sumTab.tabId, true)
        _uiState.update { state ->
            val current = state.tabs[sumTab.tabId]
            if (current != null) {
                state.copy(tabs = state.tabs + (sumTab.tabId to current.copy(isBusySummarizing = true)))
            } else {
                state
            }
        }

        try {
            webViewPool.getOrCreateAsync(
                tabId = sumTab.tabId,
                preset = sumTab.preset,
                initialUrl = sumTab.currentUrl,
                isDesktopMode = sumTab.isDesktopMode,
                switchCookieIsolation = true,
                protectedTabId = sourceTab.tabId
            )
            webViewPool.setTabBusySummarizing(sumTab.tabId, true)
            syncPoolState()

            val initialUrl = webViewPool.getIfInitialized(sumTab.tabId)?.url ?: sumTab.currentUrl
            val initialProfile = scraperConfigRepository.getProfile(
                providerId = sumTab.preset.id,
                currentUrl = initialUrl
            )
            val readyCheckStartMs = System.currentTimeMillis()
            val isReady = withTimeoutOrNull(15_000L) {
                while (true) {
                    val liveUrl = webViewPool.getIfInitialized(sumTab.tabId)?.url
                        ?: _uiState.value.tabs[sumTab.tabId]?.currentUrl
                        ?: initialUrl
                    val currentProfile = scraperConfigRepository.getProfile(
                        providerId = sumTab.preset.id,
                        currentUrl = liveUrl
                    )
                    val readyScript = HandoffInjector.buildReadyCheckScript(currentProfile)
                    val tabLoading = _uiState.value.tabs[sumTab.tabId]?.isLoading == true
                    val eval = webViewPool.evaluateJavascriptAsync(sumTab.tabId, readyScript)
                    val domReady = HandoffInjector.parseReadyCheckResult(eval)
                    val waitedLongEnough = (System.currentTimeMillis() - readyCheckStartMs) >= 10_000L
                    if (domReady && (!tabLoading || waitedLongEnough)) {
                        return@withTimeoutOrNull true
                    }
                    delay(300L)
                }
                @Suppress("UNREACHABLE_CODE")
                false
            } ?: false
            if (!isReady) {
                throw IllegalStateException(
                    "Timed out waiting for ${sumTab.customLabel} prompt box. Sign in to ${sumTab.customLabel} or use an External API key."
                )
            }

            // Allow any post-load/redirect SPA hydration to settle before capturing baseline turns
            delay(350L)

            val sumUrl = webViewPool.getIfInitialized(sumTab.tabId)?.url
                ?: _uiState.value.tabs[sumTab.tabId]?.currentUrl
                ?: initialProfile.hostPatterns.firstOrNull()?.let { "https://$it" }
                ?: sumTab.currentUrl
            val sumProfile = scraperConfigRepository.getProfile(
                providerId = sumTab.preset.id,
                currentUrl = sumUrl
            )
            val extractionScript = TranscriptExtractor.buildExtractionScript(sumProfile)
            val baselineRaw = webViewPool.evaluateJavascriptAsync(sumTab.tabId, extractionScript)
            val baselineTranscript = withContext(Dispatchers.Default) {
                TranscriptExtractor.parseEvaluateJavascriptResult(
                    rawEvalResult = baselineRaw,
                    providerId = sumTab.preset.id,
                    providerLabel = sumTab.customLabel,
                    fallbackUrl = sumUrl,
                    fallbackTitle = sumTab.title
                )
            }
            val initialAssistantCount = baselineTranscript.messages.count {
                it.role.equals("assistant", ignoreCase = true)
            }
            val initialTotalCount = baselineTranscript.messages.size
            val initialLastAssistantText = CompressionService.extractFinalTurnFromTranscript(baselineTranscript)

            onProgress("Summarizing conversation with AI (${sumTab.customLabel})...")
            val injectScript = HandoffInjector.buildInjectPromptScript(sumProfile, promptText)
            val injectEval = webViewPool.evaluateJavascriptAsync(sumTab.tabId, injectScript)
            val injectParsed = HandoffInjector.parseInjectionResult(injectEval)
            if (!injectParsed.injected) {
                throw IllegalStateException(
                    "Failed to inject summarization prompt into ${sumTab.customLabel} (${injectParsed.reason ?: "selector mismatch"})."
                )
            }

            delay(150L)
            val submitEval = webViewPool.evaluateJavascriptAsync(
                sumTab.tabId,
                CompressionService.buildClickSubmitScript(sumProfile)
            )
            val submitted = submitEval?.let {
                parseEvalJsonObject(it)?.optBoolean("submitted", false)
            } == true
            if (!submitted) {
                throw IllegalStateException("Could not click Send in ${sumTab.customLabel}.")
            }

            val streamingScript = CompressionService.buildCheckStreamingScript()
            var lastDetectedTurns = initialAssistantCount
            var lastTurnChars = initialLastAssistantText.length
            var lastStreamingActive = false
            var lastMatchedSentPrompt = false
            var effectiveInitialTurnCount = initialAssistantCount

            val responseText = withTimeoutOrNull(120_000L) {
                var lastObservedLength = -1
                var lastLengthChangedAtMs = System.currentTimeMillis()
                while (true) {
                    delay(1_000L)
                    val activeUrlNow = webViewPool.getIfInitialized(sumTab.tabId)?.url ?: sumUrl
                    val activeProfileNow = if (activeUrlNow == sumUrl) {
                        sumProfile
                    } else {
                        scraperConfigRepository.getProfile(sumTab.preset.id, activeUrlNow)
                    }
                    val pollExtractionScript = if (activeProfileNow.providerId == sumProfile.providerId) {
                        extractionScript
                    } else {
                        TranscriptExtractor.buildExtractionScript(activeProfileNow)
                    }

                    val streamingEval = webViewPool.evaluateJavascriptAsync(sumTab.tabId, streamingScript)
                    val isStreaming = streamingEval?.let {
                        parseEvalJsonObject(it)?.optBoolean("streaming", false)
                    } == true

                    val turnEval = webViewPool.evaluateJavascriptAsync(sumTab.tabId, pollExtractionScript)
                    val extractedTranscript = withContext(Dispatchers.Default) {
                        TranscriptExtractor.parseEvaluateJavascriptResult(
                            rawEvalResult = turnEval,
                            providerId = sumTab.preset.id,
                            providerLabel = sumTab.customLabel,
                            fallbackUrl = activeUrlNow,
                            fallbackTitle = sumTab.title
                        )
                    }
                    val assistantTurns = extractedTranscript.messages.filter {
                        it.role.equals("assistant", ignoreCase = true)
                    }
                    val latestTurnText = CompressionService.extractFinalTurnFromTranscript(
                        transcript = extractedTranscript,
                        sentPromptText = promptText
                    )
                    val useTotalFallback = assistantTurns.isEmpty() &&
                        (extractedTranscript.usedHeuristicFallback || extractedTranscript.messages.size > 1)
                    val currentTurnCount = if (useTotalFallback) {
                        extractedTranscript.messages.size
                    } else {
                        assistantTurns.size
                    }
                    effectiveInitialTurnCount = if (useTotalFallback) {
                        initialTotalCount
                    } else {
                        initialAssistantCount
                    }

                    val evaluation = CompressionService.evaluateWebTabResponseCompletion(
                        initialTurnCount = effectiveInitialTurnCount,
                        currentTurnCount = currentTurnCount,
                        latestAssistantText = latestTurnText,
                        isStreaming = isStreaming,
                        lastObservedLength = lastObservedLength,
                        lastLengthChangedAtMs = lastLengthChangedAtMs,
                        nowMs = System.currentTimeMillis(),
                        minReplyChars = 100,
                        stabilityWindowMs = 2_500L,
                        initialLastAssistantText = initialLastAssistantText,
                        sentPromptText = promptText
                    )
                    lastObservedLength = evaluation.nextLastLength
                    lastLengthChangedAtMs = evaluation.nextLastChangedAtMs
                    lastDetectedTurns = currentTurnCount
                    lastTurnChars = latestTurnText.trim().length
                    lastStreamingActive = isStreaming
                    lastMatchedSentPrompt = evaluation.matchesSentPrompt

                    if (evaluation.shouldReturnNow && !evaluation.extractedReply.isNullOrBlank()) {
                        return@withTimeoutOrNull evaluation.extractedReply
                    }
                }
                @Suppress("UNREACHABLE_CODE")
                null
            }
            if (responseText.isNullOrBlank()) {
                val diagnostics = CompressionService.formatWebTabDiagnosticSummary(
                    targetTabLabel = sumTab.customLabel,
                    initialTurns = effectiveInitialTurnCount,
                    detectedTurns = lastDetectedTurns,
                    lastTurnChars = lastTurnChars,
                    streamingActive = lastStreamingActive,
                    matchesSentPrompt = lastMatchedSentPrompt
                )
                throw IllegalStateException(
                    "${sumTab.customLabel} timed out before finishing the summary response ($diagnostics)."
                )
            }
            responseText
        } finally {
            webViewPool.setTabBusySummarizing(sumTab.tabId, false)
            _uiState.update { state ->
                val current = state.tabs[sumTab.tabId]
                if (current != null) {
                    state.copy(tabs = state.tabs + (sumTab.tabId to current.copy(isBusySummarizing = false)))
                } else {
                    state
                }
            }
            // Preserve the active source tab's CookieManager session & pool visibility
            webViewPool.getOrCreateAsync(
                tabId = sourceTab.tabId,
                preset = sourceTab.preset,
                initialUrl = sourceTab.currentUrl,
                isDesktopMode = sourceTab.isDesktopMode,
                switchCookieIsolation = true,
                protectedTabId = sourceTab.tabId
            )
            webViewPool.syncTabVisibilityAndLifecycle(_uiState.value.activeTabId)
        }
    }

    private fun parseEvalJsonObject(rawEvalResult: String): JSONObject? {
        return try {
            val trimmed = rawEvalResult.trim()
            if (trimmed == "null" || trimmed.isEmpty()) return null
            val unwrapped = if (trimmed.startsWith("\"") && trimmed.endsWith("\"")) {
                JSONObject("{\"v\":$trimmed}").getString("v")
            } else {
                trimmed
            }
            JSONObject(unwrapped)
        } catch (_: Exception) {
            null
        }
    }

    fun dismissPopupWebView() {
        val current = _popupWebView.value
        _popupWebView.value = null
        if (current != null) {
            webViewPool.teardownPopupWebView(current)
        }
    }

    private suspend fun ensureTabInitializedAsync(tabId: String) {
        val tab = _uiState.value.tabs[tabId] ?: return
        webViewPool.getOrCreateAsync(
            tabId = tab.tabId,
            preset = tab.preset,
            initialUrl = tab.currentUrl,
            isDesktopMode = tab.isDesktopMode
        )
        syncPoolState()
    }

    private fun ensureTabInitialized(tabId: String) {
        val tab = _uiState.value.tabs[tabId] ?: return
        webViewPool.getOrCreate(
            tabId = tab.tabId,
            preset = tab.preset,
            initialUrl = tab.currentUrl,
            isDesktopMode = tab.isDesktopMode
        )
        syncPoolState()
    }

    private fun syncPoolState() {
        val activePoolIds = webViewPool.getActivePoolTabIds()
        _uiState.update { state ->
            val updatedTabs = state.tabs.mapValues { (id, tab) ->
                tab.copy(isInitialized = activePoolIds.contains(id))
            }
            state.copy(
                activePoolTabIds = activePoolIds,
                tabs = updatedTabs
            )
        }
    }

    override fun onWebViewEvicted(tabId: String, savedUrl: String) {
        val activePoolIds = webViewPool.getActivePoolTabIds()
        _uiState.update { state ->
            val existing = state.tabs[tabId]
            val updatedTabs = if (existing != null) {
                state.tabs + (tabId to existing.copy(
                    isInitialized = false,
                    currentUrl = savedUrl.ifBlank { existing.currentUrl }
                ))
            } else {
                state.tabs
            }
            state.copy(
                tabs = updatedTabs,
                activePoolTabIds = activePoolIds,
                evictedPoolCount = state.evictedPoolCount + 1
            )
        }
        val label = _uiState.value.tabs[tabId]?.customLabel ?: tabId
        _snackbarEvents.tryEmit("RAM Guard: evicted $label WebView (session & URL saved)")
    }

    private fun updateActiveTopicSnapshot(
        activeAccountSlotId: String? = null,
        lastChatUrl: String? = null,
        latestHandoffBrief: String? = null,
        rawTranscriptPath: String? = null
    ) {
        val now = System.currentTimeMillis()
        var updatedTopic: TopicWorkspaceUiState? = null
        _uiState.update { state ->
            val nextTopics = state.topics.map { topic ->
                if (topic.topicId == state.activeTopicId) {
                    val next = topic.copy(
                        activeAccountSlotId = activeAccountSlotId ?: topic.activeAccountSlotId,
                        lastChatUrl = lastChatUrl ?: topic.lastChatUrl,
                        latestHandoffBrief = latestHandoffBrief ?: topic.latestHandoffBrief,
                        rawTranscriptPath = rawTranscriptPath ?: topic.rawTranscriptPath,
                        updatedAtEpochMs = now
                    )
                    updatedTopic = next
                    next
                } else {
                    topic
                }
            }
            state.copy(topics = nextTopics)
        }
        updatedTopic?.let { topic ->
            viewModelScope.launch(Dispatchers.IO) {
                topicDao.upsert(
                    TopicEntity(
                        topicId = topic.topicId,
                        title = topic.title,
                        activeAccountSlotId = topic.activeAccountSlotId,
                        lastChatUrl = topic.lastChatUrl,
                        hopCount = topic.hopCount,
                        activeChainId = topic.activeChainId,
                        latestHandoffBrief = topic.latestHandoffBrief,
                        rawTranscriptPath = topic.rawTranscriptPath,
                        updatedAtEpochMs = topic.updatedAtEpochMs
                    )
                )
            }
        }
    }

    fun setDarkModeForWebsites(enabled: Boolean) {
        _uiState.update { it.copy(darkModeForWebsites = enabled) }
        webViewPool.setDarkModeForWebsites(enabled)
        schedulePersistSession()
    }

    private fun schedulePersistSession() {
        persistSessionJob?.cancel()
        persistSessionJob = viewModelScope.launch(Dispatchers.IO) {
            delay(250L)
            val snapshot = _uiState.value
            val persisted = PersistedSessionState(
                activeTabId = snapshot.activeTabId,
                activeTopicId = snapshot.activeTopicId,
                layoutMode = snapshot.layoutMode,
                darkModeForWebsites = snapshot.darkModeForWebsites,
                tabs = snapshot.orderedTabs.map { tab ->
                    PersistedTabSlot(
                        tabId = tab.tabId,
                        presetId = tab.preset.id,
                        customLabel = tab.customLabel,
                        lastVisitedUrl = tab.currentUrl,
                        isDesktopMode = tab.isDesktopMode,
                        activeChainId = tab.activeChainId,
                        nextHopNumber = tab.nextHopNumber,
                        previousHandoffBrief = tab.previousHandoffBrief,
                        activeChainSourceKey = tab.activeChainSourceKey,
                        pendingChainContinuation = tab.pendingChainContinuation,
                        cooldownUntilEpochMs = tab.cooldownUntilEpochMs
                    )
                }
            )
            sessionStateRepository.saveSession(persisted)
        }
    }

    override fun onTabUpdated(
        tabId: String,
        url: String,
        title: String?,
        isLoading: Boolean,
        progress: Int,
        canGoBack: Boolean,
        canGoForward: Boolean
    ) {
        var urlChanged = false
        var resolvedNextUrl = url
        var chainUpdated = false
        var updatedTabSnapshot: TabUiState? = null
        _uiState.update { state ->
            val existing = state.tabs[tabId] ?: return@update state
            val nextUrl = url.ifBlank { existing.currentUrl }
            resolvedNextUrl = nextUrl
            urlChanged = nextUrl != existing.currentUrl

            val priorKey = existing.activeChainSourceKey
                ?: CompressionService.normalizeConversationChainKey(existing.currentUrl)
            val nextKey = CompressionService.normalizeConversationChainKey(nextUrl)

            var nextChainId = existing.activeChainId
            var nextHop = existing.nextHopNumber
            var nextPriorBrief = existing.previousHandoffBrief
            var nextChainSourceKey = priorKey
            var nextPendingContinuation = existing.pendingChainContinuation

            if (urlChanged && priorKey != nextKey) {
                chainUpdated = true
                if (existing.pendingChainContinuation &&
                    priorKey.endsWith("/__fresh__") &&
                    !nextKey.endsWith("/__fresh__")
                ) {
                    nextChainSourceKey = nextKey
                    nextPendingContinuation = false
                } else {
                    nextChainId = null
                    nextHop = 1
                    nextPriorBrief = null
                    nextChainSourceKey = nextKey
                    nextPendingContinuation = false
                }
            }

            val updated = existing.copy(
                currentUrl = nextUrl,
                title = title?.takeIf { it.isNotBlank() } ?: existing.customLabel,
                isLoading = isLoading,
                progress = progress,
                canGoBack = canGoBack,
                canGoForward = canGoForward,
                isInitialized = true,
                activeChainId = nextChainId,
                nextHopNumber = nextHop,
                previousHandoffBrief = nextPriorBrief,
                activeChainSourceKey = nextChainSourceKey,
                pendingChainContinuation = nextPendingContinuation
            )
            updatedTabSnapshot = updated
            state.copy(tabs = state.tabs + (tabId to updated))
        }
        if (urlChanged) {
            if (_uiState.value.activeTopic.activeAccountSlotId == tabId) {
                val snap = updatedTabSnapshot
                if (chainUpdated && snap != null) {
                    val now = System.currentTimeMillis()
                    _uiState.update { state ->
                        state.copy(
                            topics = state.topics.map { topic ->
                                if (topic.topicId == state.activeTopicId) {
                                    topic.copy(
                                        lastChatUrl = resolvedNextUrl,
                                        hopCount = snap.nextHopNumber,
                                        activeChainId = snap.activeChainId,
                                        latestHandoffBrief = snap.previousHandoffBrief,
                                        updatedAtEpochMs = now
                                    )
                                } else {
                                    topic
                                }
                            }
                        )
                    }
                    val activeTopicNow = _uiState.value.activeTopic
                    viewModelScope.launch(Dispatchers.IO) {
                        topicDao.upsert(
                            TopicEntity(
                                topicId = activeTopicNow.topicId,
                                title = activeTopicNow.title,
                                activeAccountSlotId = activeTopicNow.activeAccountSlotId,
                                lastChatUrl = resolvedNextUrl,
                                hopCount = snap.nextHopNumber,
                                activeChainId = snap.activeChainId,
                                latestHandoffBrief = snap.previousHandoffBrief,
                                rawTranscriptPath = activeTopicNow.rawTranscriptPath,
                                updatedAtEpochMs = now
                            )
                        )
                    }
                } else {
                    updateActiveTopicSnapshot(lastChatUrl = resolvedNextUrl)
                }
            }
            schedulePersistSession()
        }
    }

    override fun onQuotaLimitDetected(tabId: String, reason: String) {
        val tab = _uiState.value.tabs[tabId] ?: return
        val profile = scraperConfigRepository.getProfile(tab.preset.id)
        val cooldownMs = profile.quotaTriggers.cooldownMs
        val now = System.currentTimeMillis()
        val lastFired = lastQuotaAlertEpochByTab[tabId] ?: 0L
        if (now - lastFired < cooldownMs) return
        lastQuotaAlertEpochByTab[tabId] = now

        val cooldownUntil = now + COOLDOWN_FIVE_HOURS_MS
        _uiState.update { state ->
            val current = state.tabs[tabId]
            val updatedTabs = if (current != null) {
                state.tabs + (tabId to current.copy(cooldownUntilEpochMs = cooldownUntil))
            } else {
                state.tabs
            }
            state.copy(tabs = updatedTabs)
        }
        schedulePersistSession()

        val autoEnabled = settingsRepository.getCurrent().autoContinueSameProvider
        val nextSameProvider = if (autoEnabled) findAvailableSameProviderSlot(tabId, now) else null
        if (nextSameProvider != null) {
            _snackbarEvents.tryEmit(
                "Quota limit reached on ${tab.customLabel} — rotating to ${nextSameProvider.customLabel}..."
            )
            continueInNextSameProviderAccountOrPicker(tabId)
        } else {
            _uiState.update { state ->
                state.copy(
                    quotaAlert = QuotaAlertState(
                        tabId = tabId,
                        providerId = tab.preset.id,
                        providerLabel = tab.customLabel,
                        reason = reason,
                        detectedAtEpochMs = now
                    )
                )
            }
        }
    }

    override fun onChatLengthUpdated(tabId: String, charCount: Int) {
        _uiState.update { state ->
            val current = state.tabs[tabId] ?: return@update state
            if (current.liveContextCharCount == charCount) return@update state
            state.copy(
                tabs = state.tabs + (tabId to current.copy(liveContextCharCount = charCount))
            )
        }
    }

    override fun onDraftBackupAvailable(tabId: String, draftText: String?) {
        val normalized = draftText?.takeIf { it.isNotBlank() }
        _uiState.update { state ->
            val current = state.tabs[tabId] ?: return@update state
            if (current.restorableDraftText == normalized) return@update state
            state.copy(
                tabs = state.tabs + (tabId to current.copy(restorableDraftText = normalized))
            )
        }
    }

    override fun onLongChatThresholdExceeded(tabId: String, charCount: Int) {
        val currentState = _uiState.value
        if (currentState.isExtracting ||
            currentState.isCompressing ||
            currentState.isInjectingHandoff ||
            currentState.quickSummaryDialog != null ||
            currentState.showTargetPicker ||
            currentState.longChatAlert != null ||
            currentState.quotaAlert != null
        ) {
            return
        }

        val tab = currentState.tabs[tabId] ?: return
        val profile = scraperConfigRepository.getProfile(tab.preset.id)
        val thresholdChars = profile.quotaTriggers.longChatThresholdChars
        val lastAlertedChars = lastThresholdAlertCharCountByTab[tabId] ?: 0
        val requiredChars = if (lastAlertedChars > 0) {
            lastAlertedChars + LONG_CHAT_STEP_INCREMENT_CHARS
        } else {
            thresholdChars
        }
        if (charCount < requiredChars) return

        val cooldownMs = maxOf(profile.quotaTriggers.cooldownMs, 60_000L)
        val now = System.currentTimeMillis()
        val lastFired = lastLongChatAlertEpochByTab[tabId] ?: 0L
        if (now - lastFired < cooldownMs) return

        lastLongChatAlertEpochByTab[tabId] = now
        lastThresholdAlertCharCountByTab[tabId] = charCount

        _uiState.update { state ->
            state.copy(
                longChatAlert = LongChatThresholdAlertState(
                    tabId = tabId,
                    providerId = tab.preset.id,
                    providerLabel = tab.customLabel,
                    charCount = charCount,
                    thresholdChars = thresholdChars,
                    detectedAtEpochMs = now
                )
            )
        }
    }

    companion object {
        private const val LONG_CHAT_STEP_INCREMENT_CHARS = 25_000
    }

    override fun onAudioPermissionRequested(request: PermissionRequest) {
        val app = getApplication<Application>()
        val granted = ContextCompat.checkSelfPermission(
            app,
            Manifest.permission.RECORD_AUDIO
        ) == PackageManager.PERMISSION_GRANTED
        if (granted) {
            request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
            _snackbarEvents.tryEmit("Microphone enabled for AI voice mode")
        } else {
            pendingAudioPermissionRequest?.deny()
            pendingAudioPermissionRequest = request
            launchAudioPermissionPrompt?.invoke()
        }
    }

    override fun onFileDownloaded(fileName: String) {
        _snackbarEvents.tryEmit("Saved download to Downloads/$fileName")
    }

    override fun onMainFrameError(
        tabId: String,
        failingUrl: String,
        errorCode: Int,
        description: String
    ) {
        _uiState.update { state ->
            val current = state.tabs[tabId] ?: return@update state
            state.copy(
                tabs = state.tabs + (tabId to current.copy(
                    isLoading = false,
                    connectionError = WebViewErrorState(
                        failingUrl = failingUrl,
                        errorCode = errorCode,
                        description = description
                    )
                ))
            )
        }
    }

    override fun onMainFrameRecovered(tabId: String) {
        _uiState.update { state ->
            val current = state.tabs[tabId] ?: return@update state
            if (current.connectionError == null) return@update state
            state.copy(tabs = state.tabs + (tabId to current.copy(connectionError = null)))
        }
    }

    override fun onShowFileChooser(
        filePathCallback: ValueCallback<Array<Uri>>?,
        fileChooserParams: WebChromeClient.FileChooserParams?
    ): Boolean {
        val banner = _uiState.value.activeHandoffBanner
        val acceptsMarkdown = HandoffInjector.isFileChooserCompatibleWithMarkdown(
            fileChooserParams?.acceptTypes
        )
        if (banner != null && acceptsMarkdown) {
            if (_uiState.value.autoAttachRawMdOnFileChooser) {
                val rawUri = getShareableRawMdUri(banner.event.rawTranscriptPath)
                if (rawUri != null) {
                    _uiState.update { it.copy(autoAttachRawMdOnFileChooser = false) }
                    filePathCallback?.onReceiveValue(arrayOf(rawUri))
                    _snackbarEvents.tryEmit("Auto-attached ${banner.rawFileName} via FileProvider")
                    return true
                }
            }
            heldFilePathCallback?.onReceiveValue(null)
            heldFilePathCallback = filePathCallback
            heldFileChooserParams = fileChooserParams
            _uiState.update { it.copy(hasPendingFileChooserPrompt = true) }
            return true
        }
        return launchSystemFileChooser?.invoke(filePathCallback, fileChooserParams) ?: false
    }

    override fun onOpenOAuthPopup(popupWebView: WebView) {
        _popupWebView.value = popupWebView
    }

    override fun onCloseOAuthPopup(popupWebView: WebView) {
        if (_popupWebView.value == popupWebView) {
            dismissPopupWebView()
        }
    }

    override fun onCleared() {
        persistSessionJob?.cancel()
        activeInjectionJob?.cancel()
        heldFilePathCallback?.onReceiveValue(null)
        pendingAudioPermissionRequest?.deny()
        webViewPool.destroyAll()
        dismissPopupWebView()
        super.onCleared()
    }
}
