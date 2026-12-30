-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Add alias_changed_at column to track when users last changed their alias
-- This enables enforcement of the 7-day cooldown period

-- Add column only if it doesn't exist (idempotent)
DO $$ BEGIN
    ALTER TABLE users ADD COLUMN alias_changed_at TIMESTAMP WITH TIME ZONE;
EXCEPTION
    WHEN duplicate_column THEN
        -- Column already exists, do nothing
        NULL;
END $$;

-- Set initial value to joined_at for existing users (or NOW if joined_at is null)
-- Only update rows where alias_changed_at is NULL (skip already set values)
UPDATE users
SET alias_changed_at = COALESCE(joined_at, NOW())
WHERE alias IS NOT NULL
  AND alias_changed_at IS NULL;

-- Create index for efficient querying
CREATE INDEX IF NOT EXISTS idx_users_alias_changed_at ON users(alias_changed_at);
