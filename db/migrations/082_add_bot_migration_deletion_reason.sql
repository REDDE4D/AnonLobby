-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 082: Add 'bot_migration' to archived_users deletion reasons
-- Description: Extends the deletion_reason CHECK constraint to support archiving
--              users for bot username migration. Users archived with this reason
--              are fully auto-restored when they /start on the new bot.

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
