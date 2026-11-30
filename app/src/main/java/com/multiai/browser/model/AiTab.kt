package com.multiai.browser.model

import androidx.compose.ui.graphics.Color
import com.multiai.browser.data.local.ChatTranscriptEntity

enum class AiPreset(
    val id: String,
    val label: String,
    val homeUrl: String,
    val freshChatUrl: String,
    val accentColor: Color,
    val isStrictQuota: Boolean = false
) {
    CHATGPT(
        id = "chatgpt",
        label = "ChatGPT",
        homeUrl = "https://chatgpt.com",
        freshChatUrl = "https://chatgpt.com/",
        accentColor = Color(0xFF10A37F),
        isStrictQuota = false
    ),
    CLAUDE(
        id = "claude",
        label = "Claude",
        homeUrl = "https://claude.ai",
        freshChatUrl = "https://claude.ai/new",
        accentColor = Color(0xFFD97757),
        isStrictQuota = true
    ),
    GEMINI(
        id = "gemini",
        label = "Gemini",
        homeUrl = "https://gemini.google.com",
        freshChatUrl = "https://gemini.google.com/app",
        accentColor = Color(0xFF2563EB),
        isStrictQuota = false
    ),
    DEEPSEEK(
        id = "deepseek",
        label = "DeepSeek",
        homeUrl = "https://chat.deepseek.com",
        freshChatUrl = "https://chat.deepseek.com/",
        accentColor = Color(0xFF4F46E5),
        isStrictQuota = false
    )
}

enum class NavigationLayoutMode {
    BOTTOM_BAR,
    TOP_TABS
}

data class TopicWorkspaceUiState(
    val topicId: String,
    val title: String,
    val activeAccountSlotId: String,
    val lastChatUrl: String,
    val hopCount: Int = 1,
    val activeChainId: String? = null,
    val latestHandoffBrief: String? = null,
    val rawTranscriptPath: String? = null,
    val updatedAtEpochMs: Long = System.currentTimeMillis()
)

data class QuotaAlertState(
    val tabId: String,
    val providerId: String,
    val providerLabel: String,
    val reason: String,
    val detectedAtEpochMs: Long = System.currentTimeMillis()
)

data class LongChatThresholdAlertState(
    val tabId: String,
    val providerId: String,
    val providerLabel: String,
    val charCount: Int,
    val thresholdChars: Int,
    val detectedAtEpochMs: Long = System.currentTimeMillis()
)

data class QuickSummaryDialogState(
    val transcriptId: Long,
    val providerLabel: String,
    val summaryText: String,
    val chunkCount: Int,
    val chainId: String,
    val hopNumber: Int
)

data class HandoffReadyEvent(
    val transcriptId: Long,
    val sourceTabId: String,
    val sourceProviderId: String,
    val sourceProviderLabel: String,
    val rawTranscriptPath: String,
    val rawTranscriptCharCount: Int,
    val handoffBriefPath: String,
    val handoffBriefContent: String,
    val chunkCount: Int,
    val chainId: String,
    val hopNumber: Int,
    val timestampMs: Long
)

data class ActiveHandoffBannerState(
    val event: HandoffReadyEvent,
    val targetTabId: String,
    val targetProviderId: String,
    val targetProviderLabel: String,
    val rawFileName: String,
    val injectionSucceeded: Boolean,
    val attachRawMdMode: Boolean = false
)

const val COOLDOWN_FIVE_HOURS_MS = 5L * 60L * 60L * 1000L

data class WebViewErrorState(
    val failingUrl: String,
    val errorCode: Int = 0,
    val description: String = ""
)

data class SummarizationErrorState(
    val title: String,
    val message: String,
    val canOpenSettings: Boolean = true,
    val createdAtEpochMs: Long = System.currentTimeMillis()
)

