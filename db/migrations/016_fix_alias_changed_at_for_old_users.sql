-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Fix alias_changed_at for old users who joined before this column was added
-- This ensures all users are subject to the 7-day cooldown on alias changes
-- Related to CODE_QUALITY_ANALYSIS.md Issue #13

-- Set alias_changed_at to joined_at for users where it's NULL
-- This prevents old users from having unlimited alias changes
UPDATE users
SET alias_changed_at = joined_at
WHERE alias_changed_at IS NULL AND alias IS NOT NULL;

-- Add comment explaining the fix
COMMENT ON COLUMN users.alias_changed_at IS 'Timestamp of last alias change. Used to enforce 7-day cooldown. Defaults to joined_at for users who set alias before this tracking was added.';
