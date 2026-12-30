-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 070: Enhanced Maintenance Mode System
-- Adds settings for comprehensive maintenance mode with user notifications and time tracking

-- Add new settings to bot_settings table
INSERT INTO bot_settings (key, value, category, type, description, min_value, max_value)
VALUES
  ('maintenance_reason', '"System maintenance"', 'system', 'string', 'Reason displayed during maintenance mode', null, null),
  ('maintenance_end_time', 'null', 'system', 'string', 'ISO timestamp when maintenance ends (null for indefinite)', null, null),
  ('maintenance_message_ids', '[]', 'system', 'json', 'JSONB array of {userId, messageId} for update tracking', null, null)
ON CONFLICT (key) DO NOTHING;
