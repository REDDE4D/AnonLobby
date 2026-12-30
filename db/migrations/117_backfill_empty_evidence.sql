-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 117: Backfill empty moderation_evidence records
-- Created: 2026-04-03
-- Description:
--   Fixes evidence records that were created with NULL content fields because
--   captureEvidence was called without a messageId. Two strategies:
--
--   1. Evidence has flag_id: look up the flag's message_id and populate from messages table
--   2. Evidence has no flag_id but the warning/ban has a matching flag within 120s:
--      find the flag, get its message, and populate
--
--   Safe to re-run: only updates rows where message_type IS NULL (empty content).

-- Strategy 1: Evidence already has flag_id — use the flag's message to fill content
UPDATE moderation_evidence me
SET
  message_id = f.message_id,
  message_type = m.type,
  caption = m.caption,
  file_id = m.file_id,
  file_data = m.file_data
FROM flags f
JOIN messages m ON m.id = f.message_id
WHERE me.flag_id = f.id
  AND me.message_type IS NULL
  AND f.message_id IS NOT NULL;

-- Strategy 2a: Warnings without flag_id — find closest flag for same user within 120s
UPDATE moderation_evidence me
SET
  flag_id = sub.flag_id,
  message_id = sub.message_id,
  message_type = sub.message_type,
  caption = sub.caption,
  file_id = sub.file_id,
  file_data = sub.file_data
FROM (
  SELECT DISTINCT ON (me2.id)
    me2.id AS evidence_id,
    f.id AS flag_id,
    f.message_id,
    m.type AS message_type,
    m.caption,
    m.file_id,
    m.file_data
  FROM moderation_evidence me2
  JOIN warnings w ON w.id = me2.warning_id
  JOIN flags f ON f.status = 'resolved'
    AND f.message_id IS NOT NULL
  JOIN messages m ON m.id = f.message_id
    AND m.sender_user_id = w.user_id
  WHERE me2.message_type IS NULL
    AND me2.flag_id IS NULL
    AND me2.warning_id IS NOT NULL
    AND ABS(EXTRACT(EPOCH FROM (w.created_at - f.resolved_at))) < 120
  ORDER BY me2.id, ABS(EXTRACT(EPOCH FROM (w.created_at - f.resolved_at))) ASC
) sub
WHERE me.id = sub.evidence_id
  AND me.message_type IS NULL;

-- Strategy 2b: Bans without flag_id — find closest flag for same user within 120s
UPDATE moderation_evidence me
SET
  flag_id = sub.flag_id,
  message_id = sub.message_id,
  message_type = sub.message_type,
  caption = sub.caption,
  file_id = sub.file_id,
  file_data = sub.file_data
FROM (
  SELECT DISTINCT ON (me2.id)
    me2.id AS evidence_id,
    f.id AS flag_id,
    f.message_id,
    m.type AS message_type,
    m.caption,
    m.file_id,
    m.file_data
  FROM moderation_evidence me2
  JOIN bans b ON b.id = me2.ban_id
  JOIN flags f ON f.status = 'resolved'
    AND f.message_id IS NOT NULL
  JOIN messages m ON m.id = f.message_id
    AND m.sender_user_id = b.user_id
  WHERE me2.message_type IS NULL
    AND me2.flag_id IS NULL
    AND me2.ban_id IS NOT NULL
    AND ABS(EXTRACT(EPOCH FROM (b.created_at - f.resolved_at))) < 120
  ORDER BY me2.id, ABS(EXTRACT(EPOCH FROM (b.created_at - f.resolved_at))) ASC
) sub
WHERE me.id = sub.evidence_id
  AND me.message_type IS NULL;

-- Strategy 3: For warns/bans done via reply (no flag), find the user's most recent
-- message before the moderation action as likely evidence
-- Warning evidence from most recent message
UPDATE moderation_evidence me
SET
  message_id = sub.message_id,
  message_type = sub.message_type,
  caption = sub.caption,
  file_id = sub.file_id,
  file_data = sub.file_data
FROM (
  SELECT DISTINCT ON (me2.id)
    me2.id AS evidence_id,
    m.id AS message_id,
    m.type AS message_type,
    m.caption,
    m.file_id,
    m.file_data
  FROM moderation_evidence me2
  JOIN warnings w ON w.id = me2.warning_id
  JOIN messages m ON m.sender_user_id = w.user_id
    AND m.created_at <= w.created_at
    AND m.created_at >= w.created_at - INTERVAL '5 minutes'
  WHERE me2.message_type IS NULL
    AND me2.warning_id IS NOT NULL
  ORDER BY me2.id, m.created_at DESC
) sub
WHERE me.id = sub.evidence_id
  AND me.message_type IS NULL;

-- Ban evidence from most recent message
UPDATE moderation_evidence me
SET
  message_id = sub.message_id,
  message_type = sub.message_type,
  caption = sub.caption,
  file_id = sub.file_id,
  file_data = sub.file_data
FROM (
  SELECT DISTINCT ON (me2.id)
    me2.id AS evidence_id,
    m.id AS message_id,
    m.type AS message_type,
    m.caption,
    m.file_id,
    m.file_data
  FROM moderation_evidence me2
  JOIN bans b ON b.id = me2.ban_id
  JOIN messages m ON m.sender_user_id = b.user_id
    AND m.created_at <= b.created_at
    AND m.created_at >= b.created_at - INTERVAL '5 minutes'
  WHERE me2.message_type IS NULL
    AND me2.ban_id IS NOT NULL
  ORDER BY me2.id, m.created_at DESC
) sub
WHERE me.id = sub.evidence_id
  AND me.message_type IS NULL;
