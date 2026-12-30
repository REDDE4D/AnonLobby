-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Add is_deleted column to messages table
-- This enables soft deletion of messages by admins

-- Add column only if it doesn't exist (idempotent)
DO $$ BEGIN
    ALTER TABLE messages ADD COLUMN is_deleted BOOLEAN NOT NULL DEFAULT FALSE;
EXCEPTION
    WHEN duplicate_column THEN
        -- Column already exists, do nothing
        NULL;
END $$;

-- Create index for efficient querying of non-deleted messages
CREATE INDEX IF NOT EXISTS idx_messages_is_deleted ON messages(is_deleted) WHERE is_deleted = FALSE;

-- Add deleted_at column to track when message was deleted
DO $$ BEGIN
    ALTER TABLE messages ADD COLUMN deleted_at TIMESTAMP WITH TIME ZONE;
EXCEPTION
    WHEN duplicate_column THEN
        -- Column already exists, do nothing
        NULL;
END $$;

-- Add deleted_by_user_id to track who deleted the message
DO $$ BEGIN
    ALTER TABLE messages ADD COLUMN deleted_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL;
EXCEPTION
    WHEN duplicate_column THEN
        -- Column already exists, do nothing
        NULL;
END $$;

-- Create index for efficient querying
CREATE INDEX IF NOT EXISTS idx_messages_deleted_at ON messages(deleted_at);
CREATE INDEX IF NOT EXISTS idx_messages_deleted_by ON messages(deleted_by_user_id) WHERE deleted_by_user_id IS NOT NULL;
