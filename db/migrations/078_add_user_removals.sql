-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 078: Add user_removals table for tracking removals/rejections by telegram_id
-- Created: 2026-01-31
-- Description: Tracks user removals (rejections, quota failures, kicks) by telegram_id
--              so we can show reasons and enforce cooldowns when users return.
--              Unlike archived_users which stores full snapshots, this is lightweight
--              and persists even after user records are deleted.

-- Create user_removals table
CREATE TABLE IF NOT EXISTS user_removals (
  id SERIAL PRIMARY KEY,
  telegram_id BIGINT NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('rejected', 'quota_weekly', 'quota_initial', 'kicked', 'banned', 'other')),
  reason_text TEXT,  -- Human-readable reason (e.g., rejection reason from admin)
  removed_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  can_reapply_at TIMESTAMP WITH TIME ZONE,  -- When cooldown expires (NULL = no cooldown)

  -- User info at time of removal (for display/audit)
  user_alias TEXT,
  user_id INTEGER,  -- Original user ID (will be orphaned after deletion)

  -- Admin who performed the action (for rejections/bans)
  removed_by_admin_telegram_id BIGINT,
  removed_by_admin_alias TEXT,

  -- Acknowledgment tracking
  acknowledged_at TIMESTAMP WITH TIME ZONE  -- When user saw and acknowledged this removal
);

-- Index for quick lookup by telegram_id
CREATE INDEX IF NOT EXISTS idx_user_removals_telegram_id ON user_removals(telegram_id);

-- Index for finding unacknowledged removals
CREATE INDEX IF NOT EXISTS idx_user_removals_unacknowledged
  ON user_removals(telegram_id, acknowledged_at)
  WHERE acknowledged_at IS NULL;

-- Index for cooldown checks
CREATE INDEX IF NOT EXISTS idx_user_removals_reapply
  ON user_removals(telegram_id, can_reapply_at)
  WHERE can_reapply_at IS NOT NULL;

-- Index for finding recent removals
CREATE INDEX IF NOT EXISTS idx_user_removals_removed_at ON user_removals(removed_at DESC);

-- Comments
COMMENT ON TABLE user_removals IS 'Tracks user removals by telegram_id for showing reasons on return and enforcing cooldowns';
COMMENT ON COLUMN user_removals.telegram_id IS 'Telegram ID of the removed user (persists across user record deletion/recreation)';
COMMENT ON COLUMN user_removals.reason IS 'Type of removal: rejected, quota_weekly, quota_initial, kicked, banned, other';
COMMENT ON COLUMN user_removals.reason_text IS 'Human-readable reason text (e.g., specific rejection reason from admin)';
COMMENT ON COLUMN user_removals.can_reapply_at IS 'Earliest time user can submit new application (NULL = immediate)';
COMMENT ON COLUMN user_removals.acknowledged_at IS 'When user saw and acknowledged this removal, allowing them to proceed with reapplication';
