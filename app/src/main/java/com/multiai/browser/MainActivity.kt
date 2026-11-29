package com.multiai.browser

import android.Manifest
import android.app.Activity
import android.app.UiModeManager
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.appcompat.app.AppCompatDelegate
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import com.multiai.browser.ui.BrowserScreen
import com.multiai.browser.ui.BrowserViewModel
import com.multiai.browser.ui.theme.MultiAiBrowserTheme

class MainActivity : ComponentActivity() {

    private val browserViewModel: BrowserViewModel by viewModels()
    private var fileUploadCallback: ValueCallback<Array<Uri>>? = null
    private var pendingMarkdownExportContent: String? = null
    private var pendingMarkdownSuggestedName: String? = null
    private var lastAppliedDarkMode: Boolean? = null

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val uris = parseFileChooserResult(result.resultCode, result.data)
        fileUploadCallback?.onReceiveValue(uris)
        fileUploadCallback = null
    }

    private val audioPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        browserViewModel.onAudioRuntimePermissionResult(granted)
    }

    private val createMarkdownDocumentLauncher = registerForActivityResult(
        ActivityResultContracts.CreateDocument("text/markdown")
    ) { uri ->
        val content = pendingMarkdownExportContent
        val suggestedName = pendingMarkdownSuggestedName
        pendingMarkdownExportContent = null
        pendingMarkdownSuggestedName = null
        if (uri == null || content == null) {
            browserViewModel.onMarkdownDocumentSaved(
                saved = false,
                cancelled = (uri == null),
                suggestedName = suggestedName
            )
            return@registerForActivityResult
        }

        val writeResult = runCatching {
            contentResolver.openOutputStream(uri)?.use { stream ->
                stream.write(content.toByteArray(Charsets.UTF_8))
                stream.flush()
            } ?: error("Unable to open output stream for selected Markdown destination")
        }
        browserViewModel.onMarkdownDocumentSaved(
            saved = writeResult.isSuccess,
            cancelled = false,
            suggestedName = suggestedName,
            errorMessage = writeResult.exceptionOrNull()?.localizedMessage
        )
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        applyNightMode(browserViewModel.uiState.value.darkModeForWebsites)

        browserViewModel.launchAudioPermissionPrompt = {
            audioPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
        }

        browserViewModel.launchCreateMarkdownDocument = { suggestedFileName, markdownContent ->
            pendingMarkdownSuggestedName = suggestedFileName
            pendingMarkdownExportContent = markdownContent
            createMarkdownDocumentLauncher.launch(suggestedFileName)
        }

        browserViewModel.launchSystemFileChooser = { callback, params ->
            fileUploadCallback?.onReceiveValue(null)
            fileUploadCallback = callback
            val intent = buildSystemFileChooserIntent(params)
            try {
                fileChooserLauncher.launch(intent)
                true
            } catch (_: Exception) {
                fileUploadCallback = null
                false
            }
        }

        setContent {
            val uiState by browserViewModel.uiState.collectAsState()
            LaunchedEffect(uiState.darkModeForWebsites) {
                applyNightMode(uiState.darkModeForWebsites)
            }
            MultiAiBrowserTheme(darkTheme = uiState.darkModeForWebsites) {
                BrowserScreen(viewModel = browserViewModel)
            }
        }
    }

    private fun buildSystemFileChooserIntent(params: WebChromeClient.FileChooserParams?): Intent {
        val baseIntent = try {
            params?.createIntent()
        } catch (_: Exception) {
            null
        } ?: Intent(Intent.ACTION_GET_CONTENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "*/*"
        }

        if (params?.mode == WebChromeClient.FileChooserParams.MODE_OPEN_MULTIPLE) {
            baseIntent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
        }

        val rawAcceptTypes = params?.acceptTypes
            ?.map { it.trim() }
            ?.filter { it.isNotEmpty() }
            .orEmpty()
        if (rawAcceptTypes.isNotEmpty()) {
            val mappedMimes = rawAcceptTypes.flatMap { token ->
                when (token.lowercase()) {
                    ".md", ".markdown" -> listOf("text/markdown", "text/plain")
                    ".txt" -> listOf("text/plain")
                    ".json" -> listOf("application/json", "text/plain")
                    ".csv" -> listOf("text/csv", "text/plain")
                    ".pdf" -> listOf("application/pdf")
                    ".png" -> listOf("image/png")
                    ".jpg", ".jpeg" -> listOf("image/jpeg")
                    ".webp" -> listOf("image/webp")
                    ".kt", ".ts", ".js", ".py" -> listOf("text/plain")
                    else -> if (token.contains('/')) listOf(token) else emptyList()
                }
            }.distinct()
            if (mappedMimes.isNotEmpty()) {
                baseIntent.type = "*/*"
                baseIntent.putExtra(Intent.EXTRA_MIME_TYPES, mappedMimes.toTypedArray())
            }
        }
        return baseIntent
    }

    private fun parseFileChooserResult(resultCode: Int, data: Intent?): Array<Uri>? {
        val standard = WebChromeClient.FileChooserParams.parseResult(resultCode, data)
        if (standard != null && standard.isNotEmpty()) {
            return standard
        }
        if (resultCode != Activity.RESULT_OK || data == null) {
            return null
        }
        val clip = data.clipData
        if (clip != null && clip.itemCount > 0) {
            val list = buildList {
                for (i in 0 until clip.itemCount) {
                    clip.getItemAt(i)?.uri?.let { add(it) }
                }
            }
            if (list.isNotEmpty()) return list.toTypedArray()
        }
        return data.data?.let { arrayOf(it) }
    }

    private fun applyNightMode(darkModeEnabled: Boolean) {
        if (lastAppliedDarkMode == darkModeEnabled) return
        lastAppliedDarkMode = darkModeEnabled
        AppCompatDelegate.setDefaultNightMode(
            if (darkModeEnabled) AppCompatDelegate.MODE_NIGHT_YES
            else AppCompatDelegate.MODE_NIGHT_FOLLOW_SYSTEM
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            val uiModeManager = getSystemService(Context.UI_MODE_SERVICE) as? UiModeManager
            uiModeManager?.setApplicationNightMode(
                if (darkModeEnabled) UiModeManager.MODE_NIGHT_YES
                else UiModeManager.MODE_NIGHT_AUTO
            )
        }
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        browserViewModel.webViewPool.syncDarkModeSettings()
    }

    override fun onResume() {
        super.onResume()
        browserViewModel.webViewPool.onHostResume()
    }

    override fun onPause() {
        browserViewModel.webViewPool.onHostPause()
        super.onPause()
    }

    override fun onTrimMemory(level: Int) {
        super.onTrimMemory(level)
        if (level >= TRIM_MEMORY_RUNNING_LOW) {
            browserViewModel.webViewPool.evictBackgroundTabsOnLowMemory()
        }
    }

    override fun onDestroy() {
        fileUploadCallback?.onReceiveValue(null)
        fileUploadCallback = null
        browserViewModel.launchAudioPermissionPrompt = null
        browserViewModel.launchCreateMarkdownDocument = null
        browserViewModel.launchSystemFileChooser = null
        if (isFinishing && !isChangingConfigurations) {
            browserViewModel.webViewPool.destroyAll()
        }
        super.onDestroy()
    }
}
