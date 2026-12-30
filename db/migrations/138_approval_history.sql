-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- 138_approval_history.sql
-- Dashboard Approval History feature.
-- Adds:
--   - pending_approvals.rejection_reason_id / rejection_reason_text
--     (reliable per-approval reason snapshot; today the reason only lives in
--      user_removals keyed by telegram_id, which is a fragile join)
--   - approval_review_notes table (Phase 2 audit notes; created now to avoid a
--     second migration)
--   - best-effort backfill of rejection_reason_text for existing rejected rows

BEGIN;

-- 1. Reason columns on pending_approvals
ALTER TABLE pending_approvals
  ADD COLUMN IF NOT EXISTS rejection_reason_id INTEGER
    REFERENCES rejection_reasons(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS rejection_reason_text TEXT;

-- 2. Audit notes table (Phase 2)
CREATE TABLE IF NOT EXISTS approval_review_notes (
  id          SERIAL PRIMARY KEY,
  approval_id INTEGER NOT NULL REFERENCES pending_approvals(id) ON DELETE CASCADE,
  admin_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  note        TEXT NOT NULL,
  created_at  TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_approval_review_notes_approval_id
  ON approval_review_notes(approval_id);

-- 3. Best-effort backfill: for each rejected approval with no reason yet, copy the
-- reason_text from the most recent matching 'rejected' user_removals row for the
-- same telegram_id. Rows with no match remain NULL.
UPDATE pending_approvals pa
SET rejection_reason_text = sub.reason_text
FROM (
  SELECT DISTINCT ON (ur.telegram_id) ur.telegram_id, ur.reason_text
  FROM user_removals ur
  WHERE ur.reason = 'rejected' AND ur.reason_text IS NOT NULL
  ORDER BY ur.telegram_id, ur.removed_at DESC
) sub
JOIN users u ON u.telegram_id = sub.telegram_id
WHERE pa.user_id = u.id
  AND pa.status = 'rejected'
  AND pa.rejection_reason_text IS NULL;

COMMIT;
