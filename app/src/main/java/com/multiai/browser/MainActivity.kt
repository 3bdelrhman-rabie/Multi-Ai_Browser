package com.multiai.browser

import android.Manifest
import android.net.Uri
import android.os.Bundle
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import com.multiai.browser.ui.BrowserScreen
import com.multiai.browser.ui.BrowserViewModel
import com.multiai.browser.ui.theme.MultiAiBrowserTheme

class MainActivity : ComponentActivity() {

    private val browserViewModel: BrowserViewModel by viewModels()
    private var fileUploadCallback: ValueCallback<Array<Uri>>? = null
    private var pendingMarkdownExportContent: String? = null
    private var pendingMarkdownSuggestedName: String? = null

    private val fileChooserLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val uris = WebChromeClient.FileChooserParams.parseResult(result.resultCode, result.data)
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
            val intent = params?.createIntent()
            if (intent != null) {
                try {
                    fileChooserLauncher.launch(intent)
                    true
                } catch (_: Exception) {
                    fileUploadCallback = null
                    false
                }
            } else {
                fileUploadCallback = null
                false
            }
        }

        setContent {
            MultiAiBrowserTheme {
                BrowserScreen(viewModel = browserViewModel)
            }
        }
    }

    override fun onResume() {
        super.onResume()
        browserViewModel.webViewPool.onHostResume()
    }

    override fun onPause() {
        browserViewModel.webViewPool.onHostPause()
        super.onPause()
    }
}
