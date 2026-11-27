@file:OptIn(ExperimentalMaterial3Api::class)

package com.multiai.browser.ui.components

import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.automirrored.rounded.ArrowForward
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.AutoAwesome
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material.icons.rounded.ContentCopy
import androidx.compose.material.icons.rounded.Description
import androidx.compose.material.icons.rounded.DesktopWindows
import androidx.compose.material.icons.rounded.History
import androidx.compose.material.icons.rounded.Home
import androidx.compose.material.icons.rounded.Lock
import androidx.compose.material.icons.rounded.MoreVert
import androidx.compose.material.icons.rounded.OpenInBrowser
import androidx.compose.material.icons.rounded.Psychology
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.Schedule
import androidx.compose.material.icons.rounded.Search
import androidx.compose.material.icons.rounded.Settings
import androidx.compose.material.icons.rounded.SmartToy
import androidx.compose.material.icons.rounded.Smartphone
import androidx.compose.material.icons.rounded.Summarize
import androidx.compose.material.icons.rounded.SwapHoriz
import androidx.compose.material.icons.rounded.SwapVert
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilledTonalIconButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.PrimaryScrollableTabRow
import androidx.compose.material3.Surface
import androidx.compose.material3.Tab
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.multiai.browser.model.AiPreset
import com.multiai.browser.model.NavigationLayoutMode
import com.multiai.browser.model.TabUiState
import com.multiai.browser.model.TopicWorkspaceUiState
import com.multiai.browser.model.formatCooldownRemaining
import java.net.URI

