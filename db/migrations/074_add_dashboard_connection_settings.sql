-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration: Add dashboard connection settings
-- These settings store the connection to an external multi-bot dashboard

-- Add dashboard connection settings
INSERT INTO bot_settings (key, value, category, type, description, min_value, max_value)
VALUES
  ('dashboard_url', 'null', 'system', 'string', 'URL of the connected dashboard server', NULL, NULL),
  ('dashboard_api_key', 'null', 'system', 'string', 'API key for authenticating with the dashboard', NULL, NULL),
  ('dashboard_bot_id', 'null', 'system', 'string', 'Bot ID assigned by the dashboard', NULL, NULL)
ON CONFLICT (key) DO NOTHING;
