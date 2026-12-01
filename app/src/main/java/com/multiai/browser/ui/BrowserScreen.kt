@file:OptIn(ExperimentalMaterial3Api::class)

package com.multiai.browser.ui

import android.view.ViewGroup
import android.webkit.WebView
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.AttachFile
import androidx.compose.material.icons.rounded.CheckCircle
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material.icons.rounded.Description
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Restore
import androidx.compose.material.icons.rounded.Share
import androidx.compose.material.icons.rounded.Summarize
import androidx.compose.material.icons.rounded.SwapHoriz
import androidx.compose.material.icons.rounded.WarningAmber
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.multiai.browser.model.ActiveHandoffBannerState
import com.multiai.browser.model.AiPreset
import com.multiai.browser.model.HandoffReadyEvent
import com.multiai.browser.model.LongChatThresholdAlertState
import com.multiai.browser.model.NavigationLayoutMode
import com.multiai.browser.model.QuickSummaryDialogState
import com.multiai.browser.model.QuotaAlertState
import com.multiai.browser.model.TabUiState
import com.multiai.browser.model.formatCooldownRemaining
import com.multiai.browser.scraper.HandoffInjector
import com.multiai.browser.ui.components.BottomAiNavigationBar
import com.multiai.browser.ui.components.BrowserTopAddressBar
import com.multiai.browser.ui.components.PersistentWebViewHost
import com.multiai.browser.ui.components.TopAiTabSwitcher
import com.multiai.browser.ui.components.TopicSwitcherBar
import kotlinx.coroutines.delay

