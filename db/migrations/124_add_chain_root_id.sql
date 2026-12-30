-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 124: Add chain_root_id to messages for conversation/reply priority
-- See docs/superpowers/specs/2026-04-24-conversation-reply-priority-design.md

ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS chain_root_id INTEGER
  REFERENCES messages(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_messages_chain_root_recent
  ON messages(chain_root_id, id DESC)
  WHERE chain_root_id IS NOT NULL;

COMMENT ON COLUMN messages.chain_root_id IS
  'Points to the first message of a reply chain. NULL for chain roots and standalone messages. Populated on insert from parent.chain_root_id ?? parent.id when reply_to_message_id is set.';
