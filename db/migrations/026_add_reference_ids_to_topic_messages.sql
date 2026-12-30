-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 026: Add reference IDs to topic_messages table
-- This allows tracking which approval or flag a topic message belongs to
-- Enables proper cleanup of preview messages even after bot restart or cache eviction

-- Add approval_id column if it doesn't exist
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name='topic_messages' AND column_name='approval_id'
  ) THEN
    ALTER TABLE topic_messages ADD COLUMN approval_id INTEGER REFERENCES pending_approvals(id) ON DELETE CASCADE;
  END IF;
END $$;

-- Add flag_id column if it doesn't exist
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name='topic_messages' AND column_name='flag_id'
  ) THEN
    ALTER TABLE topic_messages ADD COLUMN flag_id INTEGER REFERENCES flags(id) ON DELETE CASCADE;
  END IF;
END $$;

-- Add index for efficient lookup by approval_id
CREATE INDEX IF NOT EXISTS idx_topic_messages_approval_id ON topic_messages(approval_id) WHERE approval_id IS NOT NULL;

-- Add index for efficient lookup by flag_id
CREATE INDEX IF NOT EXISTS idx_topic_messages_flag_id ON topic_messages(flag_id) WHERE flag_id IS NOT NULL;

-- Add comment explaining the columns
COMMENT ON COLUMN topic_messages.approval_id IS 'Reference to the approval that this message belongs to (for preview media cleanup)';
COMMENT ON COLUMN topic_messages.flag_id IS 'Reference to the flag that this message belongs to (for preview media cleanup)';