@Composable
fun BrowserScreen(
    viewModel: BrowserViewModel,
    modifier: Modifier = Modifier
) {
    val uiState by viewModel.uiState.collectAsState()
    val compressionSettings by viewModel.compressionSettings.collectAsState()
    val popupWebView by viewModel.popupWebView.collectAsState()
    val activeTab = uiState.activeTab
    val orderedTabs = uiState.orderedTabs
    val snackbarHostState = remember { SnackbarHostState() }
    var nowEpochMs by remember { mutableStateOf(System.currentTimeMillis()) }

    LaunchedEffect(Unit) {
        while (true) {
            delay(30_000L)
            nowEpochMs = System.currentTimeMillis()
        }
    }

    LaunchedEffect(viewModel) {
        viewModel.snackbarEvents.collect { message ->
            snackbarHostState.showSnackbar(message)
        }
    }

    if (uiState.isSettingsOpen) {
        SettingsScreen(
            currentSettings = compressionSettings,
            availableTabs = orderedTabs,
            darkModeForWebsites = uiState.darkModeForWebsites,
            onToggleDarkModeForWebsites = viewModel::setDarkModeForWebsites,
            scraperProfilesJson = viewModel.getEditableScraperProfilesJson(),
            onSaveScraperProfilesJson = viewModel::saveScraperProfilesJson,
            onResetScraperProfilesToDefaults = viewModel::resetScraperProfilesToDefaults,
            onSaveSettings = viewModel::saveCompressionSettings,
            onResetDefaults = viewModel::resetCompressionSettings,
            onNavigateBack = viewModel::closeSettings,
            onTestConnection = viewModel::testCompressionConnection,
            modifier = modifier
        )
        return
    }

    BackHandler(enabled = activeTab.canGoBack) {
        viewModel.goBackInActiveTab()
    }

    val isBusy = uiState.isExtracting || uiState.isCompressing || uiState.isInjectingHandoff
    val activeCooldownLabel = formatCooldownRemaining(activeTab.cooldownUntilEpochMs, nowEpochMs)
    val density = LocalDensity.current
    val isImeVisible = WindowInsets.ime.getBottom(density) > 0

    LaunchedEffect(isImeVisible, uiState.activeTabId) {
        if (isImeVisible) {
            delay(180L)
            viewModel.scrollActiveInputIntoView()
        }
    }

    Scaffold(
        modifier = modifier
            .fillMaxSize()
            .imePadding(),
        contentWindowInsets = if (isImeVisible) {
            WindowInsets(0, 0, 0, 0)
        } else {
            WindowInsets.navigationBars
        },
        snackbarHost = { SnackbarHost(hostState = snackbarHostState) },
        topBar = {
            Column(modifier = Modifier.fillMaxWidth()) {
                BrowserTopAddressBar(
                    activeTab = activeTab,
                    layoutMode = uiState.layoutMode,
                    isBusy = isBusy,
                    activeTabCooldownLabel = activeCooldownLabel,
                    onBack = viewModel::goBackInActiveTab,
                    onForward = viewModel::goForwardInActiveTab,
                    onReloadOrStop = viewModel::reloadOrStopActiveTab,
                    onResetHome = viewModel::resetActiveTabToPresetHome,
                    onToggleDesktopMode = viewModel::toggleDesktopModeActiveTab,
                    onToggleLayoutMode = viewModel::toggleNavigationLayout,
                    onOpenSettings = viewModel::openSettings,
                    onExtractAndTransfer = viewModel::extractAndTransferActiveTab,
                    onQuickSummary = viewModel::summarizeChatOnlyActiveTab,
                    onDownloadMarkdown = viewModel::downloadActiveTabAsMarkdown,
                    onOpenSavedBriefs = viewModel::openSavedBriefsArchive,
                    onCopyChatUrl = viewModel::copyActiveChatUrl,
                    onOpenExternalBrowser = viewModel::openActiveChatInExternalBrowser,
                    onToggleCooldown = {
                        if (activeCooldownLabel != null) {
                            viewModel.clearTabCooldown(activeTab.tabId)
                        } else {
                            viewModel.markActiveTabCooldownFiveHours()
                            nowEpochMs = System.currentTimeMillis()
                        }
                    }
                )
                TopicSwitcherBar(
                    topics = uiState.topics,
                    activeTopicId = uiState.activeTopicId,
                    activePoolSize = uiState.activePoolTabIds.size,
                    activeTabCooldownLabel = activeCooldownLabel,
                    liveContextCharCount = activeTab.liveContextCharCount,
                    onSelectTopic = viewModel::selectTopic,
                    onNewTopic = viewModel::openNewTopicDialog,
                    onMarkActiveCooldown = {
                        viewModel.markActiveTabCooldownFiveHours()
                        nowEpochMs = System.currentTimeMillis()
                    },
                    onClearActiveCooldown = {
                        viewModel.clearTabCooldown(activeTab.tabId)
                    }
                )
                if (uiState.layoutMode == NavigationLayoutMode.TOP_TABS) {
                    TopAiTabSwitcher(
                        tabs = orderedTabs,
                        activeTabId = uiState.activeTabId,
                        nowEpochMs = nowEpochMs,
                        onSelectTab = viewModel::selectTab,
                        onAddAccountTab = viewModel::openAddAccountDialog
                    )
                }
            }
        },
        bottomBar = {
            if (!isImeVisible && uiState.layoutMode == NavigationLayoutMode.BOTTOM_BAR) {
                BottomAiNavigationBar(
                    tabs = orderedTabs,
                    activeTabId = uiState.activeTabId,
                    nowEpochMs = nowEpochMs,
                    onSelectTab = viewModel::selectTab,
                    onAddAccountTab = viewModel::openAddAccountDialog
                )
            }
        }
    ) { innerPadding ->
        Box(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding)
        ) {
            PersistentWebViewHost(
                webViewPool = viewModel.webViewPool,
                activeTabId = uiState.activeTabId,
                initializedTabIds = uiState.tabs
                    .filterValues { it.isInitialized }
                    .keys,
                busySummarizingTabIds = uiState.tabs
                    .filterValues { it.isBusySummarizing }
                    .keys,
                connectionError = activeTab.connectionError,
                onRetryConnection = viewModel::retryActiveTabConnection,
                onResetHome = viewModel::resetActiveTabToPresetHome,
                modifier = Modifier.fillMaxSize()
            )

            val progressStatus = when {
                uiState.isCompressing -> uiState.compressionStatusMessage
                uiState.isInjectingHandoff -> uiState.injectionStatusMessage
                else -> null
            }

            if (!progressStatus.isNullOrBlank()) {
                Surface(
                    modifier = Modifier
                        .align(Alignment.TopCenter)
                        .padding(top = 12.dp, start = 16.dp, end = 16.dp),
                    shape = MaterialTheme.shapes.medium,
                    tonalElevation = 4.dp,
                    shadowElevation = 2.dp
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 16.dp, vertical = 10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(16.dp),
                            strokeWidth = 2.dp
                        )
                        Text(
                            text = progressStatus,
                            style = MaterialTheme.typography.labelMedium
                        )
                    }
                }
            }

            if (!isImeVisible) {
                uiState.activeHandoffBanner?.let { banner ->
                    HandoffReadyBanner(
                        banner = banner,
                        autoAttachEnabled = uiState.autoAttachRawMdOnFileChooser,
                        onToggleAutoAttach = viewModel::setAutoAttachRawMd,
                        onAttachRawBackup = viewModel::attachRawMdBackupFromBanner,
                        onCopyRawPath = viewModel::copyRawTranscriptPath,
                        onShareRawFile = viewModel::shareRawTranscriptFile,
                        onReinjectBrief = viewModel::reinjectActiveHandoffBrief,
                        onDismiss = viewModel::dismissHandoffBanner,
                        modifier = Modifier
                            .align(Alignment.BottomCenter)
                            .padding(horizontal = 12.dp, vertical = 84.dp)
                    )
                } ?: activeTab.restorableDraftText?.takeIf { it.isNotBlank() }?.let {
                    Surface(
                        modifier = Modifier
                            .align(Alignment.BottomCenter)
                            .padding(horizontal = 16.dp, vertical = 14.dp),
                        shape = MaterialTheme.shapes.extraLarge,
                        color = MaterialTheme.colorScheme.secondaryContainer,
                        tonalElevation = 4.dp,
                        shadowElevation = 3.dp
                    ) {
                        Row(
                            modifier = Modifier.padding(start = 12.dp, end = 4.dp, top = 4.dp, bottom = 4.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            TextButton(onClick = viewModel::restoreUnsentDraftActiveTab) {
                                Icon(
                                    imageVector = Icons.Rounded.Restore,
                                    contentDescription = null,
                                    modifier = Modifier.size(16.dp)
                                )
                                Spacer(modifier = Modifier.size(6.dp))
                                Text("Restore Unsent Draft")
                            }
                            IconButton(
                                onClick = viewModel::dismissUnsentDraftPill,
                                modifier = Modifier.size(32.dp)
                            ) {
                                Icon(
                                    imageVector = Icons.Rounded.Close,
                                    contentDescription = "Dismiss unsent draft",
                                    modifier = Modifier.size(16.dp)
                                )
                            }
                        }
                    }
                }
            }
        }
    }

    if (uiState.showAddAccountDialog) {
        AddAccountSlotDialog(
            existingTabs = orderedTabs,
            onCreateSlot = viewModel::addAccountSlot,
            onDismiss = viewModel::dismissAddAccountDialog
        )
    }

    if (uiState.showNewTopicDialog) {
        NewTopicWorkspaceDialog(
            existingTopicsCount = uiState.topics.size,
            availableTabs = orderedTabs,
            defaultSlotId = uiState.activeTabId,
            onCreateTopic = viewModel::createTopic,
            onDismiss = viewModel::dismissNewTopicDialog
        )
    }

    uiState.quotaAlert?.let { alert ->
        QuotaTransferBottomSheet(
            alert = alert,
            onContinueSameProvider = {
                viewModel.continueInNextSameProviderAccountOrPicker(alert.tabId)
            },
            onExtractAndTransferNow = viewModel::extractAndTransferFromQuotaAlert,
            onDismiss = viewModel::dismissQuotaAlert
        )
    }

    uiState.longChatAlert?.let { alert ->
        LongChatThresholdBottomSheet(
            alert = alert,
            onContinueSameProvider = {
                viewModel.continueInNextSameProviderAccountOrPicker(alert.tabId)
            },
            onSummarizeOnly = viewModel::summarizeFromLongChatAlert,
            onExtractAndTransfer = viewModel::extractAndTransferFromLongChatAlert,
            onDismiss = viewModel::dismissLongChatAlert
        )
    }

    if (uiState.showSavedBriefsArchive) {
        SavedBriefsArchiveDialog(
            transcripts = uiState.savedTranscripts,
            topics = uiState.topics,
            activeTopicId = uiState.activeTopicId,
            onReinject = viewModel::reinjectSavedTranscriptIntoActiveTab,
            onCopyBrief = viewModel::copySavedBrief,
            onExportOrShare = viewModel::exportOrShareSavedTranscript,
            onDismiss = viewModel::dismissSavedBriefsArchive
        )
    }

    uiState.quickSummaryDialog?.let { summaryDialog ->
        QuickSummaryDialog(
            state = summaryDialog,
            onCopySummary = viewModel::copyQuickSummaryToClipboard,
            onDismiss = viewModel::dismissQuickSummaryDialog
        )
    }

    uiState.summarizationError?.let { err ->
        AlertDialog(
            onDismissRequest = viewModel::dismissSummarizationError,
            icon = {
                Icon(
                    imageVector = Icons.Rounded.WarningAmber,
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.error
                )
            },
            title = { Text(err.title) },
            text = { Text(err.message) },
            confirmButton = {
                if (err.canOpenSettings) {
                    Button(
                        onClick = {
                            viewModel.dismissSummarizationError()
                            viewModel.openSettings()
                        }
                    ) {
                        Text("Open Settings")
                    }
                } else {
                    Button(onClick = viewModel::dismissSummarizationError) {
                        Text("OK")
                    }
                }
            },
            dismissButton = {
                TextButton(onClick = viewModel::dismissSummarizationError) {
                    Text("Dismiss")
                }
            }
        )
    }

    if (uiState.showTargetPicker) {
        uiState.latestHandoffReady?.let { handoff ->
            TargetAiTransferBottomSheet(
                handoff = handoff,
                availableTabs = orderedTabs.filter { it.tabId != handoff.sourceTabId },
                onSelectTarget = viewModel::transferHandoffToTarget,
                onDownloadMarkdown = { viewModel.downloadHandoffMarkdown(handoff) },
                onAddAccountInstead = {
                    viewModel.dismissTargetPicker()
                    viewModel.openAddAccountDialog()
                },
                onDismiss = viewModel::dismissTargetPicker
            )
        }
    }

    if (uiState.hasPendingFileChooserPrompt) {
        val banner = uiState.activeHandoffBanner
        AlertDialog(
            onDismissRequest = {
                viewModel.resolvePendingFileChooser(PendingFileChooserAction.CANCEL)
            },
            icon = {
                Icon(
                    imageVector = Icons.Rounded.AttachFile,
                    contentDescription = null
                )
            },
            title = { Text("Attach Raw Transcript (.md)?") },
            text = {
                Text(
                    text = if (banner != null) {
                        "Supply ${banner.rawFileName} via FileProvider directly to this AI upload field, or browse device files."
                    } else {
                        "Choose a file from device storage."
                    }
                )
            },
            confirmButton = {
                Button(
                    onClick = {
                        viewModel.resolvePendingFileChooser(PendingFileChooserAction.ATTACH_RAW_MD)
                    }
                ) {
                    Text("Attach Raw Transcript (.md)")
                }
            },
            dismissButton = {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    TextButton(
                        onClick = {
                            viewModel.resolvePendingFileChooser(PendingFileChooserAction.CANCEL)
                        }
                    ) {
                        Text("Cancel")
                    }
                    OutlinedButton(
                        onClick = {
                            viewModel.resolvePendingFileChooser(PendingFileChooserAction.CHOOSE_OTHER_FILE)
                        }
                    ) {
                        Text("Browse Files")
                    }
                }
            }
        )
    }

    popupWebView?.let { popup ->
        OAuthPopupDialog(
            popupWebView = popup,
            onDismiss = viewModel::dismissPopupWebView
        )
    }
}

