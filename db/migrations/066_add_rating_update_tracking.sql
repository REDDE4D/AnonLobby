-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration: Add rating update tracking
-- Created: 2026-01-11
-- Description: Adds tracking for batched rating button updates (every 5 ratings)

-- ============================================================================
-- Part A: Add broadcast interval setting
-- ============================================================================

INSERT INTO bot_settings (key, value, category, type, description, min_value, max_value) VALUES
  (
    'rating_broadcast_interval',
    '5',
    'relay',
    'number',
    'Update rating buttons for all users every N ratings (default: 5). Set to 1 to update on every rating.',
    1,
    100
  )
ON CONFLICT (key) DO NOTHING;

-- ============================================================================
-- Part B: Add rating update counter to messages table
-- ============================================================================

-- Track how many ratings have been made since last full update
-- This allows us to batch updates (e.g., update all users every 5 ratings)
-- instead of updating everyone on every single rating
ALTER TABLE messages
ADD COLUMN IF NOT EXISTS rating_update_counter INTEGER NOT NULL DEFAULT 0;

-- ============================================================================
-- Part C: Add index for performance
-- ============================================================================

-- Index for messages with pending rating updates
CREATE INDEX IF NOT EXISTS idx_messages_rating_update_counter
  ON messages(rating_update_counter)
  WHERE rating_update_counter > 0;

-- ============================================================================
-- Part D: Add table documentation
-- ============================================================================

COMMENT ON COLUMN messages.rating_update_counter IS
  'Counter tracking ratings since last full button update. Increments on each rating. Full update sent to all users when reaching multiples of rating_broadcast_interval setting. Provides batched updates to reduce API calls.';
