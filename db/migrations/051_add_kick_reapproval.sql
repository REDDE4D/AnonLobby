-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 051: Add kick re-approval tracking
-- Adds a flag to track users who need to go through re-approval after being kicked

-- Add needs_reapproval column to users table
ALTER TABLE users ADD COLUMN IF NOT EXISTS needs_reapproval BOOLEAN NOT NULL DEFAULT FALSE;

-- Add index for performance on relay middleware checks
CREATE INDEX IF NOT EXISTS idx_users_needs_reapproval ON users(needs_reapproval) WHERE needs_reapproval = TRUE;

-- Add comment for documentation
COMMENT ON COLUMN users.needs_reapproval IS 'Flag indicating user needs to go through re-approval process (e.g., after being kicked)';
