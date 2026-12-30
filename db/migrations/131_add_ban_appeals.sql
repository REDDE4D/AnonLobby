-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- 131_add_ban_appeals.sql
-- Phase 4: ban appeals table and related settings.
--
-- Adds the ban_appeals table (pending|approved|rejected) plus three new bot_settings
-- rows: appeal_enabled, appeal_cooldown_hours, appeals_topic_id. The 'appeals'
-- category was already added to setting_category in migration 127.

BEGIN;

-- 1. Status enum
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'appeal_status') THEN
    CREATE TYPE appeal_status AS ENUM ('pending', 'approved', 'rejected');
  END IF;
END$$;

-- 2. Table
CREATE TABLE IF NOT EXISTS ban_appeals (
  id              SERIAL PRIMARY KEY,
  user_id         BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason          TEXT NOT NULL,
  status          appeal_status NOT NULL DEFAULT 'pending',
  decision_reason TEXT,
  decided_by      BIGINT,
  created_at      TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  decided_at      TIMESTAMP WITH TIME ZONE
);

CREATE INDEX IF NOT EXISTS idx_ban_appeals_user_status_created
  ON ban_appeals (user_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_ban_appeals_status_created
  ON ban_appeals (status, created_at DESC);

-- 3. Settings (uses 'number' setting_type per the enum defined in migration 021).
INSERT INTO bot_settings (key, value, category, type, description, requires_restart, is_secret, scope, min_value, max_value)
VALUES
  ('appeal_enabled',         'true'::jsonb, 'appeals', 'boolean', 'Enable the /appeal command for permanently-banned users.', false, false, 'bot', NULL, NULL),
  ('appeal_cooldown_hours',  '24'::jsonb,   'appeals', 'number',  'Hours a user must wait between rejected appeals.',         false, false, 'bot', 1,    720),
  ('appeals_topic_id',       '""'::jsonb,   'topics',  'string',  'Forum topic ID in the admin group where appeals are posted.', false, false, 'bot', NULL, NULL)
ON CONFLICT (key) DO NOTHING;

COMMIT;
