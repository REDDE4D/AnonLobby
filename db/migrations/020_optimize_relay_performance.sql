-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 020: Optimize relay performance with critical indexes
-- Created: 2025-11-21
-- Purpose: Add missing indexes for pending_approvals to drastically improve relay query performance

-- Add index on pending_approvals for NOT EXISTS subquery optimization
-- This index is critical for the relay recipient query which checks approval status
CREATE INDEX IF NOT EXISTS idx_pending_approvals_user_status
  ON pending_approvals(user_id, status)
  WHERE status IN ('pending', 'rejected');

-- Verify blocks index exists (should have been created in migration 011)
-- If it doesn't exist, create it now
CREATE INDEX IF NOT EXISTS idx_blocks_blocker_blocked
  ON blocks(blocker_user_id, blocked_user_id);

-- Add comment explaining the performance impact
COMMENT ON INDEX idx_pending_approvals_user_status IS
  'Optimizes NOT EXISTS checks in relay recipient query. Critical for sub-100ms query performance at scale.';
