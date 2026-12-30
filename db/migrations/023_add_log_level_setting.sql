-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Add log_level setting to bot_settings table
-- Allows runtime changes to logger level without restart

-- Insert log_level setting in system category
INSERT INTO bot_settings (key, value, category, type, description, min_value, max_value) VALUES
  ('log_level', '"info"', 'system', 'string', 'Logger level (error, warn, info, debug)', null, null)
ON CONFLICT (key) DO NOTHING;
