-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 104: Track notification messages sent to staff private topics
-- These records allow editing/updating notifications in all staff members'
-- private chat topics when an approval or flag is resolved.

CREATE TABLE IF NOT EXISTS staff_notification_messages (
  id SERIAL PRIMARY KEY,
  notification_type VARCHAR(20) NOT NULL,  -- 'approval' or 'flag'
  entity_id INTEGER NOT NULL,              -- approval_id or flag_id
  telegram_id BIGINT NOT NULL,             -- staff user's telegram_id (chat_id)
  message_id INTEGER NOT NULL,             -- Telegram message_id in the staff user's chat
  thread_id INTEGER,                       -- forum topic thread ID (if any)
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- Index for efficient lookup when editing/deleting notification messages
CREATE INDEX IF NOT EXISTS idx_staff_notif_lookup
  ON staff_notification_messages(notification_type, entity_id);

-- Cleanup old records periodically (via cron or manual)
-- Records older than 30 days are unlikely to need editing
