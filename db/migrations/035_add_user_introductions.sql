-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration: Add user introductions table
-- Created: 2025-12-22
-- Description: Creates table to store user text introductions for text and hybrid approval modes

-- Create user_introductions table
CREATE TABLE IF NOT EXISTS user_introductions (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  introduction_text TEXT NOT NULL,
  submitted_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  character_count INTEGER NOT NULL,

  -- Constraints
  CONSTRAINT introduction_length CHECK (character_count >= 10 AND character_count <= 2000),
  CONSTRAINT one_introduction_per_user UNIQUE (user_id)
);

-- Create indexes for efficient lookups
CREATE INDEX IF NOT EXISTS idx_user_introductions_user_id ON user_introductions(user_id);
CREATE INDEX IF NOT EXISTS idx_user_introductions_submitted_at ON user_introductions(submitted_at DESC);

-- Add comment for documentation
COMMENT ON TABLE user_introductions IS 'Stores user text introductions submitted during approval process for text and hybrid modes';
COMMENT ON COLUMN user_introductions.character_count IS 'Cached character count for quick validation without parsing text';
