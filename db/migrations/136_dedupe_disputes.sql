-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- 136_dedupe_disputes.sql
-- Dedicated review surface for cross-user dedupe disputes.
-- Replaces the "createFlag from dispute" path added in cross-user dedupe Phase 2/3.
--
-- Note: messages.id and files.id are SERIAL (INTEGER), so FK columns use INTEGER.
-- admin_notification_message_id is a Telegram API message ID (not a DB row), kept as BIGINT.

BEGIN;

-- 1. Status enum
DO $$ BEGIN
  CREATE TYPE dispute_status AS ENUM ('open', 'confirmed_duplicate', 'whitelisted', 'dismissed');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 2. dedupe_disputes (long-lived)
CREATE TABLE IF NOT EXISTS dedupe_disputes (
  id BIGSERIAL PRIMARY KEY,
  disputer_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  original_sender_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  previous_message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  previous_file_id INTEGER REFERENCES files(id) ON DELETE SET NULL,
  new_file_id INTEGER REFERENCES files(id) ON DELETE SET NULL,
  tier SMALLINT NOT NULL CHECK (tier IN (1, 2)),
  status dispute_status NOT NULL DEFAULT 'open',
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  resolved_at TIMESTAMP WITH TIME ZONE,
  resolved_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  resolution_note TEXT,
  admin_notification_message_id BIGINT,
  admin_notification_chat_id TEXT,
  UNIQUE (disputer_user_id, previous_message_id)
);

CREATE INDEX IF NOT EXISTS idx_dedupe_disputes_status_created
  ON dedupe_disputes(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_dedupe_disputes_original_sender
  ON dedupe_disputes(original_sender_user_id);

-- 3. dispute_candidates (short-lived; tier-1 only)
CREATE TABLE IF NOT EXISTS dispute_candidates (
  id BIGSERIAL PRIMARY KEY,
  telegram_file_id TEXT NOT NULL,
  telegram_file_unique_id TEXT NOT NULL,
  mime_type TEXT,
  media_type TEXT NOT NULL,
  sender_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  previous_message_id INTEGER NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  previous_file_id INTEGER REFERENCES files(id) ON DELETE SET NULL,
  tier SMALLINT NOT NULL CHECK (tier IN (1, 2)),
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMP WITH TIME ZONE NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_dispute_candidates_expires
  ON dispute_candidates(expires_at);

COMMIT;
