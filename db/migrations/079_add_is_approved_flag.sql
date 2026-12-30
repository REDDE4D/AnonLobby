-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 079: Add is_approved flag to users table
-- Created: 2026-01-31
-- Description: Adds explicit approval status flag to simplify approval checks
--              and fix getActiveUserCount() to only count truly approved users.
--              Includes cooldown setting for quota failure rejoins.

-- Add is_approved column to users table
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_approved BOOLEAN NOT NULL DEFAULT FALSE;

-- Backfill: Set TRUE for users who are fully approved
-- A user is approved if:
-- 1. They have an alias (completed onboarding)
-- 2. They don't need re-approval (haven't been kicked)
-- 3. They don't have a pending or rejected approval status
UPDATE users u SET is_approved = TRUE
WHERE u.alias IS NOT NULL
  AND u.needs_reapproval = FALSE
  AND NOT EXISTS (
    SELECT 1 FROM pending_approvals pa
    WHERE pa.user_id = u.id AND pa.status IN ('pending', 'rejected')
  );

-- Index for fast filtering of approved users (partial index for efficiency)
CREATE INDEX IF NOT EXISTS idx_users_is_approved ON users(is_approved) WHERE is_approved = TRUE;

-- Add cooldown setting for quota failure rejoins (in minutes)
-- Default 10080 = 7 days
INSERT INTO bot_settings (key, value, category, type, description, min_value, max_value)
VALUES ('quota_failure_cooldown_minutes', '10080', 'quotas', 'number', 'Cooldown in minutes before users who failed quota can reapply (0 = immediate)', 0, 43200)
ON CONFLICT (key) DO NOTHING;

-- Add cooldown setting for rejection rejoins (in minutes)
-- Default 0 = no cooldown (can reapply immediately after acknowledgment)
INSERT INTO bot_settings (key, value, category, type, description, min_value, max_value)
VALUES ('rejection_cooldown_minutes', '0', 'quotas', 'number', 'Cooldown in minutes before rejected users can reapply (0 = immediate after acknowledgment)', 0, 43200)
ON CONFLICT (key) DO NOTHING;

-- Comments
COMMENT ON COLUMN users.is_approved IS 'Whether user has been approved to participate in lobby. Set TRUE on approval, FALSE on rejection/kick/creation.';
