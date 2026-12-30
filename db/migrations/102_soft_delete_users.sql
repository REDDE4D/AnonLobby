-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 102: Soft-delete user archival
-- Instead of hard-deleting users (which cascades to 27+ related tables),
-- mark them as archived. This preserves topic thread mappings, messages,
-- blocks, and all other FK-linked data.

-- Step 1: Add soft-delete columns to users table
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_archived BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS archived_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS archived_reason TEXT;

-- Step 2: Partial index for efficient filtering (most queries want non-archived users)
CREATE INDEX IF NOT EXISTS idx_users_is_archived ON users(is_archived) WHERE is_archived = FALSE;