@Composable
fun BrowserTopAddressBar(
    activeTab: TabUiState,
    layoutMode: NavigationLayoutMode,
    isBusy: Boolean = false,
    activeTabCooldownLabel: String? = null,
    onBack: () -> Unit,
    onForward: () -> Unit,
    onReloadOrStop: () -> Unit,
    onResetHome: () -> Unit,
    onToggleDesktopMode: () -> Unit,
    onToggleLayoutMode: () -> Unit,
    onOpenSettings: () -> Unit,
    onExtractAndTransfer: () -> Unit = {},
    onQuickSummary: () -> Unit = {},
    onOpenSavedBriefs: () -> Unit = {},
    onDownloadMarkdown: () -> Unit = {},
    onCopyChatUrl: () -> Unit = {},
    onOpenExternalBrowser: () -> Unit = {},
    onToggleCooldown: () -> Unit = {},
    modifier: Modifier = Modifier
) {
    var isOverflowMenuExpanded by remember { mutableStateOf(false) }
    Surface(
        modifier = modifier.fillMaxWidth(),
        color = MaterialTheme.colorScheme.surface
    ) {
        Column(modifier = Modifier.statusBarsPadding()) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(52.dp)
                    .padding(horizontal = 4.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                IconButton(
                    onClick = onBack,
                    enabled = activeTab.canGoBack
                ) {
                    Icon(
                        imageVector = Icons.AutoMirrored.Rounded.ArrowBack,
                        contentDescription = "Back"
                    )
                }

                IconButton(
                    onClick = onForward,
                    enabled = activeTab.canGoForward
                ) {
                    Icon(
                        imageVector = Icons.AutoMirrored.Rounded.ArrowForward,
                        contentDescription = "Forward"
                    )
                }

                Row(
                    modifier = Modifier
                        .weight(1f)
                        .padding(horizontal = 4.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Icon(
                        imageVector = Icons.Rounded.Lock,
                        contentDescription = "HTTPS",
                        modifier = Modifier.size(14.dp),
                        tint = MaterialTheme.colorScheme.primary
                    )
                    Spacer(modifier = Modifier.width(6.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = if (activeTab.nextHopNumber > 1) {
                                "${activeTab.customLabel} · Hop #${activeTab.nextHopNumber}"
                            } else {
                                activeTab.customLabel
                            },
                            style = MaterialTheme.typography.labelLarge,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        Text(
                            text = "${extractHost(activeTab.currentUrl)} · ${if (activeTab.isDesktopMode) "Desktop" else "Mobile"}",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }

                IconButton(onClick = onToggleDesktopMode) {
                    Icon(
                        imageVector = if (activeTab.isDesktopMode) {
                            Icons.Rounded.DesktopWindows
                        } else {
                            Icons.Rounded.Smartphone
                        },
                        contentDescription = if (activeTab.isDesktopMode) {
                            "Switch to Mobile User-Agent"
                        } else {
                            "Switch to Desktop User-Agent"
                        },
                        tint = if (activeTab.isDesktopMode) {
                            MaterialTheme.colorScheme.primary
                        } else {
                            MaterialTheme.colorScheme.onSurface
                        }
                    )
                }

                IconButton(onClick = onReloadOrStop) {
                    Icon(
                        imageVector = if (activeTab.isLoading) Icons.Rounded.Close else Icons.Rounded.Refresh,
                        contentDescription = if (activeTab.isLoading) "Stop loading" else "Reload"
                    )
                }

                IconButton(onClick = onResetHome) {
                    Icon(
                        imageVector = Icons.Rounded.Home,
                        contentDescription = "Reset tab to preset home"
                    )
                }

                IconButton(onClick = onToggleLayoutMode) {
                    Icon(
                        imageVector = Icons.Rounded.SwapVert,
                        contentDescription = if (layoutMode == NavigationLayoutMode.BOTTOM_BAR) {
                            "Switch to top tab bar"
                        } else {
                            "Switch to bottom navigation bar"
                        }
                    )
                }

                IconButton(onClick = onOpenSettings) {
                    Icon(
                        imageVector = Icons.Rounded.Settings,
                        contentDescription = "Compression settings"
                    )
                }

                Box {
                    IconButton(onClick = { isOverflowMenuExpanded = true }) {
                        if (isBusy) {
                            CircularProgressIndicator(
                                modifier = Modifier.size(18.dp),
                                strokeWidth = 2.dp
                            )
                        } else {
                            Icon(
                                imageVector = Icons.Rounded.MoreVert,
                                contentDescription = "More chat actions"
                            )
                        }
                    }

                    DropdownMenu(
                        expanded = isOverflowMenuExpanded,
                        onDismissRequest = { isOverflowMenuExpanded = false }
                    ) {
                        DropdownMenuItem(
                            enabled = !isBusy,
                            leadingIcon = {
                                Icon(
                                    imageVector = Icons.Rounded.SwapHoriz,
                                    contentDescription = null
                                )
                            },
                            text = { Text("Extract & Transfer to Another AI") },
                            onClick = {
                                isOverflowMenuExpanded = false
                                onExtractAndTransfer()
                            }
                        )
                        DropdownMenuItem(
                            enabled = !isBusy,
                            leadingIcon = {
                                Icon(
                                    imageVector = Icons.Rounded.Summarize,
                                    contentDescription = null
                                )
                            },
                            text = { Text("Quick Summary (Current Chat)") },
                            onClick = {
                                isOverflowMenuExpanded = false
                                onQuickSummary()
                            }
                        )
                        DropdownMenuItem(
                            leadingIcon = {
                                Icon(
                                    imageVector = Icons.Rounded.History,
                                    contentDescription = null
                                )
                            },
                            text = { Text("Saved Briefs & History") },
                            onClick = {
                                isOverflowMenuExpanded = false
                                onOpenSavedBriefs()
                            }
                        )
                        DropdownMenuItem(
                            enabled = !isBusy,
                            leadingIcon = {
                                Icon(
                                    imageVector = Icons.Rounded.Description,
                                    contentDescription = null
                                )
                            },
                            text = { Text("Download Chat as Markdown (.md)") },
                            onClick = {
                                isOverflowMenuExpanded = false
                                onDownloadMarkdown()
                            }
                        )
                        DropdownMenuItem(
                            leadingIcon = {
                                Icon(
                                    imageVector = Icons.Rounded.ContentCopy,
                                    contentDescription = null
                                )
                            },
                            text = { Text("Copy Chat URL") },
                            onClick = {
                                isOverflowMenuExpanded = false
                                onCopyChatUrl()
                            }
                        )
                        DropdownMenuItem(
                            leadingIcon = {
                                Icon(
                                    imageVector = Icons.Rounded.OpenInBrowser,
                                    contentDescription = null
                                )
                            },
                            text = { Text("Open in External Browser") },
                            onClick = {
                                isOverflowMenuExpanded = false
                                onOpenExternalBrowser()
                            }
                        )
                        DropdownMenuItem(
                            leadingIcon = {
                                Icon(
                                    imageVector = Icons.Rounded.Schedule,
                                    contentDescription = null,
                                    tint = if (activeTabCooldownLabel != null) {
                                        MaterialTheme.colorScheme.error
                                    } else {
                                        MaterialTheme.colorScheme.onSurfaceVariant
                                    }
                                )
                            },
                            text = {
                                Text(
                                    if (activeTabCooldownLabel != null) {
                                        "Mark Account Cooldown (5h) · Active ($activeTabCooldownLabel)"
                                    } else {
                                        "Mark Account Cooldown (5h)"
                                    }
                                )
                            },
                            onClick = {
                                isOverflowMenuExpanded = false
                                onToggleCooldown()
                            }
                        )
                    }
                }
            }

            if (activeTab.isLoading && activeTab.progress in 1..99) {
                LinearProgressIndicator(
                    progress = { activeTab.progress / 100f },
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(2.dp)
                )
            } else {
                HorizontalDivider(thickness = 0.5.dp)
            }
        }
    }
}

@Composable
fun TopicSwitcherBar(
    topics: List<TopicWorkspaceUiState>,
    activeTopicId: String,
    activePoolSize: Int,
    activeTabCooldownLabel: String? = null,
    liveContextCharCount: Int = 0,
    longChatThresholdChars: Int = 25_000,
    onSelectTopic: (String) -> Unit,
    onNewTopic: () -> Unit,
    onMarkActiveCooldown: () -> Unit = {},
    onClearActiveCooldown: () -> Unit = {},
    modifier: Modifier = Modifier
) {
    Surface(
        modifier = modifier.fillMaxWidth(),
        color = MaterialTheme.colorScheme.surfaceContainerLow
    ) {
        Column {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState())
                    .padding(horizontal = 10.dp, vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                topics.forEach { topic ->
                    val selected = topic.topicId == activeTopicId
                    FilterChip(
                        selected = selected,
                        onClick = { onSelectTopic(topic.topicId) },
                        label = {
                            Text(
                                text = if (topic.hopCount > 1) {
                                    "${topic.title} · H${topic.hopCount}"
                                } else {
                                    topic.title
                                },
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                    )
                }

                TextButton(
                    onClick = onNewTopic,
                    modifier = Modifier.padding(end = 2.dp)
                ) {
                    Icon(
                        imageVector = Icons.Rounded.Add,
                        contentDescription = null,
                        modifier = Modifier.size(16.dp)
                    )
                    Spacer(modifier = Modifier.width(2.dp))
                    Text("New Topic", maxLines = 1)
                }

                TextButton(
                    onClick = if (activeTabCooldownLabel != null) onClearActiveCooldown else onMarkActiveCooldown
                ) {
                    Icon(
                        imageVector = Icons.Rounded.Schedule,
                        contentDescription = null,
                        modifier = Modifier.size(15.dp),
                        tint = if (activeTabCooldownLabel != null) {
                            MaterialTheme.colorScheme.error
                        } else {
                            MaterialTheme.colorScheme.onSurfaceVariant
                        }
                    )
                    Spacer(modifier = Modifier.width(3.dp))
                    Text(
                        text = if (activeTabCooldownLabel != null) {
                            "Cooldown $activeTabCooldownLabel (Clear)"
                        } else {
                            "Mark Cooldown (5h)"
                        },
                        maxLines = 1,
                        style = MaterialTheme.typography.labelSmall
                    )
                }

                val safeThreshold = longChatThresholdChars.coerceAtLeast(1_000)
                val isAmberWarning = liveContextCharCount * 4 >= safeThreshold * 3
                val liveLabel = "${liveContextCharCount / 1000}k / ${safeThreshold / 1000}k"
                Surface(
                    shape = RoundedCornerShape(6.dp),
                    color = if (isAmberWarning) {
                        androidx.compose.ui.graphics.Color(0xFFFEF3C7)
                    } else {
                        androidx.compose.ui.graphics.Color(0xFFDCFCE7)
                    }
                ) {
                    Text(
                        text = liveLabel,
                        style = MaterialTheme.typography.labelSmall.copy(
                            fontFamily = FontFamily.Monospace,
                            fontWeight = FontWeight.SemiBold
                        ),
                        color = if (isAmberWarning) {
                            androidx.compose.ui.graphics.Color(0xFF92400E)
                        } else {
                            androidx.compose.ui.graphics.Color(0xFF166534)
                        },
                        maxLines = 1,
                        modifier = Modifier.padding(horizontal = 6.dp, vertical = 2.dp)
                    )
                }

                Text(
                    text = "RAM $activePoolSize/2",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(horizontal = 4.dp)
                )
            }
            HorizontalDivider(thickness = 0.5.dp)
        }
    }
}

@Composable
private fun CooldownMicroBadge(remaining: String) {
    Surface(
        shape = RoundedCornerShape(4.dp),
        color = MaterialTheme.colorScheme.errorContainer
    ) {
        Text(
            text = remaining,
            style = MaterialTheme.typography.labelSmall.copy(
                fontFamily = FontFamily.Monospace,
                fontSize = 9.sp,
                fontWeight = FontWeight.SemiBold
            ),
            color = MaterialTheme.colorScheme.onErrorContainer,
            maxLines = 1,
            modifier = Modifier.padding(horizontal = 4.dp, vertical = 1.dp)
        )
    }
}

@Composable
fun TopAiTabSwitcher(
    tabs: List<TabUiState>,
    activeTabId: String,
    nowEpochMs: Long,
    onSelectTab: (String) -> Unit,
    onAddAccountTab: () -> Unit,
    modifier: Modifier = Modifier
) {
    val selectedIndex = tabs.indexOfFirst { it.tabId == activeTabId }.coerceAtLeast(0)
    Row(
        modifier = modifier.fillMaxWidth(),
        verticalAlignment = Alignment.CenterVertically
    ) {
        PrimaryScrollableTabRow(
            selectedTabIndex = selectedIndex,
            edgePadding = 8.dp,
            modifier = Modifier.weight(1f)
        ) {
            tabs.forEach { tab ->
                val selected = tab.tabId == activeTabId
                val cooldown = formatCooldownRemaining(tab.cooldownUntilEpochMs, nowEpochMs)
                Tab(
                    selected = selected,
                    onClick = { onSelectTab(tab.tabId) },
                    text = {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(4.dp)
                        ) {
                            Text(
                                text = tab.customLabel,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Medium
                            )
                            if (cooldown != null) {
                                CooldownMicroBadge(cooldown)
                            }
                        }
                    },
                    icon = {
                        Icon(
                            imageVector = presetIcon(tab.preset),
                            contentDescription = null,
                            modifier = Modifier.size(18.dp)
                        )
                    }
                )
            }
        }
        TextButton(
            onClick = onAddAccountTab,
            modifier = Modifier.padding(end = 6.dp)
        ) {
            Icon(
                imageVector = Icons.Rounded.Add,
                contentDescription = null,
                modifier = Modifier.size(16.dp)
            )
            Spacer(modifier = Modifier.width(2.dp))
            Text("Add Account Tab", maxLines = 1)
        }
    }
}

@Composable
fun BottomAiNavigationBar(
    tabs: List<TabUiState>,
    activeTabId: String,
    nowEpochMs: Long,
    onSelectTab: (String) -> Unit,
    onAddAccountTab: () -> Unit,
    modifier: Modifier = Modifier
) {
    NavigationBar(modifier = modifier.fillMaxWidth()) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState())
                .padding(horizontal = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(2.dp)
        ) {
            tabs.forEach { tab ->
                val selected = tab.tabId == activeTabId
                val cooldown = formatCooldownRemaining(tab.cooldownUntilEpochMs, nowEpochMs)
                NavigationBarItem(
                    selected = selected,
                    onClick = { onSelectTab(tab.tabId) },
                    modifier = Modifier.widthIn(min = 76.dp, max = 116.dp),
                    icon = {
                        Icon(
                            imageVector = presetIcon(tab.preset),
                            contentDescription = tab.customLabel
                        )
                    },
                    label = {
                        Column(horizontalAlignment = Alignment.CenterHorizontally) {
                            Text(
                                text = tab.customLabel,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                            if (cooldown != null) {
                                CooldownMicroBadge(cooldown)
                            }
                        }
                    },
                    alwaysShowLabel = true
                )
            }
            FilledTonalIconButton(
                onClick = onAddAccountTab,
                modifier = Modifier.padding(horizontal = 6.dp)
            ) {
                Icon(
                    imageVector = Icons.Rounded.Add,
                    contentDescription = "+ Add Account Tab"
                )
            }
        }
    }
}

private fun presetIcon(preset: AiPreset): ImageVector {
    return when (preset) {
        AiPreset.CHATGPT -> Icons.Rounded.SmartToy
        AiPreset.CLAUDE -> Icons.Rounded.Psychology
        AiPreset.GEMINI -> Icons.Rounded.AutoAwesome
        AiPreset.DEEPSEEK -> Icons.Rounded.Search
    }
}

private fun extractHost(url: String): String {
    return try {
        URI(url).host?.removePrefix("www.") ?: url
    } catch (_: Exception) {
        url
    }
}
