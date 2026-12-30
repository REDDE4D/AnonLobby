-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 091: Add daily_media_activity to archived_users
-- Created: 2026-02-19
-- Description: Stores per-day message counts as JSONB so activity history
--   survives user deletion (messages table uses ON DELETE CASCADE).

ALTER TABLE archived_users ADD COLUMN IF NOT EXISTS daily_media_activity JSONB;

COMMENT ON COLUMN archived_users.daily_media_activity IS 'Daily message counts computed at archive time. Array of {date, total, photo, video, ...} objects.';
