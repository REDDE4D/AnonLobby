-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration: Migrate existing file_data from messages to files table with deduplication
-- This migration populates the files table from existing messages.file_data
-- Does NOT remove file_data column (kept for backward compatibility)

DO $$
DECLARE
  total_messages_with_file_data INTEGER;
  unique_files_count INTEGER;
  messages_updated_count INTEGER;
  orphaned_messages_count INTEGER;
BEGIN
  -- Log initial state
  SELECT COUNT(*) INTO total_messages_with_file_data
  FROM messages
  WHERE file_data IS NOT NULL
    AND file_data->>'file_unique_id' IS NOT NULL;

  RAISE NOTICE 'Starting migration: % messages have file_data with file_unique_id', total_messages_with_file_data;

  -- Step 1: Insert unique files (one per file_unique_id)
  -- Uses DISTINCT ON to pick the earliest occurrence of each unique file
  INSERT INTO files (
    file_id,
    file_unique_id,
    file_size,
    mime_type,
    file_name,
    width,
    height,
    duration,
    length,
    thumbnail,
    first_seen_at,
    last_seen_at,
    usage_count
  )
  SELECT DISTINCT ON (file_data->>'file_unique_id')
    file_data->>'file_id' AS file_id,
    file_data->>'file_unique_id' AS file_unique_id,
    (file_data->>'file_size')::BIGINT AS file_size,
    file_data->>'mime_type' AS mime_type,
    file_data->>'file_name' AS file_name,
    (file_data->>'width')::INTEGER AS width,
    (file_data->>'height')::INTEGER AS height,
    (file_data->>'duration')::INTEGER AS duration,
    (file_data->>'length')::INTEGER AS length,
    CASE
      -- Prefer 'thumbnail' over 'thumb'
      WHEN file_data->'thumbnail' IS NOT NULL THEN file_data->'thumbnail'
      WHEN file_data->'thumb' IS NOT NULL THEN file_data->'thumb'
      ELSE NULL
    END AS thumbnail,
    created_at AS first_seen_at,  -- Will be updated later with MIN
    created_at AS last_seen_at,   -- Will be updated later with MAX
    1 AS usage_count              -- Will be calculated later
  FROM messages
  WHERE file_data IS NOT NULL
    AND file_data->>'file_unique_id' IS NOT NULL
  ORDER BY
    file_data->>'file_unique_id',
    created_at ASC  -- Pick earliest message for each unique file
  ON CONFLICT (file_unique_id) DO NOTHING;

  GET DIAGNOSTICS unique_files_count = ROW_COUNT;
  RAISE NOTICE 'Step 1: Inserted % unique files into files table', unique_files_count;

  -- Step 2: Update messages.file_id to reference files table
  -- This is where deduplication happens - all messages with same file_unique_id
  -- will reference the SAME file record
  UPDATE messages m
  SET file_id = f.id
  FROM files f
  WHERE m.file_data IS NOT NULL
    AND m.file_data->>'file_unique_id' = f.file_unique_id
    AND m.file_id IS NULL;

  GET DIAGNOSTICS messages_updated_count = ROW_COUNT;
  RAISE NOTICE 'Step 2: Updated % messages with file_id references', messages_updated_count;

  -- Step 3: Update first_seen_at and last_seen_at for each file
  UPDATE files f
  SET
    first_seen_at = subq.first_seen,
    last_seen_at = subq.last_seen
  FROM (
    SELECT
      m.file_id,
      MIN(m.created_at) AS first_seen,
      MAX(m.created_at) AS last_seen
    FROM messages m
    WHERE m.file_id IS NOT NULL
    GROUP BY m.file_id
  ) AS subq
  WHERE f.id = subq.file_id;

  RAISE NOTICE 'Step 3: Updated first_seen_at and last_seen_at for all files';

  -- Step 4: Calculate correct usage_count for each file
  UPDATE files f
  SET usage_count = subq.count
  FROM (
    SELECT
      file_id,
      COUNT(*) AS count
    FROM messages
    WHERE file_id IS NOT NULL
    GROUP BY file_id
  ) AS subq
  WHERE f.id = subq.file_id;

  RAISE NOTICE 'Step 4: Updated usage_count for all files';

  -- Verification: Check for orphaned messages
  SELECT COUNT(*) INTO orphaned_messages_count
  FROM messages
  WHERE file_data IS NOT NULL
    AND file_data->>'file_unique_id' IS NOT NULL
    AND file_id IS NULL;

  IF orphaned_messages_count > 0 THEN
    RAISE WARNING 'Found % orphaned messages (have file_data but no file_id)', orphaned_messages_count;
  ELSE
    RAISE NOTICE 'Verification: No orphaned messages found';
  END IF;

  -- Final statistics
  RAISE NOTICE '========================================';
  RAISE NOTICE 'Migration completed successfully!';
  RAISE NOTICE 'Total messages with file_data: %', total_messages_with_file_data;
  RAISE NOTICE 'Unique files created: %', unique_files_count;
  RAISE NOTICE 'Messages updated with file_id: %', messages_updated_count;
  RAISE NOTICE 'Orphaned messages: %', orphaned_messages_count;
  RAISE NOTICE '========================================';

  -- Additional verification queries
  RAISE NOTICE 'Running verification queries...';

  -- Check usage_count accuracy
  DECLARE
    usage_count_mismatches INTEGER;
  BEGIN
    SELECT COUNT(*) INTO usage_count_mismatches
    FROM (
      SELECT f.id, f.usage_count, COUNT(m.id) AS actual_count
      FROM files f
      LEFT JOIN messages m ON m.file_id = f.id
      GROUP BY f.id, f.usage_count
      HAVING f.usage_count != COUNT(m.id)
    ) AS mismatches;

    IF usage_count_mismatches > 0 THEN
      RAISE WARNING 'Found % files with incorrect usage_count', usage_count_mismatches;
    ELSE
      RAISE NOTICE 'Verification: All usage_counts are accurate';
    END IF;
  END;

END $$;

-- Create a summary view for verification
DO $$
DECLARE
  total_files INTEGER;
  total_file_size BIGINT;
  most_used_count INTEGER;
BEGIN
  SELECT COUNT(*), COALESCE(SUM(file_size), 0) INTO total_files, total_file_size
  FROM files;

  SELECT MAX(usage_count) INTO most_used_count FROM files;

  RAISE NOTICE '========================================';
  RAISE NOTICE 'Database Statistics:';
  RAISE NOTICE 'Total files: %', total_files;
  RAISE NOTICE 'Total storage: % bytes', total_file_size;
  RAISE NOTICE 'Most used file: % messages', COALESCE(most_used_count, 0);
  RAISE NOTICE '========================================';
END $$;
