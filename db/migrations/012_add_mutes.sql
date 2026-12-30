-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Add mutes table for temporarily silencing users
-- Mutes prevent users from sending messages for a specified duration

-- Mutes table
CREATE TABLE IF NOT EXISTS mutes (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  issued_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  reason TEXT NOT NULL,
  duration_minutes INTEGER NOT NULL,
  muted_until TIMESTAMP WITH TIME ZONE NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  is_active BOOLEAN NOT NULL DEFAULT TRUE
);

-- Create indexes on mutes
CREATE INDEX IF NOT EXISTS idx_mutes_user ON mutes(user_id);
CREATE INDEX IF NOT EXISTS idx_mutes_is_active ON mutes(is_active);
CREATE INDEX IF NOT EXISTS idx_mutes_muted_until ON mutes(muted_until);
CREATE INDEX IF NOT EXISTS idx_mutes_created_at ON mutes(created_at DESC);

-- Create a composite index for fast active mute lookups
CREATE INDEX IF NOT EXISTS idx_mutes_active_user ON mutes(user_id, is_active, muted_until) WHERE is_active = TRUE;
