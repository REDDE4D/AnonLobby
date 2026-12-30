-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration: Add backup invite tracking
-- Created: 2026-01-13
-- Description: Tracks one-time backup group invite delivery at configured reputation threshold

-- Add backup invite sent timestamp to users table
ALTER TABLE users
ADD COLUMN IF NOT EXISTS backup_invite_sent_at TIMESTAMP WITH TIME ZONE;

-- Index for checking if user has received invite
-- Partial index only includes users who have received invite (efficient)
CREATE INDEX IF NOT EXISTS idx_users_backup_invite_sent
  ON users(backup_invite_sent_at)
  WHERE backup_invite_sent_at IS NOT NULL;

-- Index for finding users who crossed reputation threshold but haven't received invite
-- Used by monitoring queries and potential manual retry tools
-- Note: Index is created for reputation >= 250 (default threshold)
-- If threshold is changed, this index will still work but may be less optimal
CREATE INDEX IF NOT EXISTS idx_users_pending_backup_invite
  ON users(reputation)
  WHERE backup_invite_sent_at IS NULL AND reputation >= 250;

-- Add comment for documentation
COMMENT ON COLUMN users.backup_invite_sent_at IS
  'Timestamp when user received their one-time backup group invite (sent at configured reputation threshold). NULL if not sent yet.';
