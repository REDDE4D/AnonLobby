-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 065: Add archived_users table for preserving deleted user records
-- Created: 2026-01-09
-- Description: Creates archived_users table to store complete snapshots of user data before deletion

-- Create archived_users table with complete user snapshot plus archive metadata
CREATE TABLE IF NOT EXISTS archived_users (
  -- Archive metadata (new fields)
  archive_id SERIAL PRIMARY KEY,
  archived_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  deletion_reason TEXT NOT NULL
    CHECK (deletion_reason IN ('quota_weekly', 'quota_initial', 'incomplete', 'admin_manual', 'account_blocked_bot', 'account_deactivated', 'bot_migration', 'federation_transfer', 'preban', 'other')),
  deleted_by_admin_id INTEGER REFERENCES users(id) ON DELETE SET NULL,

  -- Original user record (all columns from users table)
  id INTEGER NOT NULL,
  telegram_id BIGINT NOT NULL,
  alias TEXT,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL,
  joined_at TIMESTAMP WITH TIME ZONE,
  last_active_at TIMESTAMP WITH TIME ZONE NOT NULL,
  role TEXT NOT NULL,
  is_banned BOOLEAN NOT NULL,
  ban_reason TEXT,
  banned_until TIMESTAMP WITH TIME ZONE,
  is_whitelisted BOOLEAN NOT NULL,
  reputation INTEGER NOT NULL,
  initial_media_count INTEGER NOT NULL,
  initial_window_expires_at TIMESTAMP WITH TIME ZONE,
  weekly_media_count INTEGER NOT NULL,
  weekly_period_start TIMESTAMP WITH TIME ZONE,
  alias_changed_at TIMESTAMP WITH TIME ZONE,
  last_media_at TIMESTAMP WITH TIME ZONE,
  first_name TEXT,
  last_name TEXT,
  username TEXT,
  language_code TEXT,
  has_submitted_intro BOOLEAN,
  intro_submitted_at TIMESTAMP WITH TIME ZONE,
  needs_reapproval BOOLEAN,
  profile_bio VARCHAR(200),
  custom_reactions JSONB,
  pinned_messages_used_this_week INTEGER,
  pinned_messages_reset_at TIMESTAMP WITH TIME ZONE,
  last_archive_purchase_at TIMESTAMP WITH TIME ZONE
);

-- Indexes for efficient querying
CREATE INDEX IF NOT EXISTS idx_archived_users_telegram_id ON archived_users(telegram_id);
CREATE INDEX IF NOT EXISTS idx_archived_users_archived_at ON archived_users(archived_at DESC);
CREATE INDEX IF NOT EXISTS idx_archived_users_deletion_reason ON archived_users(deletion_reason);
CREATE INDEX IF NOT EXISTS idx_archived_users_original_id ON archived_users(id);
CREATE INDEX IF NOT EXISTS idx_archived_users_alias ON archived_users(alias) WHERE alias IS NOT NULL;

-- Comments for documentation
COMMENT ON TABLE archived_users IS 'Archive of deleted users with complete user data snapshots. Preserves user records for audit trail and potential recovery.';
COMMENT ON COLUMN archived_users.archive_id IS 'Unique archive record ID (not the original user ID - allows same user to be archived multiple times)';
COMMENT ON COLUMN archived_users.archived_at IS 'Timestamp when the user was archived (before deletion)';
COMMENT ON COLUMN archived_users.deletion_reason IS 'Why the user was deleted: quota_weekly, quota_initial, incomplete, admin_manual, or other';
COMMENT ON COLUMN archived_users.deleted_by_admin_id IS 'Admin user ID who deleted this user (NULL for automated deletions)';
COMMENT ON COLUMN archived_users.id IS 'Original user ID from users table (can appear multiple times if user rejoins and is deleted again)';
COMMENT ON COLUMN archived_users.telegram_id IS 'User''s Telegram ID from original record';
COMMENT ON COLUMN archived_users.role IS 'User role at time of deletion (stored as TEXT for archive stability)';
