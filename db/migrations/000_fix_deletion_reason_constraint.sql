-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 000: Pre-flight fix for deletion_reason constraint
-- Ensures any rows with values not yet in the CHECK constraint
-- are normalized before later migrations try to re-add it.
-- Safe to run multiple times (idempotent).

DO $$
BEGIN
  -- Only run if the table exists
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'archived_users') THEN
    UPDATE archived_users
    SET deletion_reason = 'other'
    WHERE deletion_reason NOT IN (
      'quota_weekly', 'quota_initial', 'incomplete', 'admin_manual',
      'account_blocked_bot', 'account_deactivated', 'bot_migration',
      'federation_transfer', 'preban', 'other'
    );
  END IF;
END $$;
