package com.multiai.browser.ui

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.Visibility
import androidx.compose.material.icons.rounded.VisibilityOff
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Surface
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.foundation.layout.heightIn
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import com.multiai.browser.data.settings.CompressionSettings
import com.multiai.browser.data.settings.LlmProviderFormat
import com.multiai.browser.data.settings.SummarizationMode
import com.multiai.browser.model.TabUiState
import com.multiai.browser.scraper.ConnectionTestResult

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SettingsScreen(
    currentSettings: CompressionSettings,
    availableTabs: List<TabUiState>,
    darkModeForWebsites: Boolean,
    onToggleDarkModeForWebsites: (Boolean) -> Unit,
    scraperProfilesJson: String,
    onSaveScraperProfilesJson: (String) -> String?,
    onResetScraperProfilesToDefaults: () -> String,
    onSaveSettings: (CompressionSettings) -> Unit,
    onResetDefaults: () -> Unit,
    onNavigateBack: () -> Unit,
    onTestConnection: (CompressionSettings, (ConnectionTestResult) -> Unit) -> Unit = { _, cb ->
        cb(ConnectionTestResult(false, "Connection testing unavailable"))
    },
    modifier: Modifier = Modifier
) {
    var summarizationMode by remember(currentSettings) {
        mutableStateOf(currentSettings.summarizationMode)
    }
    var summarizerTabId by remember(currentSettings) {
        mutableStateOf(currentSettings.summarizerTabId)
    }
    var providerFormat by remember(currentSettings) { mutableStateOf(currentSettings.providerFormat) }
    var baseUrl by remember(currentSettings) { mutableStateOf(currentSettings.baseUrl) }
    var apiKey by remember(currentSettings) { mutableStateOf(currentSettings.apiKey) }
    var modelName by remember(currentSettings) { mutableStateOf(currentSettings.modelName) }
    var chunkSizeText by remember(currentSettings) {
        mutableStateOf(currentSettings.chunkSizeChars.toString())
    }
    var targetBudgetText by remember(currentSettings) {
        mutableStateOf(currentSettings.targetBudgetChars.toString())
    }
    var verbatimTailText by remember(currentSettings) {
        mutableStateOf(currentSettings.verbatimTailTurns.toString())
    }
    var autoContinueSameProvider by remember(currentSettings) {
        mutableStateOf(currentSettings.autoContinueSameProvider)
    }
    var showApiKey by remember { mutableStateOf(false) }
    var showSelectorEditor by remember { mutableStateOf(false) }
    var editableScraperJson by remember(scraperProfilesJson) { mutableStateOf(scraperProfilesJson) }
    var selectorErrorMessage by remember { mutableStateOf<String?>(null) }
    var isTestingConnection by remember { mutableStateOf(false) }
    var connectionTestResult by remember { mutableStateOf<ConnectionTestResult?>(null) }

    BackHandler(onBack = onNavigateBack)

    Scaffold(
        modifier = modifier.fillMaxSize(),
        contentWindowInsets = WindowInsets.safeDrawing,
        topBar = {
            TopAppBar(
                title = { Text("Compression Settings") },
                navigationIcon = {
                    IconButton(onClick = onNavigateBack) {
                        Icon(
                            imageVector = Icons.AutoMirrored.Rounded.ArrowBack,
                            contentDescription = "Back to browser"
                        )
                    }
                }
            )
        }
    ) { innerPadding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding)
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp, vertical = 16.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp)
        ) {
            Text(
                text = "WebView Appearance",
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.SemiBold
            )

            Surface(
                shape = MaterialTheme.shapes.medium,
                tonalElevation = 1.dp,
                modifier = Modifier.fillMaxWidth()
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 16.dp, vertical = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    Column(
                        modifier = Modifier.weight(1f),
                        verticalArrangement = Arrangement.spacedBy(2.dp)
                    ) {
                        Text(
                            text = "Dark Mode for Websites",
                            style = MaterialTheme.typography.titleSmall,
                            fontWeight = FontWeight.SemiBold
                        )
                        Text(
                            text = "Enforces WebView algorithmic darkening, #121212 surface, and native site dark themes.",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                    Switch(
                        checked = darkModeForWebsites,
                        onCheckedChange = onToggleDarkModeForWebsites
                    )
                }
            }

            Surface(
                shape = MaterialTheme.shapes.medium,
                tonalElevation = 1.dp,
                modifier = Modifier.fillMaxWidth()
            ) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 16.dp, vertical = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    Column(
                        modifier = Modifier.weight(1f),
                        verticalArrangement = Arrangement.spacedBy(2.dp)
                    ) {
                        Text(
                            text = "Auto-Continue to Same-Provider Account (#1 \u2192 #2)",
                            style = MaterialTheme.typography.titleSmall,
                            fontWeight = FontWeight.SemiBold
                        )
                        Text(
                            text = "Only rotates to another non-cooldown slot of the exact same AI provider and auto-clicks Send. Never switches providers automatically.",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                    Switch(
                        checked = autoContinueSameProvider,
                        onCheckedChange = { autoContinueSameProvider = it }
                    )
                }
            }

            HorizontalDivider()

            Text(
                text = "Real AI Summarization Engine",
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.SemiBold
            )
            Text(
                text = "Strictly uses a real AI model (Cookie-Safe Web-Tab AI with zero API key, or External AI API with CookieJar.NO_COOKIES). Never fakes summaries locally or falls back silently.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )

            Text(
                text = "Quick Provider Preset",
                style = MaterialTheme.typography.labelLarge
            )
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                CompressionSettings.PRESETS.forEach { preset ->
                    val isSelected = if (preset.summarizationMode == SummarizationMode.WEB_TAB_SUMMARIZER) {
                        summarizationMode == SummarizationMode.WEB_TAB_SUMMARIZER
                    } else {
                        summarizationMode == SummarizationMode.EXTERNAL_API &&
                            baseUrl.trim().trimEnd('/').equals(
                                preset.baseUrl.trim().trimEnd('/'),
                                ignoreCase = true
                            )
                    }
                    FilterChip(
                        selected = isSelected,
                        onClick = {
                            connectionTestResult = null
                            summarizationMode = preset.summarizationMode
                            if (preset.summarizationMode == SummarizationMode.EXTERNAL_API) {
                                providerFormat = preset.providerFormat
                                baseUrl = preset.baseUrl
                                modelName = preset.modelName
                            }
                        },
                        label = { Text(preset.label, maxLines = 1) }
                    )
                }
            }

            Text(
                text = "Summarization Mode",
                style = MaterialTheme.typography.labelLarge
            )

            val visibleModes = listOf(
                SummarizationMode.WEB_TAB_SUMMARIZER,
                SummarizationMode.EXTERNAL_API
            )

            SingleChoiceSegmentedButtonRow(modifier = Modifier.fillMaxWidth()) {
                visibleModes.forEachIndexed { index, mode ->
                    SegmentedButton(
                        selected = summarizationMode == mode,
                        onClick = {
                            connectionTestResult = null
                            summarizationMode = mode
                        },
                        shape = SegmentedButtonDefaults.itemShape(
                            index = index,
                            count = visibleModes.size
                        )
                    ) {
                        Text(
                            text = if (mode == SummarizationMode.WEB_TAB_SUMMARIZER) {
                                "Web-Tab AI (Zero Key)"
                            } else {
                                "External API (No Cookies)"
                            },
                            maxLines = 1
                        )
                    }
                }
            }

            Surface(
                shape = MaterialTheme.shapes.medium,
                tonalElevation = 1.dp,
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(
                    modifier = Modifier.padding(14.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    Text(
                        text = summarizationMode.displayName,
                        style = MaterialTheme.typography.labelLarge,
                        fontWeight = FontWeight.SemiBold
                    )
                    Text(
                        text = summarizationMode.description,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }

            if (summarizationMode == SummarizationMode.WEB_TAB_SUMMARIZER) {
                HorizontalDivider()

                Text(
                    text = "Summarizer AI Account Tab",
                    style = MaterialTheme.typography.labelLarge
                )
                Text(
                    text = "Pick any logged-in AI browser tab to summarize transcripts safely without an API key. Active source chat state is preserved.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant
                )

                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .horizontalScroll(rememberScrollState()),
                    horizontalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    availableTabs.forEach { tab ->
                        FilterChip(
                            selected = summarizerTabId == tab.tabId,
                            onClick = { summarizerTabId = tab.tabId },
                            label = { Text(tab.customLabel, maxLines = 1) }
                        )
                    }
                }
            }

            if (summarizationMode == SummarizationMode.EXTERNAL_API) {
                HorizontalDivider()

                Text(
                    text = "Provider Format",
                    style = MaterialTheme.typography.labelLarge
                )

                SingleChoiceSegmentedButtonRow(modifier = Modifier.fillMaxWidth()) {
                    LlmProviderFormat.entries.forEachIndexed { index, format ->
                        SegmentedButton(
                            selected = providerFormat == format,
                            onClick = {
                                val prevDefault = providerFormat.defaultBaseUrl
                                providerFormat = format
                                if (baseUrl.isBlank() || baseUrl == prevDefault) {
                                    baseUrl = format.defaultBaseUrl
                                }
                                connectionTestResult = null
                            },
                            shape = SegmentedButtonDefaults.itemShape(
                                index = index,
                                count = LlmProviderFormat.entries.size
                            )
                        ) {
                            Text(
                                text = if (format == LlmProviderFormat.OPENAI_COMPATIBLE) {
                                    "OpenAI-Compatible"
                                } else {
                                    "Gemini REST"
                                },
                                maxLines = 1
                            )
                        }
                    }
                }

                OutlinedTextField(
                    value = baseUrl,
                    onValueChange = {
                        baseUrl = it
                        connectionTestResult = null
                    },
                    label = { Text("Base URL") },
                    placeholder = { Text(providerFormat.defaultBaseUrl) },
                    supportingText = {
                        Text(
                            if (providerFormat == LlmProviderFormat.OPENAI_COMPATIBLE) {
                                "Supports Kilo, Gemini OpenAI endpoint, Groq, OpenRouter, NVIDIA NIM, or http://127.0.0.1 proxies."
                            } else {
                                "Default: https://generativelanguage.googleapis.com"
                            }
                        )
                    },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )

                OutlinedTextField(
                    value = apiKey,
                    onValueChange = {
                        apiKey = it
                        connectionTestResult = null
                    },
                    label = { Text("API Key (required for cloud providers)") },
                    placeholder = { Text("Paste provider API key (blank allowed only for localhost)") },
                    visualTransformation = if (showApiKey) {
                        VisualTransformation.None
                    } else {
                        PasswordVisualTransformation()
                    },
                    trailingIcon = {
                        IconButton(onClick = { showApiKey = !showApiKey }) {
                            Icon(
                                imageVector = if (showApiKey) {
                                    Icons.Rounded.VisibilityOff
                                } else {
                                    Icons.Rounded.Visibility
                                },
                                contentDescription = if (showApiKey) "Hide API key" else "Show API key"
                            )
                        }
                    },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )

                OutlinedTextField(
                    value = modelName,
                    onValueChange = {
                        modelName = it
                        connectionTestResult = null
                    },
                    label = { Text("Model Name") },
                    placeholder = { Text("kilo/auto") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth()
                )

                OutlinedButton(
                    onClick = {
                        isTestingConnection = true
                        connectionTestResult = null
                        val draftSettings = CompressionSettings(
                            summarizationMode = summarizationMode,
                            summarizerTabId = summarizerTabId,
                            providerFormat = providerFormat,
                            baseUrl = baseUrl,
                            apiKey = apiKey,
                            modelName = modelName,
                            chunkSizeChars = chunkSizeText.toIntOrNull()
                                ?: CompressionSettings.DEFAULT_CHUNK_SIZE_CHARS,
                            targetBudgetChars = targetBudgetText.toIntOrNull()
                                ?: CompressionSettings.DEFAULT_TARGET_BUDGET_CHARS,
                            autoContinueSameProvider = autoContinueSameProvider,
                            verbatimTailTurns = verbatimTailText.toIntOrNull()
                                ?: CompressionSettings.DEFAULT_VERBATIM_TAIL_TURNS
                        )
                        onTestConnection(draftSettings) { result ->
                            isTestingConnection = false
                            connectionTestResult = result
                        }
                    },
                    enabled = !isTestingConnection,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Text(if (isTestingConnection) "Testing Connection..." else "Test Connection")
                }

                connectionTestResult?.let { res ->
                    Surface(
                        shape = MaterialTheme.shapes.small,
                        color = if (res.ok) {
                            MaterialTheme.colorScheme.secondaryContainer
                        } else {
                            MaterialTheme.colorScheme.errorContainer
                        },
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Text(
                            text = res.message,
                            style = MaterialTheme.typography.bodySmall,
                            color = if (res.ok) {
                                MaterialTheme.colorScheme.onSecondaryContainer
                            } else {
                                MaterialTheme.colorScheme.onErrorContainer
                            },
                            modifier = Modifier.padding(12.dp)
                        )
                    }
                }
            }

            OutlinedTextField(
                value = chunkSizeText,
                onValueChange = { input ->
                    chunkSizeText = input.filter { it.isDigit() }
                },
                label = { Text("Chunk Size (characters)") },
                supportingText = {
                    Text("Long transcripts exceeding this threshold split along turn boundaries.")
                },
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )

            OutlinedTextField(
                value = targetBudgetText,
                onValueChange = { input ->
                    targetBudgetText = input.filter { it.isDigit() }
                },
                label = { Text("Target Handoff Budget (characters)") },
                supportingText = {
                    val estTokens = ((targetBudgetText.toIntOrNull()
                        ?: CompressionSettings.DEFAULT_TARGET_BUDGET_CHARS) / 3.8).toInt()
                    Text("Adaptive Cline/Roo token budget (4,000–60,000 chars · ~$estTokens tokens) so briefs fit destination quotas without truncation.")
                },
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )

            OutlinedTextField(
                value = verbatimTailText,
                onValueChange = { input ->
                    verbatimTailText = input.filter { it.isDigit() }
                },
                label = { Text("Verbatim Tail Window (turns)") },
                supportingText = {
                    Text("Operit Tier-2 recent turns kept 100% untouched at the bottom (2–12 turns; adapts down automatically if budget is tight).")
                },
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                singleLine = true,
                modifier = Modifier.fillMaxWidth()
            )

            Spacer(modifier = Modifier.height(4.dp))

            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                OutlinedButton(
                    onClick = onResetDefaults,
                    modifier = Modifier.weight(1f)
                ) {
                    Text("Reset Defaults")
                }
                Button(
                    onClick = {
                        val parsedChunk = chunkSizeText.toIntOrNull()
                            ?: CompressionSettings.DEFAULT_CHUNK_SIZE_CHARS
                        val parsedBudget = targetBudgetText.toIntOrNull()
                            ?: CompressionSettings.DEFAULT_TARGET_BUDGET_CHARS
                        val parsedTailTurns = verbatimTailText.toIntOrNull()
                            ?: CompressionSettings.DEFAULT_VERBATIM_TAIL_TURNS
                        onSaveSettings(
                            CompressionSettings(
                                summarizationMode = summarizationMode,
                                summarizerTabId = summarizerTabId,
                                providerFormat = providerFormat,
                                baseUrl = baseUrl,
                                apiKey = apiKey,
                                modelName = modelName,
                                chunkSizeChars = parsedChunk,
                                targetBudgetChars = parsedBudget,
                                autoContinueSameProvider = autoContinueSameProvider,
                                verbatimTailTurns = parsedTailTurns
                            )
                        )
                        onNavigateBack()
                    },
                    modifier = Modifier.weight(1.4f)
                ) {
                    Text("Save Settings")
                }
            }

            HorizontalDivider()

            Text(
                text = "Edit Scraper Selectors",
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.SemiBold
            )
            Text(
                text = "Live-edit filesDir/scraper_profiles.json (seeded from bundled assets) to fix changed AI provider CSS selectors without rebuilding the APK.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant
            )

            OutlinedButton(
                onClick = { showSelectorEditor = !showSelectorEditor },
                modifier = Modifier.fillMaxWidth()
            ) {
                Text(
                    if (showSelectorEditor) "Hide Scraper Selectors Editor"
                    else "Edit Scraper Selectors"
                )
            }

            if (showSelectorEditor) {
                OutlinedTextField(
                    value = editableScraperJson,
                    onValueChange = {
                        editableScraperJson = it
                        selectorErrorMessage = null
                    },
                    label = { Text("scraper_profiles.json") },
                    textStyle = MaterialTheme.typography.bodySmall.copy(
                        fontFamily = FontFamily.Monospace
                    ),
                    modifier = Modifier
                        .fillMaxWidth()
                        .heightIn(min = 220.dp, max = 360.dp)
                )

                selectorErrorMessage?.let { errorMsg ->
                    Text(
                        text = errorMsg,
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.error
                    )
                }

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    OutlinedButton(
                        onClick = {
                            editableScraperJson = onResetScraperProfilesToDefaults()
                            selectorErrorMessage = null
                        },
                        modifier = Modifier.weight(1f)
                    ) {
                        Text("Reset to Defaults")
                    }
                    Button(
                        onClick = {
                            selectorErrorMessage = onSaveScraperProfilesJson(editableScraperJson)
                        },
                        modifier = Modifier.weight(1f)
                    ) {
                        Text("Save")
                    }
                }
            }
        }
    }
}
