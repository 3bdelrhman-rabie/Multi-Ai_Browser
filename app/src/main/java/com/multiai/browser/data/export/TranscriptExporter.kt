package com.multiai.browser.data.export

import android.content.ContentValues
import android.content.Context
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import java.io.File
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

data class ExportResult(
    val fileName: String,
    val internalFilePath: String,
    val publicDownloadUri: String?
)

/**
 * Exports extracted Markdown transcripts (`chat_transcript_[timestamp].md`) and compressed
 * handoff briefs (`handoff_brief_[timestamp].txt`) to both app internal storage and the
 * public Downloads folder using [MediaStore] on Android 10+ (API 29+).
 */
class TranscriptExporter(private val appContext: Context) {

    fun buildTimestampString(timestampMs: Long = System.currentTimeMillis()): String {
        val formatter = SimpleDateFormat("yyyyMMdd_HHmmss", Locale.US)
        return formatter.format(Date(timestampMs))
    }

    fun buildTimestampFileName(timestampMs: Long = System.currentTimeMillis()): String {
        return "chat_transcript_${buildTimestampString(timestampMs)}.md"
    }

    fun buildChatMarkdownFileName(
        providerName: String,
        timestampMs: Long = System.currentTimeMillis()
    ): String {
        val safeProvider = providerName
            .replace(Regex("[^A-Za-z0-9]+"), "_")
            .trim('_')
            .ifBlank { "AI" }
        return "Chat_${safeProvider}_${buildTimestampString(timestampMs)}.md"
    }

    fun buildHandoffFileName(timestampMs: Long = System.currentTimeMillis()): String {
        return "handoff_brief_${buildTimestampString(timestampMs)}.txt"
    }

    fun exportMarkdown(
        markdownContent: String,
        timestampMs: Long = System.currentTimeMillis()
    ): ExportResult {
        val fileName = buildTimestampFileName(timestampMs)
        return exportFile(
            subDir = "transcripts",
            fileName = fileName,
            mimeType = "text/markdown",
            content = markdownContent
        )
    }

    fun exportHandoffBrief(
        handoffBriefContent: String,
        timestampMs: Long = System.currentTimeMillis()
    ): ExportResult {
        val fileName = buildHandoffFileName(timestampMs)
        return exportFile(
            subDir = "handoffs",
            fileName = fileName,
            mimeType = "text/plain",
            content = handoffBriefContent
        )
    }

    fun exportBinaryDownload(
        fileName: String,
        mimeType: String,
        bytes: ByteArray
    ): ExportResult {
        val internalDir = File(appContext.filesDir, "downloads").apply { mkdirs() }
        val safeName = fileName.replace(Regex("[^A-Za-z0-9._-]"), "_").ifBlank { "download.bin" }
        val internalFile = File(internalDir, safeName)
        internalFile.writeBytes(bytes)

        val publicUri = writeBytesToPublicDownloads(safeName, mimeType.ifBlank { "application/octet-stream" }, bytes)

        return ExportResult(
            fileName = safeName,
            internalFilePath = internalFile.absolutePath,
            publicDownloadUri = publicUri
        )
    }

    private fun exportFile(
        subDir: String,
        fileName: String,
        mimeType: String,
        content: String
    ): ExportResult {
        val internalDir = File(appContext.filesDir, subDir).apply { mkdirs() }
        val internalFile = File(internalDir, fileName)
        internalFile.writeText(content, Charsets.UTF_8)

        val publicUri = writeBytesToPublicDownloads(fileName, mimeType, content.toByteArray(Charsets.UTF_8))

        return ExportResult(
            fileName = fileName,
            internalFilePath = internalFile.absolutePath,
            publicDownloadUri = publicUri
        )
    }

    private fun writeBytesToPublicDownloads(
        fileName: String,
        mimeType: String,
        bytes: ByteArray
    ): String? {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val resolver = appContext.contentResolver
            val values = ContentValues().apply {
                put(MediaStore.Downloads.DISPLAY_NAME, fileName)
                put(MediaStore.Downloads.MIME_TYPE, mimeType)
                put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS)
                put(MediaStore.Downloads.IS_PENDING, 1)
            }

            val uri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                ?: return null

            try {
                resolver.openOutputStream(uri)?.use { out ->
                    out.write(bytes)
                }
                val published = ContentValues().apply {
                    put(MediaStore.Downloads.IS_PENDING, 0)
                }
                resolver.update(uri, published, null, null)
                uri.toString()
            } catch (_: Exception) {
                resolver.delete(uri, null, null)
                null
            }
        } else {
            @Suppress("DEPRECATION")
            val downloadsDir = Environment.getExternalStoragePublicDirectory(
                Environment.DIRECTORY_DOWNLOADS
            ).apply { mkdirs() }
            val outFile = File(downloadsDir, fileName)
            outFile.writeBytes(bytes)
            outFile.toURI().toString()
        }
    }
}
