-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Add bot log routing setting for private topics
-- Allows routing bot log entries to staff private topic chats

INSERT INTO bot_settings (key, value, category, type, description, min_value, max_value) VALUES
  ('topics_botlog_routing', '"admin_group"', 'system', 'string', 'Where to send bot log entries: admin_group, private_topics, or both', null, null)
ON CONFLICT (key) DO NOTHING;
