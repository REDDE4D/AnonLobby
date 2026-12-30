-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 087: Add invite-only system
-- Created: 2026-02-17
-- Description: Creates invitations table, invitation_strikes table,
--   adds invited_by_user_id and invite_banned to users

-- Invitations table - tracks recommendation -> approval -> code -> usage lifecycle
CREATE TABLE IF NOT EXISTS invitations (
  id SERIAL PRIMARY KEY,
  -- Who recommended this person
  recommender_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- Optional reason for the recommendation
  reason TEXT,
  -- Unique invite code (used in deep link)
  invite_code VARCHAR(32) UNIQUE NOT NULL,
  -- Status of the recommendation lifecycle
  status VARCHAR(20) NOT NULL DEFAULT 'pending_review'
    CHECK (status IN ('pending_review', 'approved', 'rejected', 'used', 'expired', 'cancelled')),
  -- Admin who approved/rejected the recommendation
  reviewed_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TIMESTAMP WITH TIME ZONE,
  -- The new user who used this invite code (set when code is consumed)
  used_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  used_at TIMESTAMP WITH TIME ZONE,
  -- Notification tracking
  admin_notification_message_id INTEGER,
  -- Timestamps
  expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW() NOT NULL,
  updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW() NOT NULL
);

-- Index for looking up invitations by recommender
CREATE INDEX IF NOT EXISTS idx_invitations_recommender ON invitations(recommender_user_id);
-- Index for looking up invitations by status
CREATE INDEX IF NOT EXISTS idx_invitations_status ON invitations(status);
-- Index for looking up by invite code (for deep link validation)
CREATE INDEX IF NOT EXISTS idx_invitations_code ON invitations(invite_code);
-- Index for looking up by used_by_user_id (to find who invited a user)
CREATE INDEX IF NOT EXISTS idx_invitations_used_by ON invitations(used_by_user_id);

-- Invitation strikes table - tracks accountability for invited users' behavior
CREATE TABLE IF NOT EXISTS invitation_strikes (
  id SERIAL PRIMARY KEY,
  -- The inviter who receives the strike
  inviter_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- The invited user whose warning triggered the strike
  invited_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- The warning that triggered this strike
  warning_id INTEGER NOT NULL REFERENCES warnings(id) ON DELETE CASCADE,
  -- The invitation record that links these users
  invitation_id INTEGER NOT NULL REFERENCES invitations(id) ON DELETE CASCADE,
  created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW() NOT NULL
);

-- Index for counting strikes per inviter
CREATE INDEX IF NOT EXISTS idx_invitation_strikes_inviter ON invitation_strikes(inviter_user_id);
-- Prevent duplicate strikes for the same warning
CREATE UNIQUE INDEX IF NOT EXISTS idx_invitation_strikes_unique_warning
  ON invitation_strikes(warning_id);

-- Add invited_by_user_id to users table
ALTER TABLE users ADD COLUMN IF NOT EXISTS invited_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL;
-- Add invite_banned flag (when user hits strike threshold, they lose invite privileges)
ALTER TABLE users ADD COLUMN IF NOT EXISTS invite_banned BOOLEAN DEFAULT FALSE NOT NULL;

-- Index for looking up who invited a user
CREATE INDEX IF NOT EXISTS idx_users_invited_by ON users(invited_by_user_id) WHERE invited_by_user_id IS NOT NULL;
