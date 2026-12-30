-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Fix topic_messages.created_at to use TIMESTAMP WITH TIME ZONE for consistency
-- All other timestamp columns in the database use WITH TIME ZONE
-- Related to CODE_QUALITY_ANALYSIS.md Issue #19

-- Alter the created_at column to include timezone information (idempotent)
DO $$
BEGIN
  -- Only convert if column is currently without time zone
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'topic_messages'
    AND column_name = 'created_at'
    AND data_type = 'timestamp without time zone'
  ) THEN
    ALTER TABLE topic_messages
    ALTER COLUMN created_at TYPE TIMESTAMP WITH TIME ZONE
    USING created_at AT TIME ZONE 'UTC';
  END IF;
END $$;

-- Make it NOT NULL and set default to NOW() (idempotent)
ALTER TABLE topic_messages
ALTER COLUMN created_at SET NOT NULL;

ALTER TABLE topic_messages
ALTER COLUMN created_at SET DEFAULT NOW();

-- Add comment explaining timezone handling
COMMENT ON COLUMN topic_messages.created_at IS 'Timestamp when the message was sent to the topic. Stored in UTC with timezone information for consistency across the application.';
