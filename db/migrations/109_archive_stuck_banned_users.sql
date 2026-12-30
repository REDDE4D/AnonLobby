-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 109: Archive stuck banned users
-- Created: 2026-03-12
-- Description:
--   The blockFlow.ts (approval rejection / "Block" button) called banUser() to mark users
--   as permanently banned, but never called archiveUser() or issueBan(). This left users in
--   the `users` table with is_banned=TRUE, is_archived=FALSE, and no entry in the `bans` table.
--
-- This migration:
--   1. Identifies all stuck banned users (is_banned=TRUE, is_archived=FALSE)
--   2. Inserts a full snapshot into archived_users (deletion_reason = 'admin_manual')
--   3. Creates a bans record for each user that is missing one
--   4. Creates a user_archive_history event for audit trail
--   5. Soft-deletes them from users (is_archived = TRUE)

BEGIN;

-- Step 1: Insert stuck banned users into archived_users
-- daily_media_activity cannot be computed here (messages cascade-delete on user delete),
-- so it is left NULL — the snapshot is taken at current state before soft-deletion.
INSERT INTO archived_users (
  deletion_reason,
  deleted_by_admin_id,
  id, telegram_id, alias, created_at, joined_at, last_active_at,
  role, role_id, is_banned, ban_reason, banned_until, is_whitelisted, reputation,
  initial_media_count, initial_window_expires_at,
  weekly_media_count, weekly_period_start,
  alias_changed_at, last_media_at,
  first_name, last_name, username, language_code,
  has_submitted_intro, intro_submitted_at,
  needs_reapproval,
  profile_bio, custom_reactions,
  pinned_messages_used_this_week, pinned_messages_reset_at,
  last_archive_purchase_at,
  daily_media_activity
)
SELECT
  'admin_manual'              AS deletion_reason,
  NULL                        AS deleted_by_admin_id,
  u.id, u.telegram_id, u.alias, u.created_at, u.joined_at, u.last_active_at,
  u.role, u.role_id, u.is_banned, u.ban_reason, u.banned_until, u.is_whitelisted, u.reputation,
  u.initial_media_count, u.initial_window_expires_at,
  u.weekly_media_count, u.weekly_period_start,
  u.alias_changed_at, u.last_media_at,
  u.first_name, u.last_name, u.username, u.language_code,
  u.has_submitted_intro, u.intro_submitted_at,
  u.needs_reapproval,
  u.profile_bio, u.custom_reactions,
  u.pinned_messages_used_this_week, u.pinned_messages_reset_at,
  u.last_archive_purchase_at,
  NULL                        AS daily_media_activity
FROM users u
WHERE u.is_banned = TRUE
  AND u.is_archived = FALSE
ON CONFLICT (telegram_id) DO NOTHING;

-- Step 2: Create bans records for stuck banned users that are missing one
INSERT INTO bans (user_id, issued_by_user_id, reason, created_at)
SELECT
  u.id,
  NULL                                              AS issued_by_user_id,
  COALESCE(u.ban_reason, 'No reason provided')      AS reason,
  NOW()
FROM users u
WHERE u.is_banned = TRUE
  AND u.is_archived = FALSE
  AND NOT EXISTS (
    SELECT 1 FROM bans b WHERE b.user_id = u.id AND b.is_deleted = FALSE
  );

-- Step 3: Record archival events in user_archive_history
INSERT INTO user_archive_history (
  telegram_id, user_id, alias, role, reputation, joined_at, last_active_at,
  event_type, deletion_reason, deleted_by_admin_id, created_at
)
SELECT
  u.telegram_id, u.id, u.alias, u.role, u.reputation, u.joined_at, u.last_active_at,
  'archived', 'admin_manual', NULL, NOW()
FROM users u
WHERE u.is_banned = TRUE
  AND u.is_archived = FALSE;

-- Step 4: Soft-delete stuck banned users
UPDATE users
SET is_archived = TRUE,
    archived_at = NOW(),
    archived_reason = 'admin_manual'
WHERE is_banned = TRUE
  AND is_archived = FALSE;

COMMIT;
