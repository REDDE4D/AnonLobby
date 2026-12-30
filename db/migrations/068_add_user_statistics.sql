-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 068: Add daily user statistics tracking
-- Created: 2026-01-14
-- Description: Creates daily_user_statistics table for tracking user account status checks and analytics

-- Create daily_user_statistics table
CREATE TABLE IF NOT EXISTS daily_user_statistics (
  id SERIAL PRIMARY KEY,
  check_date DATE NOT NULL DEFAULT CURRENT_DATE,

  -- Summary counts
  total_active_users INTEGER NOT NULL DEFAULT 0,
  total_checked INTEGER NOT NULL DEFAULT 0,
  blocked_count INTEGER NOT NULL DEFAULT 0,
  deactivated_count INTEGER NOT NULL DEFAULT 0,
  archived_count INTEGER NOT NULL DEFAULT 0,
  check_errors INTEGER NOT NULL DEFAULT 0,

  -- Detailed data (JSON for flexibility)
  blocked_users JSONB DEFAULT '[]'::jsonb, -- [{user_id, telegram_id, alias, checked_at}]
  deactivated_users JSONB DEFAULT '[]'::jsonb, -- [{user_id, telegram_id, alias, checked_at}]
  error_details JSONB DEFAULT '[]'::jsonb, -- [{user_id, error, timestamp}]

  -- Retention metrics
  day_over_day_change INTEGER DEFAULT 0, -- Change in active users from previous day
  weekly_churn_rate NUMERIC(5,2) DEFAULT 0.00, -- Percentage of users lost in last 7 days
  monthly_churn_rate NUMERIC(5,2) DEFAULT 0.00, -- Percentage of users lost in last 30 days

  -- Job metadata
  check_started_at TIMESTAMP WITH TIME ZONE NOT NULL,
  check_completed_at TIMESTAMP WITH TIME ZONE NOT NULL,
  check_duration_ms INTEGER NOT NULL, -- Duration in milliseconds

  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),

  -- Ensure one record per day
  CONSTRAINT unique_check_date UNIQUE (check_date)
);

-- Indexes for efficient querying
CREATE INDEX IF NOT EXISTS idx_daily_user_statistics_check_date
  ON daily_user_statistics(check_date DESC);
CREATE INDEX IF NOT EXISTS idx_daily_user_statistics_created_at
  ON daily_user_statistics(created_at DESC);

-- GIN indexes for JSONB columns (enables fast lookups by user_id, telegram_id)
CREATE INDEX IF NOT EXISTS idx_daily_user_statistics_blocked_users
  ON daily_user_statistics USING GIN (blocked_users);
CREATE INDEX IF NOT EXISTS idx_daily_user_statistics_deactivated_users
  ON daily_user_statistics USING GIN (deactivated_users);

-- Comments
COMMENT ON TABLE daily_user_statistics IS 'Daily snapshots of user account status checks with analytics and retention metrics';
COMMENT ON COLUMN daily_user_statistics.check_date IS 'Date of the check (one record per day)';
COMMENT ON COLUMN daily_user_statistics.total_active_users IS 'Total active users at check time (is_banned=false, alias not null)';
COMMENT ON COLUMN daily_user_statistics.total_checked IS 'Number of users successfully checked via Telegram API';
COMMENT ON COLUMN daily_user_statistics.blocked_count IS 'Number of users who blocked the bot';
COMMENT ON COLUMN daily_user_statistics.deactivated_count IS 'Number of users with deactivated accounts';
COMMENT ON COLUMN daily_user_statistics.archived_count IS 'Number of users archived during this check';
COMMENT ON COLUMN daily_user_statistics.blocked_users IS 'JSON array of blocked user details';
COMMENT ON COLUMN daily_user_statistics.deactivated_users IS 'JSON array of deactivated user details';
COMMENT ON COLUMN daily_user_statistics.day_over_day_change IS 'Change in active user count vs previous day (negative = net loss)';
COMMENT ON COLUMN daily_user_statistics.weekly_churn_rate IS 'Percentage of users lost in last 7 days';
COMMENT ON COLUMN daily_user_statistics.monthly_churn_rate IS 'Percentage of users lost in last 30 days';
COMMENT ON COLUMN daily_user_statistics.check_duration_ms IS 'Time taken to complete the check (milliseconds)';

-- Add new archive reasons for account checks
-- First check if the constraint exists before attempting to drop/recreate
DO $$
BEGIN
  -- Drop existing constraint
  ALTER TABLE archived_users DROP CONSTRAINT IF EXISTS archived_users_deletion_reason_check;

  -- Add new constraint with updated reasons (includes bot_migration, preban for forward-compat)
  ALTER TABLE archived_users ADD CONSTRAINT archived_users_deletion_reason_check
    CHECK (deletion_reason IN (
      'quota_weekly',
      'quota_initial',
      'incomplete',
      'admin_manual',
      'account_blocked_bot',
      'account_deactivated',
      'bot_migration',
      'federation_transfer',
      'preban',
      'other'
    ));
END $$;

COMMENT ON CONSTRAINT archived_users_deletion_reason_check ON archived_users IS
  'Valid deletion reasons: quota_weekly, quota_initial, incomplete, admin_manual, account_blocked_bot, account_deactivated, bot_migration, preban, other';
