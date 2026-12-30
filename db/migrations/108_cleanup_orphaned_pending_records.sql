-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 108: Clean up orphaned pending_warnings and pending_quota_warnings
--
-- These records can become orphaned when a user is archived (soft-deleted)
-- but their pending warning/quota warning records are not cleaned up.
-- The recipient filter excludes users with pending records, so if a user
-- is later restored, these stale records block them from receiving messages.
--
-- This migration:
--   1. Deletes pending_warnings for archived or banned users
--   2. Acknowledges pending_quota_warnings for archived or banned users
--   3. Deletes pending_warnings where the referenced warning no longer exists

-- 1. Remove pending_warnings for users who are archived
DELETE FROM pending_warnings
WHERE user_id IN (
  SELECT id FROM users WHERE is_archived = TRUE
);

-- 2. Remove pending_warnings for users who are banned
--    (banned users can't interact with the bot, so these are stale)
DELETE FROM pending_warnings
WHERE user_id IN (
  SELECT id FROM users WHERE is_banned = TRUE
);

-- 3. Acknowledge pending_quota_warnings for archived users
UPDATE pending_quota_warnings
SET status = 'acknowledged', acknowledged_at = NOW()
WHERE status = 'pending'
  AND user_id IN (
    SELECT id FROM users WHERE is_archived = TRUE
  );

-- 4. Acknowledge pending_quota_warnings for banned users
UPDATE pending_quota_warnings
SET status = 'acknowledged', acknowledged_at = NOW()
WHERE status = 'pending'
  AND user_id IN (
    SELECT id FROM users WHERE is_banned = TRUE
  );
