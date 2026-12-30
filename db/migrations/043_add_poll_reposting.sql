-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 043: Add poll reposting functionality
-- Adds columns to track automatic and manual poll reposts

-- Add reposting columns to polls table
ALTER TABLE polls
  ADD COLUMN IF NOT EXISTS repost_interval_minutes INTEGER,
  ADD COLUMN IF NOT EXISTS last_repost_at TIMESTAMP WITH TIME ZONE,
  ADD COLUMN IF NOT EXISTS repost_count INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS max_reposts INTEGER NOT NULL DEFAULT 10,
  ADD COLUMN IF NOT EXISTS auto_repost_enabled BOOLEAN NOT NULL DEFAULT false;

-- Create index for finding polls due for repost
-- This index optimizes the cron job query for automatic reposting
CREATE INDEX IF NOT EXISTS idx_polls_due_for_repost
  ON polls(last_repost_at, repost_interval_minutes)
  WHERE auto_repost_enabled = true
    AND is_closed = false
    AND repost_count < max_reposts;

-- Comments for documentation
COMMENT ON COLUMN polls.repost_interval_minutes IS 'Interval in minutes between automatic reposts (null = disabled)';
COMMENT ON COLUMN polls.last_repost_at IS 'Timestamp of the most recent repost (null = never reposted)';
COMMENT ON COLUMN polls.repost_count IS 'Number of times this poll has been reposted';
COMMENT ON COLUMN polls.max_reposts IS 'Maximum number of reposts allowed (hard limit: 10)';
COMMENT ON COLUMN polls.auto_repost_enabled IS 'Whether automatic reposting is enabled for this poll';
