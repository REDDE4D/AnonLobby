-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration: Add file_data column to messages table for storing Telegram file IDs
-- This allows us to retrieve and display media files later (for admin review, etc.)

ALTER TABLE messages ADD COLUMN IF NOT EXISTS file_data JSONB;

-- Add index for faster queries on file_data
CREATE INDEX IF NOT EXISTS idx_messages_file_data ON messages USING GIN (file_data);

-- Add comment explaining the column
COMMENT ON COLUMN messages.file_data IS 'Stores Telegram file IDs and metadata as JSON for media retrieval';