@Composable
private fun AddAccountSlotDialog(
    existingTabs: List<TabUiState>,
    onCreateSlot: (AiPreset, String) -> Unit,
    onDismiss: () -> Unit
) {
    var selectedPreset by remember { mutableStateOf(AiPreset.CLAUDE) }
    val suggestedNumber = existingTabs.count { it.preset == selectedPreset } + 1
    var customLabel by remember(selectedPreset) {
        mutableStateOf("${selectedPreset.label} #$suggestedNumber")
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        icon = {
            Icon(
                imageVector = Icons.Rounded.Add,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.primary
            )
        },
        title = { Text("Add Isolated Account Tab") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(
                    text = "Create an isolated cookie-partitioned slot so multiple accounts on the same AI provider stay logged in simultaneously.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    AiPreset.entries.forEach { preset ->
                        FilterChip(
                            selected = selectedPreset == preset,
                            onClick = { selectedPreset = preset },
                            label = { Text(preset.label) }
                        )
                    }
                }

                OutlinedTextField(
                    value = customLabel,
                    onValueChange = { customLabel = it },
                    label = { Text("Account Label") },
                    placeholder = { Text("${selectedPreset.label} #$suggestedNumber (Work)") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )
            }
        },
        confirmButton = {
            Button(
                onClick = { onCreateSlot(selectedPreset, customLabel) }
            ) {
                Text("Add Account Tab")
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text("Cancel")
            }
        }
    )
}

