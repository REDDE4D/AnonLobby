-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 025: Add notification_message_id to pending_approvals table
-- This allows us to delete the approval notification message even after bot restarts

ALTER TABLE pending_approvals
ADD COLUMN IF NOT EXISTS notification_message_id INTEGER;

-- Index for faster lookups when cleaning up approval messages
CREATE INDEX IF NOT EXISTS idx_pending_approvals_notification_message_id
ON pending_approvals(notification_message_id)
WHERE notification_message_id IS NOT NULL;
