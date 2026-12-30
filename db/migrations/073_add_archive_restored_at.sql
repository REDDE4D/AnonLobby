-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 073: Add restored_at column to archived_users table
-- Created: 2026-01-18
-- Description: Tracks when an archived user was restored back to the users table
-- This allows us to find unrestored archives when a user returns

-- Add restored_at column to track when archived users are restored
ALTER TABLE archived_users
ADD COLUMN IF NOT EXISTS restored_at TIMESTAMP WITH TIME ZONE;

-- Index for efficiently finding unrestored archives by telegram_id
CREATE INDEX IF NOT EXISTS idx_archived_users_telegram_unrestored
ON archived_users(telegram_id)
WHERE restored_at IS NULL;

-- Comments for documentation
COMMENT ON COLUMN archived_users.restored_at IS 'Timestamp when this archived user was restored back to users table (NULL if not restored)';
