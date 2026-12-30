-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration: Add moderation_actions table
-- Created: 2025-12-25
-- Description: Creates moderation_actions table to track all moderation actions (mute, warn, kick, ban, etc.)
-- This table provides a comprehensive audit trail for all moderation activities

-- Moderation actions table
CREATE TABLE IF NOT EXISTS moderation_actions (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  action TEXT NOT NULL, -- 'mute', 'warn', 'kick', 'ban', etc.
  moderator_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  reason TEXT NOT NULL,
  duration_minutes INTEGER, -- NULL for permanent/instant actions
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  unmuted_at TIMESTAMP WITH TIME ZONE, -- For mute actions that get reversed
  unmuted_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL
);

-- Create indexes for performance
CREATE INDEX IF NOT EXISTS idx_moderation_actions_user ON moderation_actions(user_id);
CREATE INDEX IF NOT EXISTS idx_moderation_actions_action ON moderation_actions(action);
CREATE INDEX IF NOT EXISTS idx_moderation_actions_moderator ON moderation_actions(moderator_user_id);
CREATE INDEX IF NOT EXISTS idx_moderation_actions_created_at ON moderation_actions(created_at DESC);

-- Composite index for active mute lookups
CREATE INDEX IF NOT EXISTS idx_moderation_actions_active_mutes
  ON moderation_actions(user_id, action, unmuted_at)
  WHERE action = 'mute' AND unmuted_at IS NULL;

-- Index for audit trail queries
CREATE INDEX IF NOT EXISTS idx_moderation_actions_audit
  ON moderation_actions(action, created_at DESC);
