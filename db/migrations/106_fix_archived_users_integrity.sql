-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 106: Fix archived_users integrity
-- Created: 2026-03-02
-- Description:
--   Enforces that a user can exist in archived_users at most ONCE (one entry per telegram_id).
--   Introduces user_archive_history for full historical tracking.
--
-- Problem: archived_users allowed unlimited duplicate entries per user (no UNIQUE constraint),
-- which caused users to get stuck in a restoration loop (user in both users + 4x archived_users).
--
-- Solution:
--   1. Create user_archive_history table to preserve all historical events
--   2. Backfill history from existing archived_users rows
--   3. Clean up archived_users:
--      a. Delete entries for users who are currently active (in users, is_archived=FALSE)
--      b. For remaining users with duplicates, keep only the most recent entry
--   4. Drop the restored_at column (no longer needed — row deletion = restoration)
--   5. Add UNIQUE(telegram_id) constraint to archived_users

-- Step 1: Create user_archive_history table
-- Stores lightweight event log of every archival and restoration event.
-- Does NOT store the full user snapshot (that lives in archived_users while user is archived).
CREATE TABLE IF NOT EXISTS user_archive_history (
  id SERIAL PRIMARY KEY,
  telegram_id BIGINT NOT NULL,
  user_id INTEGER,                -- original users.id at time of event
  alias TEXT,
  role TEXT,
  reputation INTEGER,
  joined_at TIMESTAMP WITH TIME ZONE,
  last_active_at TIMESTAMP WITH TIME ZONE,
  event_type TEXT NOT NULL CHECK (event_type IN ('archived', 'restored')),
  deletion_reason TEXT,           -- populated for 'archived' events
  deleted_by_admin_id INTEGER,
  restored_by_admin_id INTEGER,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_archive_history_telegram_id ON user_archive_history(telegram_id);
CREATE INDEX IF NOT EXISTS idx_archive_history_created_at ON user_archive_history(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_archive_history_event_type ON user_archive_history(event_type);

COMMENT ON TABLE user_archive_history IS 'Historical log of all user archival and restoration events. Use this for audit trails and history views.';
COMMENT ON COLUMN user_archive_history.event_type IS 'Type of event: archived (user removed) or restored (user returned)';

-- Step 2: Backfill history from existing archived_users rows
-- Each row in archived_users represents an archival event
INSERT INTO user_archive_history (
  telegram_id, user_id, alias, role, reputation, joined_at, last_active_at,
  event_type, deletion_reason, deleted_by_admin_id, created_at
)
SELECT
  telegram_id, id, alias, role, reputation, joined_at, last_active_at,
  'archived', deletion_reason, deleted_by_admin_id, archived_at
FROM archived_users
ON CONFLICT DO NOTHING;

-- Also backfill restoration events from archived records that were previously restored
INSERT INTO user_archive_history (
  telegram_id, user_id, alias, role, reputation,
  event_type, created_at
)
SELECT
  telegram_id, id, alias, role, reputation,
  'restored', restored_at
FROM archived_users
WHERE restored_at IS NOT NULL
ON CONFLICT DO NOTHING;

-- Step 3a: Remove archived_users entries for users who are currently active in users table.
-- These entries are stale — the user is not archived, so they should not appear in archived_users.
-- Their history is preserved in user_archive_history (backfilled above).
DELETE FROM archived_users
WHERE telegram_id IN (
  SELECT telegram_id FROM users WHERE is_archived = FALSE
);

-- Step 3b: For remaining users with multiple entries, keep only the most recent per telegram_id.
-- This handles the case of users who ARE archived but have accumulated duplicate rows.
DELETE FROM archived_users
WHERE archive_id NOT IN (
  SELECT DISTINCT ON (telegram_id) archive_id
  FROM archived_users
  ORDER BY telegram_id, archived_at DESC
);

-- Step 4: Drop restored_at column — no longer needed.
-- Restoration is now tracked in user_archive_history, and active archived_users rows are always "pending".
ALTER TABLE archived_users DROP COLUMN IF EXISTS restored_at;

-- Step 5: Add UNIQUE constraint on telegram_id
-- This enforces the invariant: one user = at most one entry in archived_users at any time.
-- Uses CREATE UNIQUE INDEX IF NOT EXISTS for idempotency (safe to re-run).
CREATE UNIQUE INDEX IF NOT EXISTS archived_users_telegram_id_unique ON archived_users (telegram_id);

-- Step 6: Drop the old partial index that was a weaker version of the above
DROP INDEX IF EXISTS idx_archived_users_telegram_unrestored;
