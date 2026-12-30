-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration: Add content restriction settings
-- Description: Adds global message and media restriction toggles to bot_settings table
-- Date: 2025-12-22

-- Add content restriction settings
INSERT INTO bot_settings (key, value, category, type, description, min_value, max_value) VALUES
  ('messages_restricted', 'false', 'system', 'boolean', 'Block all text messages except from mods, admins, and whitelisted users', null, null),
  ('media_restricted', 'false', 'system', 'boolean', 'Block all media except from mods, admins, and whitelisted users', null, null)
ON CONFLICT (key) DO NOTHING;
