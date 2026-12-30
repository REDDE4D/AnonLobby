-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 053: Add deleted message placeholder image setting
-- Stores the Telegram file_id of the image to display when admins delete messages
-- Default: null (not configured, falls back to deletion)

INSERT INTO bot_settings (key, value, category, type, description, min_value, max_value) VALUES
  ('deleted_message_image_file_id', 'null', 'system', 'string', 'Telegram file_id of image to display when messages are deleted (null = not configured, falls back to deletion)', null, null)
ON CONFLICT (key) DO NOTHING;
