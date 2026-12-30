-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration: Add sticker and GIF restriction settings
-- Description: Adds granular toggles to block stickers and GIFs/animations in relay
-- Date: 2026-03-30

INSERT INTO bot_settings (key, value, category, type, description, min_value, max_value) VALUES
  ('stickers_restricted', 'false', 'system', 'boolean', 'Block stickers except from mods, admins, and whitelisted users', null, null),
  ('gifs_restricted', 'false', 'system', 'boolean', 'Block GIFs/animations except from mods, admins, and whitelisted users', null, null)
ON CONFLICT (key) DO NOTHING;
