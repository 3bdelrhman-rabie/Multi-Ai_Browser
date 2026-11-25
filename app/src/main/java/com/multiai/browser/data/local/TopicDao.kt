package com.multiai.browser.data.local

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import kotlinx.coroutines.flow.Flow

@Dao
interface TopicDao {
    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(topic: TopicEntity)

    @Query("SELECT * FROM topics ORDER BY updatedAtEpochMs ASC")
    fun observeAll(): Flow<List<TopicEntity>>

    @Query("SELECT * FROM topics ORDER BY updatedAtEpochMs ASC")
    suspend fun getAllOnce(): List<TopicEntity>

    @Query("SELECT * FROM topics WHERE topicId = :topicId LIMIT 1")
    suspend fun getById(topicId: String): TopicEntity?

    @Query("SELECT COUNT(*) FROM topics")
    suspend fun count(): Int

    @Query("DELETE FROM topics WHERE topicId = :topicId")
    suspend fun deleteById(topicId: String)
}
