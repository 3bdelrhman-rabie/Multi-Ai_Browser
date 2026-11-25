package com.multiai.browser.data.local

import androidx.room.Entity
import androidx.room.PrimaryKey

@Entity(tableName = "chat_transcripts")
data class ChatTranscriptEntity(
    @PrimaryKey(autoGenerate = true)
    val id: Long = 0,
    val providerId: String,
    val providerLabel: String,
    val sourceUrl: String,
    val pageTitle: String,
    val messageCount: Int,
    val codeBlockCount: Int,
    val markdownContent: String,
    val rawTranscriptPath: String,
    val handoffBriefPath: String?,
    val handoffBriefContent: String?,
    val publicDownloadUri: String?,
    val publicHandoffUri: String?,
    val chainId: String = "chain_$id",
    val hopNumber: Int = 1,
    val createdAtEpochMs: Long
)
