-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 071: Add 'account_blocked_bot' and 'account_deactivated' to archived_users deletion reasons
-- Created: 2026-01-14
-- Description: Extends the deletion_reason CHECK constraint to support automated removal
--              of users who blocked the bot or have deactivated accounts

-- Drop old constraint and add new one with additional values
ALTER TABLE archived_users
DROP CONSTRAINT IF EXISTS archived_users_deletion_reason_check;

ALTER TABLE archived_users
ADD CONSTRAINT archived_users_deletion_reason_check
CHECK (deletion_reason IN (
  'quota_weekly',
  'quota_initial',
  'incomplete',
  'admin_manual',
  'account_blocked_bot',
  'account_deactivated',
  'bot_migration',
  'federation_transfer',
  'preban',
  'other'
));

-- Update comments for documentation
COMMENT ON COLUMN archived_users.deletion_reason IS
  'Why the user was deleted: quota_weekly, quota_initial, incomplete, admin_manual, account_blocked_bot, account_deactivated, bot_migration, preban, or other';
