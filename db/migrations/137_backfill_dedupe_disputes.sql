-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- 137_backfill_dedupe_disputes.sql
-- One-shot backfill: convert legacy "Cross-user duplicate dispute" open flags
-- to dedupe_disputes rows so reviewers see them in the new UI.
--
-- Idempotent via dedupe_disputes' UNIQUE (disputer_user_id, previous_message_id).
-- The originating flags are marked dismissed so they no longer appear in the
-- open-flags queue; their existence as dispute rows is the canonical record.
--
-- Resolution-text column confirmed as `resolution` (TEXT), added in migration 077.

BEGIN;

WITH legacy AS (
  SELECT
    f.id                     AS flag_id,
    f.flagged_by_user_id     AS disputer,
    f.message_id             AS previous_message_id,
    m.sender_user_id         AS original_sender,
    NULLIF(
      (regexp_match(f.reason, 'newFileId=(\d+)'))[1], ''
    )::INTEGER               AS new_fid,
    NULLIF(
      (regexp_match(f.reason, 'previousFileId=(\d+)'))[1], ''
    )::INTEGER               AS prev_fid
  FROM flags f
  JOIN messages m ON m.id = f.message_id
  WHERE f.status = 'open'
    AND f.reason LIKE 'Cross-user duplicate dispute:%'
),
inserted AS (
  INSERT INTO dedupe_disputes
    (disputer_user_id, original_sender_user_id, previous_message_id,
     previous_file_id, new_file_id, tier, status)
  SELECT
    disputer,
    original_sender,
    previous_message_id,
    prev_fid,
    new_fid,
    -- tier 2 when both file IDs are present (pHash match), tier 1 otherwise
    CASE WHEN prev_fid IS NOT NULL AND new_fid IS NOT NULL THEN 2 ELSE 1 END,
    'open'
  FROM legacy
  ON CONFLICT (disputer_user_id, previous_message_id) DO NOTHING
  RETURNING id
)
UPDATE flags f
   SET status      = 'dismissed',
       resolution  = 'migrated to dispute system',
       resolved_at = NOW()
 WHERE f.id IN (SELECT flag_id FROM legacy);

COMMIT;
