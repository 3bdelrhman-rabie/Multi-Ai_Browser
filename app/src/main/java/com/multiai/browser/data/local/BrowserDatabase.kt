package com.multiai.browser.data.local

import android.content.Context
import androidx.room.Database
import androidx.room.Room
import androidx.room.RoomDatabase

@Database(
    entities = [ChatTranscriptEntity::class, TopicEntity::class],
    version = 4,
    exportSchema = false
)
abstract class BrowserDatabase : RoomDatabase() {

    abstract fun chatTranscriptDao(): ChatTranscriptDao
    abstract fun topicDao(): TopicDao

    companion object {
        @Volatile
        private var INSTANCE: BrowserDatabase? = null

        fun getInstance(context: Context): BrowserDatabase {
            return INSTANCE ?: synchronized(this) {
                INSTANCE ?: Room.databaseBuilder(
                    context.applicationContext,
                    BrowserDatabase::class.java,
                    "multi_ai_browser.db"
                )
                    .fallbackToDestructiveMigration()
                    .build()
                    .also { INSTANCE = it }
            }
        }
    }
}
