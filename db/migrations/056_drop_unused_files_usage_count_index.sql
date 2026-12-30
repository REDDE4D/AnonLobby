-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 056: Drop unused index on files.usage_count
-- This index was created in migration 046 but is not used by any queries
-- The usage_count column is maintained but never queried (no ORDER BY or WHERE clauses use it)
-- Dropping this index reduces write overhead when files are inserted/updated

-- Drop the unused index
-- This index was created on files(usage_count) but no queries filter or sort by usage_count
-- The column is still maintained for potential future analytics use
DROP INDEX IF EXISTS idx_files_usage_count;

-- Note: The usage_count column itself is kept and continues to be maintained
-- If future features need to query by usage_count (e.g., "most shared files"),
-- the index can be recreated with a new migration
