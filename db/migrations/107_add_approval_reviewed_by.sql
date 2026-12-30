-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 107: Add reviewed_by_admin_id to pending_approvals
-- Tracks which admin approved or rejected each approval request

ALTER TABLE pending_approvals
ADD COLUMN IF NOT EXISTS reviewed_by_admin_id INTEGER REFERENCES users(id) ON DELETE SET NULL;

-- Index for lookups by reviewer
CREATE INDEX IF NOT EXISTS idx_pending_approvals_reviewed_by ON pending_approvals(reviewed_by_admin_id)
WHERE reviewed_by_admin_id IS NOT NULL;
