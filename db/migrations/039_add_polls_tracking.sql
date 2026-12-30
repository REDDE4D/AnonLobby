-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 039: Add polls tracking table
-- Stores metadata about polls sent to lobby members for history and analytics

-- Create polls table
CREATE TABLE IF NOT EXISTS polls (
  id SERIAL PRIMARY KEY,

  -- Creator information
  created_by_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_by_alias TEXT NOT NULL,

  -- Poll content
  question TEXT NOT NULL,
  options JSONB NOT NULL, -- Array of poll options as strings

  -- Poll settings
  is_anonymous BOOLEAN NOT NULL DEFAULT true,
  allows_multiple_answers BOOLEAN NOT NULL DEFAULT false,
  poll_type TEXT NOT NULL DEFAULT 'regular', -- 'regular' or 'quiz'
  correct_option_id INTEGER, -- 0-based index for quiz mode
  explanation TEXT, -- Quiz explanation
  close_date BIGINT, -- Unix timestamp when poll closes

  -- Delivery tracking
  sent_to_count INTEGER NOT NULL DEFAULT 0,
  failed_count INTEGER NOT NULL DEFAULT 0,

  -- Timestamps
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  sent_at TIMESTAMP WITH TIME ZONE, -- When poll was actually sent

  -- Job tracking
  job_id TEXT -- BullMQ job ID for reference
);

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_polls_created_by ON polls(created_by_user_id);
CREATE INDEX IF NOT EXISTS idx_polls_created_at ON polls(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_polls_sent_at ON polls(sent_at DESC);
CREATE INDEX IF NOT EXISTS idx_polls_poll_type ON polls(poll_type);
CREATE INDEX IF NOT EXISTS idx_polls_job_id ON polls(job_id) WHERE job_id IS NOT NULL;

-- Comments for documentation
COMMENT ON TABLE polls IS 'Tracks all polls sent to lobby members for history and analytics';
COMMENT ON COLUMN polls.created_by_user_id IS 'Database ID of the admin who created the poll';
COMMENT ON COLUMN polls.created_by_alias IS 'Alias of the admin at the time of creation (snapshot)';
COMMENT ON COLUMN polls.question IS 'The poll question text (max 300 characters)';
COMMENT ON COLUMN polls.options IS 'JSON array of poll option strings';
COMMENT ON COLUMN polls.poll_type IS 'Type of poll: regular or quiz';
COMMENT ON COLUMN polls.correct_option_id IS 'Index of correct answer for quiz polls (0-based)';
COMMENT ON COLUMN polls.explanation IS 'Explanation shown after answering quiz polls';
COMMENT ON COLUMN polls.close_date IS 'Unix timestamp when poll auto-closes (null = no deadline)';
COMMENT ON COLUMN polls.sent_to_count IS 'Number of users who successfully received the poll';
COMMENT ON COLUMN polls.failed_count IS 'Number of users who failed to receive the poll';
COMMENT ON COLUMN polls.sent_at IS 'Timestamp when poll delivery completed';
COMMENT ON COLUMN polls.job_id IS 'BullMQ job ID for tracking async delivery';
