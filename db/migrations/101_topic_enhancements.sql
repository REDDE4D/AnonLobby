-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Topic System Enhancements: close/reopen/pin/unpin + user topic blocks
-- Adds is_closed and is_pinned flags to lobby_topics
-- Adds user_topic_blocks table for per-user topic muting

-- Step 1: Add is_closed and is_pinned flags to lobby_topics
ALTER TABLE lobby_topics ADD COLUMN IF NOT EXISTS is_closed BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE lobby_topics ADD COLUMN IF NOT EXISTS is_pinned BOOLEAN NOT NULL DEFAULT FALSE;

-- Step 2: User topic blocks (mute/unsubscribe from specific topics)
CREATE TABLE IF NOT EXISTS user_topic_blocks (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  lobby_topic_id INTEGER NOT NULL REFERENCES lobby_topics(id) ON DELETE CASCADE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, lobby_topic_id)
);

CREATE INDEX IF NOT EXISTS idx_user_topic_blocks_user ON user_topic_blocks(user_id);
CREATE INDEX IF NOT EXISTS idx_user_topic_blocks_lookup ON user_topic_blocks(user_id, lobby_topic_id);
