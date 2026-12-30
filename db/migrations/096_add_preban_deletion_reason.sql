-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 096: Add 'preban' to archived_users deletion_reason CHECK constraint
-- Prebanned users are now stored in archived_users instead of the active users table

ALTER TABLE archived_users DROP CONSTRAINT IF EXISTS archived_users_deletion_reason_check;
ALTER TABLE archived_users ADD CONSTRAINT archived_users_deletion_reason_check
  CHECK (deletion_reason IN (
    'quota_weekly', 'quota_initial', 'incomplete', 'admin_manual',
    'account_blocked_bot', 'account_deactivated', 'bot_migration',
    'federation_transfer', 'preban', 'other'
  ));

-- Index for efficient preban lookups by telegram_id
CREATE INDEX IF NOT EXISTS idx_archived_users_preban
  ON archived_users(telegram_id)
  WHERE deletion_reason = 'preban' AND restored_at IS NULL;
