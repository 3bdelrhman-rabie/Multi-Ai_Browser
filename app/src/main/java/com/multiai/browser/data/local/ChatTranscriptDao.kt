package com.multiai.browser.data.local

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import kotlinx.coroutines.flow.Flow

@Dao
interface ChatTranscriptDao {
    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun insert(transcript: ChatTranscriptEntity): Long

    @Query("SELECT * FROM chat_transcripts ORDER BY createdAtEpochMs DESC")
    fun observeAll(): Flow<List<ChatTranscriptEntity>>

    @Query("SELECT COUNT(*) FROM chat_transcripts")
    fun observeCount(): Flow<Int>

    @Query("SELECT * FROM chat_transcripts WHERE chainId = :chainId ORDER BY hopNumber ASC, createdAtEpochMs ASC")
    fun observeByChain(chainId: String): Flow<List<ChatTranscriptEntity>>

    @Query("SELECT * FROM chat_transcripts WHERE chainId = :chainId ORDER BY hopNumber DESC, createdAtEpochMs DESC LIMIT 1")
    suspend fun getLatestByChain(chainId: String): ChatTranscriptEntity?

    @Query("DELETE FROM chat_transcripts WHERE id = :id")
    suspend fun deleteById(id: Long)
}
