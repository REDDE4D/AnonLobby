-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 013: Add topic_messages table to track messages sent to admin topics
-- This allows us to efficiently delete messages when clearing topics

CREATE TABLE IF NOT EXISTS topic_messages (
  id SERIAL PRIMARY KEY,
  message_id INTEGER NOT NULL,
  chat_id BIGINT NOT NULL,
  topic_id INTEGER NOT NULL,
  topic_type TEXT NOT NULL CHECK (topic_type IN ('bot_log', 'approval', 'audit', 'flag')),
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
  
  -- Composite index for fast lookup by topic and time-based cleanup
  CONSTRAINT unique_message_per_topic UNIQUE (message_id, chat_id, topic_id)
);

-- Index for efficient cleanup queries (find messages in a specific topic)
CREATE INDEX IF NOT EXISTS idx_topic_messages_lookup ON topic_messages(chat_id, topic_id, topic_type);

-- Index for time-based cleanup (delete old messages)
CREATE INDEX IF NOT EXISTS idx_topic_messages_created_at ON topic_messages(created_at);

-- Index for finding specific messages
CREATE INDEX IF NOT EXISTS idx_topic_messages_message_id ON topic_messages(message_id);