-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 089: Add scheduled announcements
-- Created: 2026-02-17
-- Description: Persistent scheduled announcements for dashboard

CREATE TABLE IF NOT EXISTS scheduled_announcements (
  id SERIAL PRIMARY KEY,
  message TEXT NOT NULL,
  scheduled_at TIMESTAMP WITH TIME ZONE NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending',
  created_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_by_alias VARCHAR(64),
  created_by_telegram_id BIGINT,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  sent_at TIMESTAMP WITH TIME ZONE,
  canceled_at TIMESTAMP WITH TIME ZONE,
  job_id TEXT,
  error_message TEXT
);

-- Index for the cron job query (find pending announcements due now)
CREATE INDEX IF NOT EXISTS idx_scheduled_announcements_pending_due
  ON scheduled_announcements (scheduled_at)
  WHERE status = 'pending';

-- Index for listing by status
CREATE INDEX IF NOT EXISTS idx_scheduled_announcements_status
  ON scheduled_announcements (status, created_at DESC);
