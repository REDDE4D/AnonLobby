-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 052: Add composite index for duplicate file detection
-- This improves the performance of the duplicate file check query in mediaService.ts

CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_messages_sender_file
ON messages(sender_user_id, file_id)
WHERE file_id IS NOT NULL;

-- Index will speed up queries like:
-- SELECT m.* FROM messages m
-- JOIN files f ON m.file_id = f.id
-- WHERE m.sender_user_id = $1 AND f.file_unique_id = $2
