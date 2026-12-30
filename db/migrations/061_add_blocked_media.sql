-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Create blocked media table for global content moderation
-- Allows admins to permanently block specific media files from being sent by any user

CREATE TABLE IF NOT EXISTS blocked_media (
  id SERIAL PRIMARY KEY,
  file_unique_id TEXT NOT NULL UNIQUE,
  blocked_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  blocked_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  reason TEXT,
  unblocked_at TIMESTAMP WITH TIME ZONE,
  unblocked_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL
);

-- Partial index for fast lookups during relay (only active blocks)
CREATE INDEX IF NOT EXISTS idx_blocked_media_file_unique_id
  ON blocked_media(file_unique_id) WHERE unblocked_at IS NULL;

-- Index for admin queries (who blocked what)
CREATE INDEX IF NOT EXISTS idx_blocked_media_blocked_by
  ON blocked_media(blocked_by_user_id);

-- Table and column comments for documentation
COMMENT ON TABLE blocked_media IS 'Globally blocked media files by admin action';
COMMENT ON COLUMN blocked_media.file_unique_id IS 'Telegram permanent file identifier';
COMMENT ON COLUMN blocked_media.reason IS 'Admin-provided reason for blocking';
COMMENT ON INDEX idx_blocked_media_file_unique_id IS 'Partial index for active blocks only (better performance)';
