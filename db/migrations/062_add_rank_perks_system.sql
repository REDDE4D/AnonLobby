-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 062: Add Rank Perks System
-- Adds database infrastructure for the new 12-tier rank system with progressive perks

-- Add new columns to users table for rank perks
ALTER TABLE users ADD COLUMN IF NOT EXISTS profile_bio VARCHAR(200);
ALTER TABLE users ADD COLUMN IF NOT EXISTS custom_reactions JSONB DEFAULT '[]';
ALTER TABLE users ADD COLUMN IF NOT EXISTS pinned_messages_used_this_week INTEGER DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS pinned_messages_reset_at TIMESTAMP WITH TIME ZONE;

-- Create user_followers table for follower system (unlocks at Platinum rank)
CREATE TABLE IF NOT EXISTS user_followers (
  id SERIAL PRIMARY KEY,
  follower_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  followed_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),

  -- Constraints
  CONSTRAINT no_self_follow CHECK (follower_user_id != followed_user_id),
  CONSTRAINT unique_follow UNIQUE (follower_user_id, followed_user_id)
);

-- Create pinned_messages table for message pinning (unlocks at Silver rank)
CREATE TABLE IF NOT EXISTS pinned_messages (
  id SERIAL PRIMARY KEY,
  message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  pinned_by_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  pinned_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMP WITH TIME ZONE NOT NULL,

  -- Constraints
  CONSTRAINT unique_message_pin UNIQUE (message_id)
);

-- Add indexes for performance

-- Index for follower queries (who follows this user?)
CREATE INDEX IF NOT EXISTS idx_user_followers_followed ON user_followers(followed_user_id);

-- Index for following queries (who does this user follow?)
CREATE INDEX IF NOT EXISTS idx_user_followers_follower ON user_followers(follower_user_id);

-- Index for pinned messages by expiration (use WHERE clause in queries to filter expired)
CREATE INDEX IF NOT EXISTS idx_pinned_messages_expires ON pinned_messages(expires_at);

-- Index for pinned messages sorted by time
CREATE INDEX IF NOT EXISTS idx_pinned_messages_recent ON pinned_messages(pinned_at DESC);

-- Reputation index already exists from migration 011 (idx_users_reputation)
-- This index supports rank calculations and leaderboard queries

-- Comment explaining the new rank system
COMMENT ON COLUMN users.profile_bio IS 'Custom profile bio (unlocks at Diamond rank, max 200 characters)';
COMMENT ON COLUMN users.custom_reactions IS 'Array of custom reaction emoji (unlocks at Diamond+, slots increase with rank)';
COMMENT ON COLUMN users.pinned_messages_used_this_week IS 'Number of messages pinned this week (resets weekly, limit based on rank)';
COMMENT ON COLUMN users.pinned_messages_reset_at IS 'Timestamp of last weekly pin usage reset';
COMMENT ON TABLE user_followers IS 'Follower relationships between users (follower system unlocks at Platinum rank)';
COMMENT ON TABLE pinned_messages IS 'Pinned messages in the lobby (pinning unlocks at Silver rank with weekly limits)';
