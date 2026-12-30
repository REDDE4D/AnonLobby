-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Add indexes for quota-related columns that are frequently queried
-- This improves performance of quota enforcement cron jobs
-- Related to CODE_QUALITY_ANALYSIS.md Issue #15

-- Index for initial quota queries (used in daily quota enforcement)
-- Partial index only covers rows where window hasn't expired yet
CREATE INDEX IF NOT EXISTS idx_users_initial_quota
ON users(initial_media_count, initial_window_expires_at)
WHERE initial_window_expires_at IS NOT NULL;

-- Index for weekly quota queries (used in daily quota enforcement)
-- Partial index only covers rows where period has started
CREATE INDEX IF NOT EXISTS idx_users_weekly_quota
ON users(weekly_media_count, weekly_period_start)
WHERE weekly_period_start IS NOT NULL;

-- Add comments explaining the indexes
COMMENT ON INDEX idx_users_initial_quota IS 'Speeds up queries for users in initial quota period. Used by daily quota enforcement cron job.';
COMMENT ON INDEX idx_users_weekly_quota IS 'Speeds up queries for users in weekly quota period. Used by daily quota enforcement cron job.';
