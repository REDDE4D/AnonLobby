-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- 130_add_flag_topic_id.sql
-- Adds flag_topic_id to bot_settings (category 'topics', type 'string', scope 'bot').
--
-- The flag_topic_id was missed by migration 128 which seeded approval / audit_log /
-- bot_log topic IDs. It is still env-only today (FLAG_TOPIC_ID via config.flagTopicId).
-- After this migration, flag_topic_id can be edited via the dashboard / bot /settings
-- with FLAG_TOPIC_ID kept as a one-release fallback (handled in dynamicSettings.ts).

BEGIN;

INSERT INTO bot_settings (key, value, category, type, description, requires_restart, is_secret, scope)
VALUES
  ('flag_topic_id', '""'::jsonb, 'topics', 'string', 'Topic ID for flag (report) notifications.', false, false, 'bot')
ON CONFLICT (key) DO UPDATE SET
  category         = EXCLUDED.category,
  type             = EXCLUDED.type,
  description      = EXCLUDED.description,
  requires_restart = EXCLUDED.requires_restart,
  is_secret        = EXCLUDED.is_secret,
  scope            = EXCLUDED.scope;
  -- intentionally NOT updating value: preserves any production-tuned setting

COMMIT;
