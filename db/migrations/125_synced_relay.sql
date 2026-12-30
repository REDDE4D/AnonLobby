-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- 125_synced_relay.sql
-- Adds origin tracking to relayed_messages and an inbox dedup table for
-- bot-to-bot fanout idempotency. Both are no-ops for federations that
-- never enable synced relay (columns nullable, table grows only when used).

BEGIN;

ALTER TABLE relayed_messages
  ADD COLUMN IF NOT EXISTS origin_bot_id TEXT,
  ADD COLUMN IF NOT EXISTS origin_message_id BIGINT;

CREATE INDEX IF NOT EXISTS idx_relayed_messages_origin
  ON relayed_messages (origin_bot_id, origin_message_id)
  WHERE origin_bot_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS federation_inbox_dedup (
  origin_bot_id      TEXT        NOT NULL,
  origin_message_id  BIGINT      NOT NULL,
  received_at        TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  PRIMARY KEY (origin_bot_id, origin_message_id)
);

CREATE INDEX IF NOT EXISTS idx_federation_inbox_dedup_received_at
  ON federation_inbox_dedup (received_at);

COMMIT;
