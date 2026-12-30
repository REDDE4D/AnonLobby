-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- 129_add_hub_verification.sql
-- Phase 3: Hub Group required-membership gating.

BEGIN;

-- 1. Per-user verification timestamp
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS hub_verified_at TIMESTAMP WITH TIME ZONE;

CREATE INDEX IF NOT EXISTS idx_users_hub_verified_at
  ON users (hub_verified_at)
  WHERE hub_verified_at IS NOT NULL;

-- 2. Hub-related settings (federation scope)
INSERT INTO bot_settings (key, value, category, type, description, requires_restart, is_secret, scope)
VALUES
  ('hub_enabled',         'false'::jsonb, 'hub', 'boolean', 'Enforce hub-group membership before users can interact with the bot.',         false, false, 'federation'),
  ('hub_group_chat_id',   '""'::jsonb,    'hub', 'string',  'Telegram chat ID of the hub group. Bot must be a member of this group.',      false, false, 'federation'),
  ('hub_group_name',      '""'::jsonb,    'hub', 'string',  'Display name for the hub group (used in audit logs only; gate message is generic).', false, false, 'federation')
ON CONFLICT (key) DO NOTHING;

COMMIT;
