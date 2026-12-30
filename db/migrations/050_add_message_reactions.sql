-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration: Add message reactions feature
-- Created: 2025-12-27
-- Description: Adds reactions setting and message_reactions table for tracking user reactions to messages

-- Part A: Add reactions enabled setting (default: disabled)
INSERT INTO bot_settings (key, value, category, type, description, min_value, max_value) VALUES
  (
    'reactions_enabled',
    'false',
    'relay',
    'boolean',
    'Enable or disable message reactions feature',
    null,
    null
  )
ON CONFLICT (key) DO NOTHING;

-- Part B: Create message_reactions table to track individual reactions
-- Stores who reacted to which message with which emoji
CREATE TABLE IF NOT EXISTS message_reactions (
  id SERIAL PRIMARY KEY,
  message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reaction_emoji VARCHAR(10) NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),

  -- Prevent duplicate reactions: one user can only use one specific emoji once per message
  CONSTRAINT unique_user_message_reaction UNIQUE (message_id, user_id, reaction_emoji)
);

-- Index for fast lookups when aggregating reactions for a message
CREATE INDEX IF NOT EXISTS idx_message_reactions_message_id
  ON message_reactions(message_id);

-- Index for moderation: finding all reactions by a specific user
CREATE INDEX IF NOT EXISTS idx_message_reactions_user_id
  ON message_reactions(user_id);

-- Index for finding specific emoji reactions (for removal)
CREATE INDEX IF NOT EXISTS idx_message_reactions_emoji_lookup
  ON message_reactions(message_id, reaction_emoji);

-- Add comment for documentation
COMMENT ON TABLE message_reactions IS
  'Stores individual user reactions to messages. Each reaction is tracked separately to enable moderation and prevent duplicates. Reactions are aggregated when displaying on relayed messages.';
