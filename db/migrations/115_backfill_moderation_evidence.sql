-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 115: Backfill moderation_evidence from resolved flags
-- Created: 2026-03-29
-- Description:
--   Populates moderation_evidence for historical flags that were resolved with
--   a warning or ban. Matches each flag to the closest warning/ban record by
--   target user and timestamp (within 120 seconds). Snapshots message content
--   so evidence is visible on the Cases dashboard page even for old actions.
--
--   Safe to re-run: uses ON CONFLICT DO NOTHING on the unique constraints.

-- Step 1: Backfill evidence for flags resolved with a BAN
-- Match each ban-resolved flag to the closest ban record for the same user
INSERT INTO moderation_evidence (ban_id, flag_id, message_id, message_type, caption, file_id, file_data, created_at)
SELECT DISTINCT ON (matched.ban_id)
  matched.ban_id,
  matched.flag_id,
  matched.message_id,
  matched.message_type,
  matched.caption,
  matched.file_id,
  matched.file_data,
  matched.ban_created_at
FROM (
  SELECT DISTINCT ON (f.id)
    b.id AS ban_id,
    f.id AS flag_id,
    f.message_id,
    m.type AS message_type,
    m.caption,
    m.file_id,
    m.file_data,
    b.created_at AS ban_created_at,
    ABS(EXTRACT(EPOCH FROM (b.created_at - f.resolved_at))) AS time_diff
  FROM flags f
  JOIN messages m ON m.id = f.message_id
  JOIN bans b ON b.user_id = m.sender_user_id
    AND b.is_deleted = FALSE
    AND ABS(EXTRACT(EPOCH FROM (b.created_at - f.resolved_at))) < 120
  WHERE f.status = 'resolved'
    AND f.resolution LIKE 'User banned%'
  ORDER BY f.id, ABS(EXTRACT(EPOCH FROM (b.created_at - f.resolved_at))) ASC
) matched
ORDER BY matched.ban_id, matched.time_diff ASC
ON CONFLICT (ban_id) DO NOTHING;

-- Step 2: Backfill evidence for flags resolved with a WARNING
-- Match each warn-resolved flag to the closest warning record for the same user
INSERT INTO moderation_evidence (warning_id, flag_id, message_id, message_type, caption, file_id, file_data, created_at)
SELECT DISTINCT ON (matched.warning_id)
  matched.warning_id,
  matched.flag_id,
  matched.message_id,
  matched.message_type,
  matched.caption,
  matched.file_id,
  matched.file_data,
  matched.warning_created_at
FROM (
  SELECT DISTINCT ON (f.id)
    w.id AS warning_id,
    f.id AS flag_id,
    f.message_id,
    m.type AS message_type,
    m.caption,
    m.file_id,
    m.file_data,
    w.created_at AS warning_created_at,
    ABS(EXTRACT(EPOCH FROM (w.created_at - f.resolved_at))) AS time_diff
  FROM flags f
  JOIN messages m ON m.id = f.message_id
  JOIN warnings w ON w.user_id = m.sender_user_id
    AND w.is_deleted = FALSE
    AND ABS(EXTRACT(EPOCH FROM (w.created_at - f.resolved_at))) < 120
  WHERE f.status = 'resolved'
    AND f.resolution LIKE 'Warning issued%'
  ORDER BY f.id, ABS(EXTRACT(EPOCH FROM (w.created_at - f.resolved_at))) ASC
) matched
ORDER BY matched.warning_id, matched.time_diff ASC
ON CONFLICT (warning_id) DO NOTHING;