@Composable
private fun NewTopicWorkspaceDialog(
    existingTopicsCount: Int,
    availableTabs: List<TabUiState>,
    defaultSlotId: String,
    onCreateTopic: (String, String) -> Unit,
    onDismiss: () -> Unit
) {
    val suggestedTitle = "Topic ${('A' + existingTopicsCount)}"
    var topicTitle by remember { mutableStateOf(suggestedTitle) }
    var selectedSlotId by remember { mutableStateOf(defaultSlotId) }

    AlertDialog(
        onDismissRequest = onDismiss,
        icon = {
            Icon(
                imageVector = Icons.Rounded.Add,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.primary
            )
        },
        title = { Text("New Topic Workspace") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(
                    text = "Topics track their own active account slot, chat URL, hop count, and latest handoff brief independently of tabs.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )

                OutlinedTextField(
                    value = topicTitle,
                    onValueChange = { topicTitle = it },
                    label = { Text("Topic Title") },
                    placeholder = { Text(suggestedTitle) },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )

                Text(
                    text = "Initial Account Slot",
                    style = MaterialTheme.typography.labelMedium
                )
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    availableTabs.forEach { tab ->
                        FilterChip(
                            selected = selectedSlotId == tab.tabId,
                            onClick = { selectedSlotId = tab.tabId },
                            label = { Text(tab.customLabel, maxLines = 1) }
                        )
                    }
                }
            }
        },
        confirmButton = {
            Button(onClick = { onCreateTopic(topicTitle, selectedSlotId) }) {
                Text("Create Topic")
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text("Cancel")
            }
        }
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun TargetAiTransferBottomSheet(
    handoff: HandoffReadyEvent,
    availableTabs: List<TabUiState>,
    onSelectTarget: (String, Boolean, Boolean) -> Unit,
    onDownloadMarkdown: () -> Unit,
    onAddAccountInstead: () -> Unit,
    onDismiss: () -> Unit
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    var startFreshChat by remember { mutableStateOf(true) }
    val hasStrictQuotaTarget = remember(availableTabs) {
        availableTabs.any { it.preset.isStrictQuota }
    }
    var attachRawMd by remember(handoff.transcriptId, hasStrictQuotaTarget) {
        mutableStateOf(
            HandoffInjector.shouldDefaultAttachRawMd(
                rawTranscriptCharCount = handoff.rawTranscriptCharCount,
                isStrictQuotaTarget = hasStrictQuotaTarget
            )
        )
    }
    var showBriefPreview by remember { mutableStateOf(false) }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 24.dp)
                .padding(bottom = 28.dp)
                .verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Icon(
                    imageVector = Icons.Rounded.SwapHoriz,
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.primary
                )
                Text(
                    text = "Transfer to Target AI · Hop #${handoff.hopNumber}",
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.SemiBold
                )
            }

            Text(
                text = "Compressed ${handoff.sourceProviderLabel} (${handoff.chunkCount} chunk(s), ${handoff.rawTranscriptCharCount} raw chars, Chain ${handoff.chainId}). Select any other account slot to inject the Self-Sufficient State Snapshot.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )

            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Text(
                    text = "Start fresh chat URL on target account",
                    style = MaterialTheme.typography.bodyMedium
                )
                Switch(
                    checked = startFreshChat,
                    onCheckedChange = { startFreshChat = it }
                )
            }

            Surface(
                shape = MaterialTheme.shapes.small,
                tonalElevation = 1.dp,
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(
                    modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp),
                    verticalArrangement = Arrangement.spacedBy(4.dp)
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.SpaceBetween
                    ) {
                        Text(
                            text = "Attach Raw .md File (Uses More Quota)",
                            style = MaterialTheme.typography.bodyMedium,
                            fontWeight = FontWeight.Medium,
                            modifier = Modifier.weight(1f)
                        )
                        Switch(
                            checked = attachRawMd,
                            onCheckedChange = { attachRawMd = it }
                        )
                    }
                    Text(
                        text = when {
                            handoff.rawTranscriptCharCount >= HandoffInjector.RAW_MD_AUTO_SUGGEST_CHAR_LIMIT ->
                                "Brief-Only Mode recommended (~10% tokens). Raw .md is ${handoff.rawTranscriptCharCount} chars (>=12,000) and stays saved in Room DB."
                            hasStrictQuotaTarget ->
                                "Defaults OFF (Brief-Only Mode) for strict-quota targets like Claude. Auto-suggests ON only under 12,000 chars for standard-quota targets."
                            else ->
                                "Auto-suggested ON because raw .md is under 12,000 chars (${handoff.rawTranscriptCharCount} chars)."
                        },
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }

            OutlinedButton(
                onClick = { showBriefPreview = !showBriefPreview },
                modifier = Modifier.fillMaxWidth()
            ) {
                Text(if (showBriefPreview) "Hide Compressed Brief" else "Preview Compressed Brief")
            }

            if (showBriefPreview) {
                Surface(
                    shape = MaterialTheme.shapes.small,
                    tonalElevation = 2.dp,
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(max = 180.dp)
                ) {
                    Text(
                        text = handoff.handoffBriefContent,
                        style = MaterialTheme.typography.bodySmall.copy(
                            fontFamily = FontFamily.Monospace
                        ),
                        modifier = Modifier
                            .verticalScroll(rememberScrollState())
                            .padding(12.dp)
                    )
                }
            }

            HorizontalDivider()

            availableTabs.forEach { targetTab ->
                val cooldown = formatCooldownRemaining(targetTab.cooldownUntilEpochMs)
                Button(
                    onClick = {
                        onSelectTarget(targetTab.tabId, startFreshChat, attachRawMd)
                    },
                    modifier = Modifier.fillMaxWidth()
                ) {
                    val baseText = if (attachRawMd) {
                        "Inject Brief + Raw .md into ${targetTab.customLabel}"
                    } else {
                        "Inject Brief-Only into ${targetTab.customLabel}"
                    }
                    Text(
                        text = if (cooldown != null) "$baseText (Cooldown $cooldown)" else baseText
                    )
                }
            }

            OutlinedButton(
                onClick = onDownloadMarkdown,
                modifier = Modifier.fillMaxWidth()
            ) {
                Icon(
                    imageVector = Icons.Rounded.Description,
                    contentDescription = null,
                    modifier = Modifier.size(16.dp)
                )
                Spacer(modifier = Modifier.size(6.dp))
                Text("Download Markdown (.md)")
            }

            OutlinedButton(
                onClick = onAddAccountInstead,
                modifier = Modifier.fillMaxWidth()
            ) {
                Icon(
                    imageVector = Icons.Rounded.Add,
                    contentDescription = null,
                    modifier = Modifier.size(16.dp)
                )
                Spacer(modifier = Modifier.size(6.dp))
                Text("Add New Account Slot")
            }
        }
    }
}

