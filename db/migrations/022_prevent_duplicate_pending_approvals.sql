-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 022: Prevent Duplicate Pending Approvals
-- This migration adds a unique partial index to prevent race conditions
-- that could create multiple pending approval requests for the same user.
--
-- The index ensures only one pending approval can exist per user at a time,
-- while allowing multiple approved/rejected approvals in history.

-- Create unique partial index on user_id where status is 'pending'
-- This prevents concurrent approval requests from creating duplicates
CREATE UNIQUE INDEX IF NOT EXISTS idx_pending_approvals_unique_user_pending
ON pending_approvals (user_id)
WHERE status = 'pending';

-- Note: This doesn't affect existing duplicate records. To clean those up,
-- run: DELETE FROM pending_approvals WHERE id IN (
--        SELECT id FROM (
--          SELECT id, ROW_NUMBER() OVER (PARTITION BY user_id, status
--                                        ORDER BY created_at) as rn
--          FROM pending_approvals WHERE status = 'pending'
--        ) t WHERE rn > 1
--      );
