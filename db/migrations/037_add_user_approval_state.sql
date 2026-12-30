-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration: Add user approval state tracking
-- Created: 2025-12-22
-- Description: Adds columns to users table to track introduction submission status

-- Add approval state tracking columns to users table
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS has_submitted_intro BOOLEAN DEFAULT false,
  ADD COLUMN IF NOT EXISTS intro_submitted_at TIMESTAMP WITH TIME ZONE;

-- Create index for queries filtering by introduction status
CREATE INDEX IF NOT EXISTS idx_users_has_submitted_intro
  ON users(has_submitted_intro)
  WHERE has_submitted_intro = true;

-- Add comments for documentation
COMMENT ON COLUMN users.has_submitted_intro IS 'Flag indicating whether user has submitted a text introduction';
COMMENT ON COLUMN users.intro_submitted_at IS 'Timestamp when user submitted their introduction (null if never submitted)';
