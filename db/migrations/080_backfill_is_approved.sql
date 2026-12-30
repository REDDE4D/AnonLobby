-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Backfill is_approved for whitelisted users
-- Whitelisted users bypass quotas and should be considered approved members
-- This migration ensures consistency after the fix to setWhitelist()

UPDATE users
SET is_approved = TRUE
WHERE is_whitelisted = TRUE
  AND is_approved = FALSE;

-- Log how many users were updated (for audit purposes, won't affect anything)
-- The actual count can be seen in migration logs