fun formatCooldownRemaining(
    cooldownUntilEpochMs: Long?,
    nowEpochMs: Long = System.currentTimeMillis()
): String? {
    val target = cooldownUntilEpochMs ?: return null
    val remainingMs = target - nowEpochMs
    if (remainingMs <= 0L) return null
    val totalMinutes = (remainingMs / 60_000L).toInt()
    val hours = totalMinutes / 60
    val minutes = totalMinutes % 60
    return when {
        hours > 0 -> "${hours}h ${minutes}m"
        minutes > 0 -> "${minutes}m"
        else -> "<1m"
    }
}

data class TabUiState(
    val tabId: String,
    val preset: AiPreset,
    val customLabel: String = "${preset.label} #1",
    val currentUrl: String = preset.homeUrl,
    val title: String = customLabel,
    val progress: Int = 0,
    val isLoading: Boolean = false,
    val canGoBack: Boolean = false,
    val canGoForward: Boolean = false,
    val isInitialized: Boolean = false,
    val isBusySummarizing: Boolean = false,
    val isDesktopMode: Boolean = false,
    val cookiePartitionKey: String = "slot_${preset.id}_$tabId",
    val activeChainId: String? = null,
    val nextHopNumber: Int = 1,
    val previousHandoffBrief: String? = null,
    val activeChainSourceKey: String? = null,
    val pendingChainContinuation: Boolean = false,
    val cooldownUntilEpochMs: Long? = null,
    val liveContextCharCount: Int = 0,
    val restorableDraftText: String? = null,
    val connectionError: WebViewErrorState? = null
)

data class BrowserUiState(
    val tabOrder: List<String> = AiPreset.entries.map { "${it.id}-1" },
    val activeTabId: String = "chatgpt-1",
    val activeTopicId: String = "topic-a",
    val topics: List<TopicWorkspaceUiState> = listOf(
        TopicWorkspaceUiState(
            topicId = "topic-a",
            title = "Topic A",
            activeAccountSlotId = "chatgpt-1",
            lastChatUrl = AiPreset.CHATGPT.homeUrl
        )
    ),
    val activePoolTabIds: List<String> = listOf("chatgpt-1"),
    val evictedPoolCount: Int = 0,
    val layoutMode: NavigationLayoutMode = NavigationLayoutMode.BOTTOM_BAR,
    val isExtracting: Boolean = false,
    val isCompressing: Boolean = false,
    val compressionStatusMessage: String? = null,
    val isInjectingHandoff: Boolean = false,
    val injectionStatusMessage: String? = null,
    val isSettingsOpen: Boolean = false,
    val darkModeForWebsites: Boolean = true,
    val showAddAccountDialog: Boolean = false,
    val showNewTopicDialog: Boolean = false,
    val showSavedBriefsArchive: Boolean = false,
    val savedTranscriptCount: Int = 0,
    val savedTranscripts: List<ChatTranscriptEntity> = emptyList(),
    val quotaAlert: QuotaAlertState? = null,
    val longChatAlert: LongChatThresholdAlertState? = null,
    val quickSummaryDialog: QuickSummaryDialogState? = null,
    val summarizationError: SummarizationErrorState? = null,
    val latestHandoffReady: HandoffReadyEvent? = null,
    val showTargetPicker: Boolean = false,
    val activeHandoffBanner: ActiveHandoffBannerState? = null,
    val autoAttachRawMdOnFileChooser: Boolean = false,
    val hasPendingFileChooserPrompt: Boolean = false,
    val tabs: Map<String, TabUiState> = AiPreset.entries.associate { preset ->
        val slotId = "${preset.id}-1"
        slotId to TabUiState(
            tabId = slotId,
            preset = preset,
            customLabel = "${preset.label} #1"
        )
    }
) {
    val activeTab: TabUiState
        get() = tabs[activeTabId] ?: tabs.values.first()

    val activeTopic: TopicWorkspaceUiState
        get() = topics.firstOrNull { it.topicId == activeTopicId } ?: topics.first()

    val orderedTabs: List<TabUiState>
        get() = tabOrder.mapNotNull { tabs[it] }
}
