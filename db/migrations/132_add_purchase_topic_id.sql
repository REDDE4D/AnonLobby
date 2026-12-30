-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- 132_add_purchase_topic_id.sql
-- Adds purchase_topic_id to bot_settings (category 'topics', type 'string', scope 'bot').
--
-- The purchase_topic_id was missed by Phase 1 (migration 128) and the flag_topic_id
-- follow-up (migration 130). It is still env-only today (PURCHASE_TOPIC_ID via
-- config.purchaseTopicId). After this migration, purchase_topic_id can be edited
-- via the dashboard / bot /settings with PURCHASE_TOPIC_ID kept as a one-release
-- fallback (handled in dynamicSettings.ts).

BEGIN;

INSERT INTO bot_settings (key, value, category, type, description, requires_restart, is_secret, scope)
VALUES
  ('purchase_topic_id', '""'::jsonb, 'topics', 'string', 'Topic ID for archive purchase / transaction log messages.', false, false, 'bot')
ON CONFLICT (key) DO UPDATE SET
  category         = EXCLUDED.category,
  type             = EXCLUDED.type,
  description      = EXCLUDED.description,
  requires_restart = EXCLUDED.requires_restart,
  is_secret        = EXCLUDED.is_secret,
  scope            = EXCLUDED.scope;
  -- intentionally NOT updating value: preserves any production-tuned setting

COMMIT;
