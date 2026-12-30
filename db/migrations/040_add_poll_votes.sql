-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 040: Add poll votes tracking
-- Stores user votes for custom poll system with inline keyboards

CREATE TABLE IF NOT EXISTS poll_votes (
  id SERIAL PRIMARY KEY,
  poll_id INTEGER NOT NULL REFERENCES polls(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  telegram_id BIGINT NOT NULL,
  selected_options JSONB NOT NULL, -- Array of option indices [0, 1, 2, ...]
  voted_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  UNIQUE(poll_id, user_id) -- One vote per user per poll
);

-- Index for fast lookups by poll
CREATE INDEX IF NOT EXISTS idx_poll_votes_poll_id ON poll_votes(poll_id);

-- Index for fast lookups by user
CREATE INDEX IF NOT EXISTS idx_poll_votes_user_id ON poll_votes(user_id);

-- Index for fast lookups by telegram_id
CREATE INDEX IF NOT EXISTS idx_poll_votes_telegram_id ON poll_votes(telegram_id);

-- Add columns to polls table for tracking vote counts and status
ALTER TABLE polls
  ADD COLUMN IF NOT EXISTS total_votes INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS unique_voters INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS is_closed BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS closed_at TIMESTAMP WITH TIME ZONE;

-- Create index for finding active polls with deadlines
CREATE INDEX IF NOT EXISTS idx_polls_active_with_deadline ON polls(close_date)
  WHERE is_closed = false AND close_date IS NOT NULL;
