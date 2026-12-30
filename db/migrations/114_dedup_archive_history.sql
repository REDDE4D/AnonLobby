-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 114: Deduplicate user_archive_history and prevent future duplicates
-- Created: 2026-03-29
-- Description:
--   Migration 106 backfills user_archive_history from archived_users on every deploy
--   because ON CONFLICT DO NOTHING is a no-op without a unique constraint. This caused
--   duplicate entries to accumulate with each deployment, showing the same moderation
--   history entry multiple times on the dashboard.
--
-- This migration:
--   1. Removes duplicate rows from user_archive_history, keeping only the earliest per group
--   2. Adds a unique index to prevent migration 106 from re-inserting on future deploys

-- Step 1: Remove duplicate rows
-- Group by all meaningful columns (excluding the auto-increment id) and keep only the row
-- with the smallest id in each group.
DELETE FROM user_archive_history
WHERE id NOT IN (
  SELECT MIN(id)
  FROM user_archive_history
  GROUP BY telegram_id, event_type, deletion_reason, created_at
);

-- Step 2: Add a unique index to prevent future duplicate inserts.
-- This makes the ON CONFLICT DO NOTHING in migration 106 actually work.
CREATE UNIQUE INDEX IF NOT EXISTS idx_archive_history_no_dupes
  ON user_archive_history (telegram_id, event_type, COALESCE(deletion_reason, ''), created_at);
