-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Native Telegram Forum Topics in Bot Private Chats
-- Leverages Bot API 9.3/9.4 forum topics to organize relay messages into categories
-- Each user's private chat with the bot becomes a forum with admin-managed topics

-- Step 1: Logical topic definitions (admin-managed)
CREATE TABLE IF NOT EXISTS lobby_topics (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  icon_color INTEGER,                    -- Telegram ForumTopic icon_color
  icon_custom_emoji_id TEXT,             -- Telegram custom emoji ID for topic icon
  is_admin_only BOOLEAN NOT NULL DEFAULT FALSE,
  display_order INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_lobby_topics_display_order ON lobby_topics(display_order);

-- Step 2: Per-user thread ID mapping
-- Each user's chat has unique message_thread_id values for the same logical topic
CREATE TABLE IF NOT EXISTS user_topic_threads (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lobby_topic_id INTEGER NOT NULL REFERENCES lobby_topics(id) ON DELETE CASCADE,
  telegram_thread_id INTEGER NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, lobby_topic_id)
);

CREATE INDEX IF NOT EXISTS idx_user_topic_threads_user ON user_topic_threads(user_id);
CREATE INDEX IF NOT EXISTS idx_user_topic_threads_lookup ON user_topic_threads(user_id, lobby_topic_id);
-- Reverse lookup: given a user and their thread_id, find the lobby topic
CREATE INDEX IF NOT EXISTS idx_user_topic_threads_reverse ON user_topic_threads(user_id, telegram_thread_id);

-- Step 3: Tag messages with their lobby topic
ALTER TABLE messages ADD COLUMN IF NOT EXISTS topic_id INTEGER REFERENCES lobby_topics(id) ON DELETE SET NULL;

-- Step 4: updated_at trigger for lobby_topics
CREATE OR REPLACE FUNCTION update_lobby_topics_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS lobby_topics_updated_at_trigger ON lobby_topics;
CREATE TRIGGER lobby_topics_updated_at_trigger
    BEFORE UPDATE ON lobby_topics
    FOR EACH ROW
    EXECUTE FUNCTION update_lobby_topics_updated_at();
