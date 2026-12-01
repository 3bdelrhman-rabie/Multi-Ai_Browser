package com.multiai.browser.ui.components

import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Refresh
import androidx.compose.material.icons.rounded.WifiOff
import androidx.compose.material3.Button
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.viewinterop.AndroidView
import com.multiai.browser.model.WebViewErrorState
import com.multiai.browser.webview.WebViewPool

/**
 * Hosts active [android.webkit.WebView] instances from the LRU-bounded [WebViewPool] inside a
 * single persistent [FrameLayout], and displays a clean Material 3 'Connection Error — Tap to Retry'
 * recovery overlay when main-frame loading fails.
 */
@Composable
fun PersistentWebViewHost(
    webViewPool: WebViewPool,
    activeTabId: String,
    initializedTabIds: Set<String>,
    busySummarizingTabIds: Set<String> = emptySet(),
    connectionError: WebViewErrorState? = null,
    onRetryConnection: () -> Unit = {},
    onResetHome: (() -> Unit)? = null,
    modifier: Modifier = Modifier
) {
    Box(modifier = modifier) {
        AndroidView(
            modifier = Modifier.fillMaxSize(),
            factory = { context ->
                FrameLayout(context).apply {
                    layoutParams = ViewGroup.LayoutParams(
                        ViewGroup.LayoutParams.MATCH_PARENT,
                        ViewGroup.LayoutParams.MATCH_PARENT
                    )
                }
            },
            update = { container ->
                val allInitialized = webViewPool.getAllInitialized()
                    .filterNot { (tabId, _) -> webViewPool.isTabDestroyed(tabId) }
                val activeViewSet = allInitialized.mapTo(mutableSetOf()) { it.second }

                for (idx in container.childCount - 1 downTo 0) {
                    val child = container.getChildAt(idx)
                    if (!activeViewSet.contains(child)) {
                        container.removeViewAt(idx)
                    }
                }

                webViewPool.syncTabVisibilityAndLifecycle(activeTabId)

                var activeForegroundView: android.webkit.WebView? = null
                var activeVisibilityChanged = false
                allInitialized.forEach { (tabId, webView) ->
                    if (webView.parent !== container) {
                        (webView.parent as? ViewGroup)?.removeView(webView)
                        container.addView(
                            webView,
                            FrameLayout.LayoutParams(
                                FrameLayout.LayoutParams.MATCH_PARENT,
                                FrameLayout.LayoutParams.MATCH_PARENT
                            )
                        )
                    }

                    val isActive = tabId == activeTabId && initializedTabIds.contains(tabId)
                    val isBusySummarizing = busySummarizingTabIds.contains(tabId) ||
                        webViewPool.isTabBusySummarizing(tabId)
                    val shouldStayVisible = isActive || isBusySummarizing
                    val canAcceptFocus = isActive && connectionError == null
                    val desiredVisibility = if (shouldStayVisible) View.VISIBLE else View.GONE
                    val desiredAlpha = if (!isActive && isBusySummarizing) 0.01f else 1f
                    val visibilityChanged = webView.visibility != desiredVisibility
                    if (visibilityChanged) {
                        webView.visibility = desiredVisibility
                    }
                    if (webView.alpha != desiredAlpha) {
                        webView.alpha = desiredAlpha
                    }
                    if (webView.isFocusable != canAcceptFocus || webView.isFocusableInTouchMode != canAcceptFocus) {
                        webView.isFocusable = canAcceptFocus
                        webView.isFocusableInTouchMode = canAcceptFocus
                    }
                    if (isActive) {
                        activeForegroundView = webView
                        activeVisibilityChanged = visibilityChanged
                    }
                }

                activeForegroundView?.let { fg ->
                    if (container.childCount > 0 &&
                        (activeVisibilityChanged || container.getChildAt(container.childCount - 1) !== fg)
                    ) {
                        fg.bringToFront()
                    }
                }
            },
            onRelease = { container ->
                container.removeAllViews()
            }
        )

        if (connectionError != null) {
            Surface(
                modifier = Modifier.fillMaxSize(),
                color = MaterialTheme.colorScheme.surface.copy(alpha = 0.96f)
            ) {
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(24.dp),
                    contentAlignment = Alignment.Center
                ) {
                    Surface(
                        onClick = onRetryConnection,
                        shape = MaterialTheme.shapes.large,
                        tonalElevation = 4.dp,
                        shadowElevation = 2.dp,
                        modifier = Modifier.widthIn(max = 340.dp)
                    ) {
                        Column(
                            modifier = Modifier.padding(24.dp),
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(10.dp)
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.WifiOff,
                                contentDescription = null,
                                tint = MaterialTheme.colorScheme.error,
                                modifier = Modifier.size(36.dp)
                            )
                            Text(
                                text = "Connection Error — Tap to Retry",
                                style = MaterialTheme.typography.titleMedium,
                                fontWeight = FontWeight.SemiBold,
                                textAlign = TextAlign.Center
                            )
                            Text(
                                text = if (connectionError.description.isNotBlank()) {
                                    "${connectionError.description} (code ${connectionError.errorCode})"
                                } else {
                                    "Could not load ${connectionError.failingUrl}"
                                },
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                                textAlign = TextAlign.Center,
                                maxLines = 3,
                                overflow = TextOverflow.Ellipsis
                            )
                            Spacer(modifier = Modifier.height(4.dp))
                            Button(
                                onClick = onRetryConnection,
                                modifier = Modifier.fillMaxWidth()
                            ) {
                                Icon(
                                    imageVector = Icons.Rounded.Refresh,
                                    contentDescription = null,
                                    modifier = Modifier.size(18.dp)
                                )
                                Spacer(modifier = Modifier.size(6.dp))
                                Text("Tap to Retry")
                            }
                            if (onResetHome != null) {
                                OutlinedButton(
                                    onClick = onResetHome,
                                    modifier = Modifier.fillMaxWidth()
                                ) {
                                    Text("Return to Provider Home")
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
