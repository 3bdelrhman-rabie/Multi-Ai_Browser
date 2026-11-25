package com.multiai.browser.data.local

import androidx.room.Entity
import androidx.room.PrimaryKey

@Entity(tableName = "topics")
data class TopicEntity(
    @PrimaryKey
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
