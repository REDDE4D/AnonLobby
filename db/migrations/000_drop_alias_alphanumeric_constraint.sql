-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 000: Drop alias_has_alphanumeric constraint if it exists
-- This must run BEFORE other migrations that UPDATE users, because the constraint
-- (created by a previous run of 118) would block updates to non-Latin aliases.
-- The alphanumeric requirement is enforced at application level instead.
-- Safe to run on fresh databases (skips if users table doesn't exist yet).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'users') THEN
    ALTER TABLE users DROP CONSTRAINT IF EXISTS alias_has_alphanumeric;
  END IF;
END $$;
