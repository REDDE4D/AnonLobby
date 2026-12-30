-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration: Add relay identity link setting
-- Created: 2026-02-26
-- Description: Adds setting to enable clickable alias links for mods/admins
--              that link to the sender's real Telegram profile

INSERT INTO bot_settings (key, value, category, type, description, min_value, max_value) VALUES
  (
    'relay_identity_link_enabled',
    'false',
    'relay',
    'boolean',
    'When enabled, aliases in relayed messages become clickable profile links for users with view_user_info permission',
    null,
    null
  )
ON CONFLICT (key) DO NOTHING;
