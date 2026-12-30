-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration: Create centralized files table for Telegram file metadata
-- This migration creates the new files table and adds foreign key to messages table
-- Data migration will happen in migration 047

-- Step 1: Create files table
CREATE TABLE IF NOT EXISTS files (
  id SERIAL PRIMARY KEY,

  -- Telegram identifiers
  file_id TEXT NOT NULL,
  file_unique_id TEXT NOT NULL,

  -- File metadata
  file_size BIGINT,
  mime_type TEXT,
  file_name TEXT,

  -- Media dimensions (photos, videos, animations)
  width INTEGER,
  height INTEGER,

  -- Time-based metadata (videos, audio, voice)
  duration INTEGER,
  length INTEGER,

  -- Thumbnail data (JSONB for flexibility)
  thumbnail JSONB,

  -- Tracking metadata
  first_seen_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  last_seen_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  usage_count INTEGER NOT NULL DEFAULT 1,

  -- Unique constraint on file_unique_id
  CONSTRAINT files_file_unique_id_unique UNIQUE (file_unique_id)
);

-- Step 2: Add indexes for performance
CREATE INDEX IF NOT EXISTS idx_files_file_id ON files(file_id);
CREATE INDEX IF NOT EXISTS idx_files_usage_count ON files(usage_count);
CREATE INDEX IF NOT EXISTS idx_files_first_seen ON files(first_seen_at DESC);

-- Step 3: Add foreign key column to messages table (nullable for text messages)
ALTER TABLE messages ADD COLUMN IF NOT EXISTS file_id INTEGER;

-- Step 4: Add foreign key constraint (only if it doesn't exist)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_messages_file_id'
  ) THEN
    ALTER TABLE messages ADD CONSTRAINT fk_messages_file_id
      FOREIGN KEY (file_id) REFERENCES files(id) ON DELETE SET NULL;
  END IF;
END $$;

-- Step 5: Add partial index on messages.file_id (only non-NULL values)
CREATE INDEX IF NOT EXISTS idx_messages_file_id ON messages(file_id)
  WHERE file_id IS NOT NULL;

-- Step 6: Add comments for documentation
COMMENT ON TABLE files IS 'Centralized storage for Telegram file metadata with deduplication via file_unique_id';
COMMENT ON COLUMN files.file_unique_id IS 'Globally unique Telegram file identifier (stable across server migrations)';
COMMENT ON COLUMN files.file_id IS 'Telegram file_id (may change if file is migrated between servers)';
COMMENT ON COLUMN files.usage_count IS 'Number of messages referencing this file';
COMMENT ON COLUMN files.first_seen_at IS 'First time this file was seen (earliest message created_at)';
COMMENT ON COLUMN files.last_seen_at IS 'Last time this file was seen (most recent message created_at)';
COMMENT ON COLUMN messages.file_id IS 'Foreign key to files table (NULL for text messages)';
