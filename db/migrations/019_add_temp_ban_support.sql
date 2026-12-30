-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 019: Add temporary ban support
-- Adds banned_until column to support auto-expiring bans (e.g., 24-hour bans after 3 warnings)

-- Add banned_until column to track when temporary bans expire (skip if exists)
ALTER TABLE users
ADD COLUMN IF NOT EXISTS banned_until TIMESTAMP WITH TIME ZONE DEFAULT NULL;

-- Create index for efficiently finding users with expired bans
CREATE INDEX IF NOT EXISTS idx_users_banned_until ON users(banned_until)
WHERE banned_until IS NOT NULL;

-- Comment explaining the column
COMMENT ON COLUMN users.banned_until IS 'Timestamp when a temporary ban expires. NULL means no active temporary ban or permanent ban (use is_banned flag).';
