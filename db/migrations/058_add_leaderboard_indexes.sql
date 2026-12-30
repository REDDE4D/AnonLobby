-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 058: Add leaderboard performance indexes
-- Optimizes time-based queries for daily/weekly/monthly leaderboards
-- Created: 2026-01-05

-- Composite index for time-filtered media queries
-- Used by: src/bot/services/leaderboardService.ts (getLeaderboard)
-- Optimizes: SELECT sender_user_id, COUNT(*) FROM messages
--            WHERE type != 'text' AND created_at >= NOW() - INTERVAL 'X hours/days'
CREATE INDEX IF NOT EXISTS idx_messages_leaderboard_time_type
ON messages(sender_user_id, type, created_at DESC)
WHERE (is_deleted IS NULL OR is_deleted = FALSE);

-- Category-specific index for type-filtered leaderboards
-- Used by: src/bot/services/leaderboardService.ts (getLeaderboard with category filter)
-- Optimizes: SELECT sender_user_id, COUNT(*) FROM messages
--            WHERE type = 'photo' AND created_at >= NOW() - INTERVAL 'X hours/days'
CREATE INDEX IF NOT EXISTS idx_messages_type_user_time
ON messages(type, sender_user_id, created_at DESC)
WHERE (is_deleted IS NULL OR is_deleted = FALSE);

-- Note: Reputation leaderboard (all-time) uses existing indexes on users table
-- No additional index needed for reputation-based queries
