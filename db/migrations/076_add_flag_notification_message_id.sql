-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration: Add notification_message_id to flags table
-- Purpose: Track Telegram message IDs for flag notifications so they can be updated
--          when flags are resolved via the dashboard API

-- Add column to store the Telegram message ID of the flag notification in admin group
ALTER TABLE flags
ADD COLUMN IF NOT EXISTS notification_message_id INTEGER;

-- Add index for efficient lookups when updating notification messages
CREATE INDEX IF NOT EXISTS idx_flags_notification_message_id
ON flags(notification_message_id)
WHERE notification_message_id IS NOT NULL;

-- Add a comment for documentation
COMMENT ON COLUMN flags.notification_message_id IS
'Telegram message ID of the flag notification sent to admin group, used for editing the message when the flag is resolved';
