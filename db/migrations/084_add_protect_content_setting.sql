-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration: Add protect_content relay settings
-- Description: Adds content protection toggle and per-role exemptions
-- When enabled, relayed messages have protect_content: true preventing forwarding/copying/saving
-- Date: 2025-02-16

INSERT INTO bot_settings (key, value, category, type, description, min_value, max_value) VALUES
  ('protect_content', 'false', 'relay', 'boolean', 'Prevent users from forwarding, copying text, or saving media from relayed messages', null, null),
  ('protect_content_exempt_admins', 'true', 'relay', 'boolean', 'Allow admins to forward relayed messages when protect_content is enabled', null, null),
  ('protect_content_exempt_mods', 'true', 'relay', 'boolean', 'Allow mods to forward relayed messages when protect_content is enabled', null, null),
  ('protect_content_exempt_whitelisted', 'true', 'relay', 'boolean', 'Allow whitelisted users to forward relayed messages when protect_content is enabled', null, null)
ON CONFLICT (key) DO NOTHING;
