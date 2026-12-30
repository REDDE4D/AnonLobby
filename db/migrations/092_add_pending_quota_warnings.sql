-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 092: Add pending quota warnings table
-- 12-hour pre-removal warning system for weekly quota enforcement
-- Users must acknowledge the warning before they can send/receive messages

CREATE TABLE IF NOT EXISTS pending_quota_warnings (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  weekly_period_start TIMESTAMP WITH TIME ZONE NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  acknowledged_at TIMESTAMP WITH TIME ZONE,
  notification_message_id INTEGER,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),

  CONSTRAINT uq_quota_warning_user_period UNIQUE (user_id, weekly_period_start),
  CONSTRAINT pending_quota_warning_status CHECK (status IN ('pending', 'acknowledged'))
);

CREATE INDEX IF NOT EXISTS idx_pending_quota_warnings_user
  ON pending_quota_warnings(user_id);

CREATE INDEX IF NOT EXISTS idx_pending_quota_warnings_user_pending
  ON pending_quota_warnings(user_id, status)
  WHERE status = 'pending';
