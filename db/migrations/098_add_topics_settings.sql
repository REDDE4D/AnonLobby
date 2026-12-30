-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Settings for the native Telegram forum topics feature
-- topics_enabled: master toggle (default off)
-- topics_*_routing: per-notification-type routing (admin_group, private_topics, or both)

INSERT INTO bot_settings (key, value, category, type, description, min_value, max_value) VALUES
  ('topics_enabled', 'false', 'system', 'boolean', 'Enable native Telegram forum topics in bot private chats', null, null),
  ('topics_approval_routing', '"admin_group"', 'system', 'string', 'Where to send approval notifications: admin_group, private_topics, or both', null, null),
  ('topics_flag_routing', '"admin_group"', 'system', 'string', 'Where to send flag notifications: admin_group, private_topics, or both', null, null),
  ('topics_audit_routing', '"admin_group"', 'system', 'string', 'Where to send audit log entries: admin_group, private_topics, or both', null, null)
ON CONFLICT (key) DO NOTHING;