@Composable
private fun HandoffReadyBanner(
    banner: ActiveHandoffBannerState,
    autoAttachEnabled: Boolean,
    onToggleAutoAttach: (Boolean) -> Unit,
    onAttachRawBackup: () -> Unit,
    onCopyRawPath: () -> Unit,
    onShareRawFile: () -> Unit,
    onReinjectBrief: () -> Unit,
    onDismiss: () -> Unit,
    modifier: Modifier = Modifier
) {
    Surface(
        modifier = modifier.fillMaxWidth(),
        shape = MaterialTheme.shapes.large,
        tonalElevation = 6.dp,
        shadowElevation = 4.dp
    ) {
        Column(
            modifier = Modifier.padding(14.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier.weight(1f)
                ) {
                    Icon(
                        imageVector = Icons.Rounded.CheckCircle,
                        contentDescription = null,
                        tint = MaterialTheme.colorScheme.primary
                    )
                    Column {
                        Text(
                            text = "Handoff Ready · ${banner.targetProviderLabel} (Hop #${banner.event.hopNumber + 1} armed)",
                            style = MaterialTheme.typography.labelLarge,
                            fontWeight = FontWeight.SemiBold
                        )
                        Text(
                            text = if (banner.attachRawMdMode) {
                                "Attach ${banner.rawFileName} before sending"
                            } else {
                                "Brief-Only Mode (~10% tokens) · ${banner.rawFileName} saved in Room DB"
                            },
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }
                IconButton(onClick = onDismiss) {
                    Icon(
                        imageVector = Icons.Rounded.Close,
                        contentDescription = "Dismiss handoff banner"
                    )
                }
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween
            ) {
                Text(
                    text = "Auto-attach raw .md on file picker",
                    style = MaterialTheme.typography.labelMedium
                )
                Switch(
                    checked = autoAttachEnabled,
                    onCheckedChange = onToggleAutoAttach
                )
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                OutlinedButton(
                    onClick = onCopyRawPath,
                    modifier = Modifier.weight(1f)
                ) {
                    Icon(
                        imageVector = Icons.Rounded.ContentCopy,
                        contentDescription = null,
                        modifier = Modifier.size(14.dp)
                    )
                    Spacer(modifier = Modifier.size(4.dp))
                    Text("Copy Raw .md Path", maxLines = 1)
                }
                OutlinedButton(
                    onClick = onShareRawFile,
                    modifier = Modifier.weight(1f)
                ) {
                    Icon(
                        imageVector = Icons.Rounded.Share,
                        contentDescription = null,
                        modifier = Modifier.size(14.dp)
                    )
                    Spacer(modifier = Modifier.size(4.dp))
                    Text("Share .md File", maxLines = 1)
                }
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                OutlinedButton(
                    onClick = onAttachRawBackup,
                    modifier = Modifier.weight(1f)
                ) {
                    Icon(
                        imageVector = Icons.Rounded.AttachFile,
                        contentDescription = null,
                        modifier = Modifier.size(16.dp)
                    )
                    Spacer(modifier = Modifier.size(4.dp))
                    Text("Attach Raw .md Backup", maxLines = 1)
                }
                Button(
                    onClick = onReinjectBrief,
                    modifier = Modifier.weight(1f)
                ) {
                    Icon(
                        imageVector = Icons.Rounded.Refresh,
                        contentDescription = null,
                        modifier = Modifier.size(16.dp)
                    )
                    Spacer(modifier = Modifier.size(4.dp))
                    Text("Re-inject Brief", maxLines = 1)
                }
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun QuotaTransferBottomSheet(
    alert: QuotaAlertState,
    onContinueSameProvider: () -> Unit,
    onExtractAndTransferNow: () -> Unit,
    onDismiss: () -> Unit
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val baseProvider = alert.providerLabel.substringBefore(" #").trim().ifBlank { alert.providerId }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 24.dp)
                .padding(bottom = 28.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp)
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Icon(
                    imageVector = Icons.Rounded.WarningAmber,
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.error
                )
                Text(
                    text = "Rate Limit Detected",
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.SemiBold
                )
            }

            Text(
                text = "Quota limit reached on ${alert.providerLabel}. Extract, compress, and continue on another account?",
                style = MaterialTheme.typography.bodyLarge
            )

            Text(
                text = "Detected trigger: ${alert.reason}",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )

            Button(
                onClick = onContinueSameProvider,
                modifier = Modifier.fillMaxWidth()
            ) {
                Text("Continue in Next $baseProvider Account")
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                OutlinedButton(
                    onClick = onDismiss,
                    modifier = Modifier.weight(1f)
                ) {
                    Text("Dismiss")
                }
                OutlinedButton(
                    onClick = onExtractAndTransferNow,
                    modifier = Modifier.weight(1.4f)
                ) {
                    Text("Choose Another AI")
                }
            }
        }
    }
}

@Composable
private fun QuickSummaryDialog(
    state: QuickSummaryDialogState,
    onCopySummary: () -> Unit,
    onDismiss: () -> Unit
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        icon = {
            Icon(
                imageVector = Icons.Rounded.Summarize,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.primary
            )
        },
        title = {
            Text(
                text = "Quick Summary · ${state.providerLabel}",
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.SemiBold
            )
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    text = "Saved 5-section Zero-Information-Loss summary (${state.chunkCount} chunk(s), Hop #${state.hopNumber}) to Room DB.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )
                Surface(
                    shape = MaterialTheme.shapes.small,
                    tonalElevation = 2.dp,
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(max = 320.dp)
                ) {
                    Text(
                        text = state.summaryText,
                        style = MaterialTheme.typography.bodySmall.copy(
                            fontFamily = FontFamily.Monospace
                        ),
                        modifier = Modifier
                            .verticalScroll(rememberScrollState())
                            .padding(12.dp)
                    )
                }
            }
        },
        confirmButton = {
            Button(onClick = onCopySummary) {
                Icon(
                    imageVector = Icons.Rounded.ContentCopy,
                    contentDescription = null,
                    modifier = Modifier.size(16.dp)
                )
                Spacer(modifier = Modifier.size(6.dp))
                Text("Copy Summary")
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) {
                Text("Close")
            }
        }
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun LongChatThresholdBottomSheet(
    alert: LongChatThresholdAlertState,
    onContinueSameProvider: () -> Unit,
    onSummarizeOnly: () -> Unit,
    onExtractAndTransfer: () -> Unit,
    onDismiss: () -> Unit
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val baseProvider = alert.providerLabel.substringBefore(" #").trim().ifBlank { alert.providerId }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 24.dp)
                .padding(bottom = 28.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                Icon(
                    imageVector = Icons.Rounded.Summarize,
                    contentDescription = null,
                    tint = MaterialTheme.colorScheme.primary
                )
                Text(
                    text = "Long Chat Threshold Reached",
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.SemiBold
                )
            }

            Text(
                text = "Scraped ${alert.charCount} characters on ${alert.providerLabel} (threshold: ${alert.thresholdChars}). Summarize or compress this conversation before hitting a web quota limit?",
                style = MaterialTheme.typography.bodyMedium
            )

            Button(
                onClick = onContinueSameProvider,
                modifier = Modifier.fillMaxWidth()
            ) {
                Text("Continue in Next $baseProvider Account")
            }

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                OutlinedButton(
                    onClick = onSummarizeOnly,
                    modifier = Modifier.weight(1f)
                ) {
                    Text("Summarize Chat Only", maxLines = 1)
                }
                OutlinedButton(
                    onClick = onExtractAndTransfer,
                    modifier = Modifier.weight(1f)
                ) {
                    Text("Choose Another AI", maxLines = 1)
                }
            }

            TextButton(
                onClick = onDismiss,
                modifier = Modifier.align(Alignment.End)
            ) {
                Text("Dismiss")
            }
        }
    }
}

