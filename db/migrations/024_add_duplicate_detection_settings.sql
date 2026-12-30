-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Add duplicate detection settings to relay category
-- Allows runtime configuration of duplicate media detection without restart

INSERT INTO bot_settings (key, value, category, type, description, min_value, max_value) VALUES
  ('duplicate_detection_enabled', 'true', 'relay', 'boolean', 'Enable or disable duplicate media detection', null, null),
  ('duplicate_detection_window_minutes', '30', 'relay', 'number', 'Time window in minutes for duplicate media detection', 1, 60)
ON CONFLICT (key) DO NOTHING;
