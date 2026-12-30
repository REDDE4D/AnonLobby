-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 054: Add performance indexes
-- Adds missing indexes identified during codebase analysis
-- These indexes optimize frequently-used queries for polls, messages, and votes

-- Poll repost query optimization
-- Used by: src/bot/services/pollService.ts (getPollsDueForRepost)
-- Optimizes queries that check for polls ready to be reposted
CREATE INDEX IF NOT EXISTS idx_polls_repost_due
ON polls(auto_repost_enabled, is_closed, last_repost_at)
WHERE auto_repost_enabled = true AND is_closed = false;

-- Poll votes query optimization
-- Used by: src/bot/services/voteService.ts (getDistinctVoterCount, getVotesByPoll)
-- Optimizes queries that filter votes by poll_id
CREATE INDEX IF NOT EXISTS idx_poll_votes_poll_id
ON poll_votes(poll_id);

-- Message duplicate check optimization
-- Used by: src/bot/services/mediaService.ts (findRecentDuplicateMessage)
-- Optimizes queries that check for duplicate messages by sender and file
CREATE INDEX IF NOT EXISTS idx_messages_duplicate_check
ON messages(sender_user_id, file_id, created_at DESC)
WHERE is_deleted IS NULL OR is_deleted = FALSE;

-- Active messages query optimization
-- Used by: Multiple services for filtering non-deleted messages
-- Optimizes queries that filter messages by active status
CREATE INDEX IF NOT EXISTS idx_messages_active
ON messages(sender_user_id, created_at DESC)
WHERE is_deleted IS NULL OR is_deleted = FALSE;

-- Note: These indexes improve query performance for high-traffic operations
-- They are particularly important for production deployments with 1000+ users
