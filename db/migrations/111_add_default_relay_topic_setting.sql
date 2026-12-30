-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Add setting for default relay topic ID
-- When set, initial approval media is relayed to this topic instead of auto-detecting

INSERT INTO bot_settings (key, value, category, type, description, min_value, max_value) VALUES
  ('default_relay_topic_id', 'null', 'system', 'number', 'Default lobby topic ID for initial media relay (null = auto-detect first non-admin topic)', null, null)
ON CONFLICT (key) DO NOTHING;
