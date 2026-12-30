-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Add updated_at column to pending_approvals for tracking when approval status changes
-- This supports optimistic locking for race condition prevention

-- Add updated_at column
ALTER TABLE pending_approvals
ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP WITH TIME ZONE;

-- Set initial value to created_at for existing records
UPDATE pending_approvals
SET updated_at = created_at
WHERE updated_at IS NULL;

-- Add index on status for efficient querying of pending approvals
-- (This may already exist from migration 002, IF NOT EXISTS ensures no error)
CREATE INDEX IF NOT EXISTS idx_pending_approvals_status_updated ON pending_approvals(status, updated_at DESC);

-- Add comment explaining the optimistic locking pattern
COMMENT ON COLUMN pending_approvals.updated_at IS 'Timestamp of last status update. Used for optimistic locking to prevent race conditions when multiple admins click approve/reject simultaneously.';
