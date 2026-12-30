-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Add notification_type column to lobby_topics
-- Allows linking notification routing (flags, approvals, audit) to specific forum topics
-- NULL = regular relay topic, non-NULL = notification topic for that type

ALTER TABLE lobby_topics ADD COLUMN IF NOT EXISTS notification_type TEXT;

-- Only one topic per notification type
CREATE UNIQUE INDEX IF NOT EXISTS idx_lobby_topics_notification_type
  ON lobby_topics(notification_type) WHERE notification_type IS NOT NULL;
