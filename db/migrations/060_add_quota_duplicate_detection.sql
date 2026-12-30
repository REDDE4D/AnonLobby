-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Add day-based duplicate detection for quota gaming prevention
-- Allows configurable time windows in days (0-90 days, where 0 = unlimited/permanent)

INSERT INTO bot_settings (key, value, category, type, description, min_value, max_value) VALUES
  ('duplicate_detection_window_days', '7', 'quotas', 'number',
   'Block duplicate media for this many days (0 = permanent/unlimited)', 0, 90)
ON CONFLICT (key) DO NOTHING;
