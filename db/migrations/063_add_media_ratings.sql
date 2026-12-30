-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration: Add media ratings system
-- Created: 2026-01-09
-- Description: Adds like/dislike rating system with flag integration and reputation impact

-- ============================================================================
-- Part A: Add media ratings enabled setting (default: disabled)
-- ============================================================================

INSERT INTO bot_settings (key, value, category, type, description, min_value, max_value) VALUES
  (
    'media_ratings_enabled',
    'false',
    'relay',
    'boolean',
    'Enable or disable media rating buttons (like/dislike/flag)',
    null,
    null
  )
ON CONFLICT (key) DO NOTHING;

-- ============================================================================
-- Part B: Add reputation points per rating settings
-- ============================================================================

INSERT INTO bot_settings (key, value, category, type, description, min_value, max_value) VALUES
  (
    'rating_like_reputation_points',
    '1',
    'relay',
    'number',
    'Reputation points awarded per like (default: 1)',
    0,
    100
  ),
  (
    'rating_dislike_reputation_points',
    '-1',
    'relay',
    'number',
    'Reputation points deducted per dislike (default: -1)',
    -100,
    0
  )
ON CONFLICT (key) DO NOTHING;

-- ============================================================================
-- Part C: Create message_ratings table
-- ============================================================================

-- Stores individual user ratings with ability to change rating
-- Each user can only have ONE rating per message (like OR dislike)
-- Changing vote (like→dislike or vice versa) updates the existing record

CREATE TABLE IF NOT EXISTS message_ratings (
  id SERIAL PRIMARY KEY,
  message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  rating_type VARCHAR(10) NOT NULL CHECK (rating_type IN ('like', 'dislike')),
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),

  -- Allow rating changes: one user can only have ONE rating per message (like OR dislike)
  -- This allows users to change their vote from like to dislike or vice versa
  CONSTRAINT unique_user_message_rating UNIQUE (message_id, user_id)
);

-- ============================================================================
-- Part D: Create indexes for performance
-- ============================================================================

-- Index for fast lookups when aggregating ratings for a message (display)
CREATE INDEX IF NOT EXISTS idx_message_ratings_message_id
  ON message_ratings(message_id);

-- Index for user-specific rating lookups
CREATE INDEX IF NOT EXISTS idx_message_ratings_user_id
  ON message_ratings(user_id);

-- Index for rating type filtering and aggregation
-- This helps with queries like: SELECT COUNT(*) WHERE rating_type = 'like'
CREATE INDEX IF NOT EXISTS idx_message_ratings_type
  ON message_ratings(message_id, rating_type);

-- Composite index for checking if user has rated a message
-- Used to prevent duplicate ratings and check user's current rating
CREATE INDEX IF NOT EXISTS idx_message_ratings_user_message
  ON message_ratings(user_id, message_id);

-- ============================================================================
-- Part E: Add table documentation
-- ============================================================================

COMMENT ON TABLE message_ratings IS
  'Stores individual user ratings (like/dislike) for messages. Each user can only have one active rating per message. Changing from like to dislike (or vice versa) updates the existing record. Ratings affect sender reputation.';

COMMENT ON COLUMN message_ratings.rating_type IS
  'Type of rating: ''like'' or ''dislike''. Constrained by CHECK constraint.';

COMMENT ON COLUMN message_ratings.created_at IS
  'When the rating was first created (does not change on update)';

COMMENT ON COLUMN message_ratings.updated_at IS
  'When the rating was last updated (changes when user switches from like to dislike or vice versa)';
