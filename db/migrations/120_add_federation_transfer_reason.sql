-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 120: Add 'federation_transfer' to archived_users deletion reasons
-- When a user is transferred between federation bots, they get archived
-- on the source bot with this reason.
--
-- Also fixes any rows that have values not in the allowed list
-- (e.g., from failed prior constraint additions).

-- First, fix any rows with unknown deletion reasons
UPDATE archived_users
SET deletion_reason = 'other'
WHERE deletion_reason NOT IN (
  'quota_weekly', 'quota_initial', 'incomplete', 'admin_manual',
  'account_blocked_bot', 'account_deactivated', 'bot_migration',
  'federation_transfer', 'preban', 'other'
);

-- Drop and re-add the constraint with the new value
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
