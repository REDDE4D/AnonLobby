-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration: Add username blocking setting
-- Created: 2025-12-25
-- Description: Adds configurable username blocking setting to bot_settings table
-- Regular users cannot post Telegram usernames; mods/admins can

INSERT INTO bot_settings (key, value, category, type, description) VALUES
  (
    'username_blocking_enabled',
    'true',
    'relay',
    'boolean',
    'Block Telegram usernames (@username) in messages from regular users. Mods and admins can always post usernames.'
  )
ON CONFLICT (key) DO NOTHING;
