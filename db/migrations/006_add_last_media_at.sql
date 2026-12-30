-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Add last_media_at column to track when user last sent media
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_media_at TIMESTAMP WITH TIME ZONE;

-- Create index for efficient queries
CREATE INDEX IF NOT EXISTS idx_users_last_media_at ON users(last_media_at DESC);

-- Update existing users' last_media_at based on their most recent media message
UPDATE users u
SET last_media_at = (
  SELECT MAX(m.created_at)
  FROM messages m
  WHERE m.sender_user_id = u.id
    AND m.type != 'text'
)
WHERE EXISTS (
  SELECT 1 FROM messages m
  WHERE m.sender_user_id = u.id
    AND m.type != 'text'
);
