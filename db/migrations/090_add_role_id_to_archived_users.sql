-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 090: Add role_id to archived_users table
-- Created: 2026-02-19
-- Description: Adds role_id FK column to archived_users for custom roles support.
--   Backfills from the existing role TEXT column by matching against the roles table.

-- Step 1: Add nullable role_id column
ALTER TABLE archived_users ADD COLUMN IF NOT EXISTS role_id INTEGER REFERENCES roles(id) ON DELETE SET NULL;

-- Step 2: Backfill role_id from existing role text column
UPDATE archived_users SET role_id = r.id
FROM roles r
WHERE archived_users.role = r.name
  AND archived_users.role_id IS NULL;

-- Step 3: Create index
CREATE INDEX IF NOT EXISTS idx_archived_users_role_id ON archived_users(role_id);