@Composable
private fun SavedBriefsArchiveDialog(
    transcripts: List<com.multiai.browser.data.local.ChatTranscriptEntity>,
    topics: List<com.multiai.browser.model.TopicWorkspaceUiState>,
    activeTopicId: String,
    onReinject: (com.multiai.browser.data.local.ChatTranscriptEntity) -> Unit,
    onCopyBrief: (com.multiai.browser.data.local.ChatTranscriptEntity) -> Unit,
    onExportOrShare: (com.multiai.browser.data.local.ChatTranscriptEntity) -> Unit,
    onDismiss: () -> Unit
) {
    var selectedTopicFilter by remember { mutableStateOf<String?>("ALL") }
    val activeTopicChainId = topics.firstOrNull { it.topicId == activeTopicId }?.activeChainId
    val filteredTranscripts = remember(transcripts, topics, selectedTopicFilter, activeTopicChainId) {
        if (selectedTopicFilter == null || selectedTopicFilter == "ALL") {
            transcripts
        } else {
            val selectedTopic = topics.firstOrNull { it.topicId == selectedTopicFilter }
            val chainId = selectedTopic?.activeChainId
            if (chainId.isNullOrBlank()) emptyList() else transcripts.filter { it.chainId == chainId }
        }
    }
    val formatter = remember {
        java.text.SimpleDateFormat("MMM d, HH:mm", java.util.Locale.getDefault())
    }

    AlertDialog(
        onDismissRequest = onDismiss,
        icon = {
            Icon(
                imageVector = Icons.Rounded.Description,
                contentDescription = null,
                tint = MaterialTheme.colorScheme.primary
            )
        },
        title = { Text("Saved Briefs & History (${filteredTranscripts.size})") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    FilterChip(
                        selected = selectedTopicFilter == "ALL",
                        onClick = { selectedTopicFilter = "ALL" },
                        label = { Text("All Topics") }
                    )
                    topics.take(3).forEach { topic ->
                        FilterChip(
                            selected = selectedTopicFilter == topic.topicId,
                            onClick = { selectedTopicFilter = topic.topicId },
                            label = { Text(topic.title, maxLines = 1) }
                        )
                    }
                }

                if (filteredTranscripts.isEmpty()) {
                    Text(
                        text = "No saved briefs or transcripts match this topic yet. Extract or summarize any conversation to save it offline.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                } else {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .heightIn(max = 360.dp)
                            .verticalScroll(rememberScrollState()),
                        verticalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        filteredTranscripts.forEach { entry ->
                            Surface(
                                shape = MaterialTheme.shapes.small,
                                tonalElevation = 2.dp,
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Column(
                                    modifier = Modifier.padding(10.dp),
                                    verticalArrangement = Arrangement.spacedBy(6.dp)
                                ) {
                                    Text(
                                        text = "${entry.providerLabel} · Hop #${entry.hopNumber}",
                                        style = MaterialTheme.typography.labelLarge,
                                        fontWeight = FontWeight.SemiBold
                                    )
                                    Text(
                                        text = "${formatter.format(java.util.Date(entry.createdAtEpochMs))} · ${entry.markdownContent.length} chars · ${entry.messageCount} msgs",
                                        style = MaterialTheme.typography.bodySmall,
                                        color = MaterialTheme.colorScheme.onSurfaceVariant
                                    )
                                    Row(
                                        modifier = Modifier.fillMaxWidth(),
                                        horizontalArrangement = Arrangement.spacedBy(6.dp)
                                    ) {
                                        Button(
                                            onClick = { onReinject(entry) },
                                            modifier = Modifier.weight(1f)
                                        ) {
                                            Text("Re-inject", maxLines = 1)
                                        }
                                        OutlinedButton(
                                            onClick = { onCopyBrief(entry) },
                                            modifier = Modifier.weight(1f)
                                        ) {
                                            Text("Copy Brief", maxLines = 1)
                                        }
                                        OutlinedButton(
                                            onClick = { onExportOrShare(entry) },
                                            modifier = Modifier.weight(1f)
                                        ) {
                                            Text("Export .md", maxLines = 1)
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        },
        confirmButton = {
            TextButton(onClick = onDismiss) {
                Text("Close")
            }
        }
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun OAuthPopupDialog(
    popupWebView: WebView,
    onDismiss: () -> Unit
) {
    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false)
    ) {
        Surface(
            modifier = Modifier.fillMaxSize(),
            color = MaterialTheme.colorScheme.background
        ) {
            Column(modifier = Modifier.fillMaxSize()) {
                TopAppBar(
                    title = { Text("Sign in") },
                    navigationIcon = {
                        IconButton(onClick = onDismiss) {
                            Icon(
                                imageVector = Icons.Rounded.Close,
                                contentDescription = "Close sign-in window"
                            )
                        }
                    }
                )
                AndroidView(
                    modifier = Modifier.fillMaxSize(),
                    factory = {
                        popupWebView.apply {
                            (parent as? ViewGroup)?.removeView(this)
                        }
                    }
                )
            }
        }
    }
}
