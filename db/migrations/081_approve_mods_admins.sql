-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 081: Ensure all mods and admins have is_approved = TRUE
-- Created: 2026-02-05
-- Description: Mods and admins must be approved to receive relayed messages
--              and be able to perform moderation actions (delete, warn, etc.)
--              This fixes the bug where mod actions fail because the mod/admin
--              has no message mappings (they weren't receiving relayed messages).

-- Set is_approved = TRUE for all mods and admins
UPDATE users
SET is_approved = TRUE
WHERE role IN ('mod', 'admin')
  AND (is_approved = FALSE OR is_approved IS NULL);

-- Log how many users were updated
-- (The actual count will appear in migration output)
