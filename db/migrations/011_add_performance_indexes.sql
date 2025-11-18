-- Performance indexes for scaling to 1000+ users
-- These indexes optimize frequently-used queries in the relay and user lookup systems

-- Users table optimizations
-- Composite index for getRecipientsForRelay query (most critical for scaling)
CREATE INDEX IF NOT EXISTS idx_users_relay_recipients
  ON users(is_banned, alias, id, initial_media_count, is_whitelisted, last_active_at DESC)
  WHERE is_banned = FALSE AND alias IS NOT NULL;

-- Index for active user lookups (used in member lists and stats)
CREATE INDEX IF NOT EXISTS idx_users_active
  ON users(is_banned, alias, last_active_at DESC)
  WHERE is_banned = FALSE AND alias IS NOT NULL;

-- Index for quota enforcement queries
CREATE INDEX IF NOT EXISTS idx_users_initial_quota
  ON users(initial_media_count, is_whitelisted, initial_window_expires_at)
  WHERE is_banned = FALSE;

-- Index for weekly quota checks
CREATE INDEX IF NOT EXISTS idx_users_weekly_quota
  ON users(weekly_period_start, weekly_media_count, is_whitelisted)
  WHERE is_banned = FALSE AND is_whitelisted = FALSE;

-- Index for user reputation/rank calculations
CREATE INDEX IF NOT EXISTS idx_users_reputation ON users(reputation DESC);

-- Blocks table optimizations
-- Covering index for relay block checks (avoids table lookups)
CREATE INDEX IF NOT EXISTS idx_blocks_relay_check
  ON blocks(blocker_user_id, blocked_user_id, id);

-- Messages table optimizations
-- Index for recent message queries with sender info
CREATE INDEX IF NOT EXISTS idx_messages_recent_by_sender
  ON messages(sender_user_id, created_at DESC);

-- Index for media group message lookups
CREATE INDEX IF NOT EXISTS idx_messages_media_group_sender
  ON messages(sender_user_id, media_group_id, created_at DESC)
  WHERE media_group_id IS NOT NULL;

-- Index for message type filtering (useful for statistics)
CREATE INDEX IF NOT EXISTS idx_messages_type_created
  ON messages(type, created_at DESC);

-- Relayed messages table optimizations
-- Index for cleanup operations (deleting old relayed messages)
CREATE INDEX IF NOT EXISTS idx_relayed_messages_created
  ON relayed_messages(created_at DESC);

-- Composite index for sender-based cleanup
CREATE INDEX IF NOT EXISTS idx_relayed_messages_sender_lookup
  ON relayed_messages(message_id, recipient_user_id);

-- Pending approvals optimizations (if table exists from migration 002)
DO $$
BEGIN
  IF EXISTS (
    SELECT FROM information_schema.tables
    WHERE table_name = 'pending_approvals'
  ) THEN
    -- Index for fast approval status checks in relay queries
    CREATE INDEX IF NOT EXISTS idx_pending_approvals_status_user
      ON pending_approvals(user_id, status);

    -- Index for pending approval lookups
    CREATE INDEX IF NOT EXISTS idx_pending_approvals_pending
      ON pending_approvals(status, created_at DESC)
      WHERE status = 'pending';
  END IF;
END $$;

-- Warnings/bans/kicks optimizations for moderation queries
CREATE INDEX IF NOT EXISTS idx_warnings_user_active
  ON warnings(user_id, created_at DESC)
  WHERE is_deleted = FALSE;

CREATE INDEX IF NOT EXISTS idx_bans_user_active
  ON bans(user_id, created_at DESC)
  WHERE is_deleted = FALSE;

CREATE INDEX IF NOT EXISTS idx_kicks_user_active
  ON kicks(user_id, created_at DESC)
  WHERE is_deleted = FALSE;

-- Flags table optimization for open flag queries
CREATE INDEX IF NOT EXISTS idx_flags_open
  ON flags(status, created_at DESC)
  WHERE status = 'open';

-- Analyze all tables to update statistics for query planner
ANALYZE users;
ANALYZE messages;
ANALYZE blocks;
ANALYZE relayed_messages;
ANALYZE warnings;
ANALYZE bans;
ANALYZE kicks;
ANALYZE flags;

-- Vacuum tables to reclaim space and update statistics
VACUUM ANALYZE users;
VACUUM ANALYZE messages;
VACUUM ANALYZE blocks;
VACUUM ANALYZE relayed_messages;
