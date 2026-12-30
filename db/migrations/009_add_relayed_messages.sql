-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Create relayed_messages table to track message relays
-- This replaces the volatile in-memory cache for message mapping
-- and enables reliable message deletion even after bot restarts

CREATE TABLE IF NOT EXISTS relayed_messages (
  id SERIAL PRIMARY KEY,
  message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  recipient_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  telegram_message_id BIGINT NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

-- Create composite index for fast lookups when deleting messages
-- This is the exact lookup pattern: recipient's telegram_id + their received message_id
CREATE INDEX IF NOT EXISTS idx_relayed_messages_lookup
  ON relayed_messages(recipient_user_id, telegram_message_id);

-- Create index for efficient cleanup queries
CREATE INDEX IF NOT EXISTS idx_relayed_messages_message_id
  ON relayed_messages(message_id);

-- Add unique constraint to prevent duplicate entries
CREATE UNIQUE INDEX IF NOT EXISTS idx_relayed_messages_unique
  ON relayed_messages(recipient_user_id, telegram_message_id);
