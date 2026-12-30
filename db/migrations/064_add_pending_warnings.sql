-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration: Add pending warnings table for interactive warning system
-- Allows users to accept/reject warnings with different consequences

-- Track interactive warning state
CREATE TABLE IF NOT EXISTS pending_warnings (
  id SERIAL PRIMARY KEY,
  warning_id INTEGER NOT NULL REFERENCES warnings(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending', -- 'pending', 'accepted', 'rejected'
  responded_at TIMESTAMP WITH TIME ZONE,
  unblock_at TIMESTAMP WITH TIME ZONE, -- NOW() + 30 minutes when accepted
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),

  CONSTRAINT pending_warning_status CHECK (status IN ('pending', 'accepted', 'rejected'))
);

-- Indexes for fast lookups
CREATE INDEX IF NOT EXISTS idx_pending_warnings_user ON pending_warnings(user_id);
CREATE INDEX IF NOT EXISTS idx_pending_warnings_status ON pending_warnings(status);
CREATE INDEX IF NOT EXISTS idx_pending_warnings_unblock_at ON pending_warnings(unblock_at)
  WHERE unblock_at IS NOT NULL;

-- Composite index for checking active pending warnings
CREATE INDEX IF NOT EXISTS idx_pending_warnings_user_pending ON pending_warnings(user_id, status)
  WHERE status = 'pending';
