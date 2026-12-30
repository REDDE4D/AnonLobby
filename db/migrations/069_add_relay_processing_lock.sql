-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 069: Add relay processing lock table
-- Purpose: Atomic deduplication for message relay to prevent duplicate delivery
-- Related to: Message/media duplication fix with autoscaling workers

-- Add table for atomic relay processing lock
-- This table is used to prevent race conditions where multiple workers process the same message
CREATE TABLE IF NOT EXISTS relay_processing (
  message_id INTEGER PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  worker_id TEXT NOT NULL,
  started_at TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
  completed_at TIMESTAMP WITH TIME ZONE,
  status TEXT NOT NULL DEFAULT 'processing' CHECK (status IN ('processing', 'completed', 'failed'))
);

-- Index for cleanup queries (find completed/failed records to delete)
CREATE INDEX IF NOT EXISTS idx_relay_processing_completed ON relay_processing(completed_at)
WHERE completed_at IS NOT NULL;

-- Index for finding stuck processing (started long ago, still processing)
CREATE INDEX IF NOT EXISTS idx_relay_processing_stuck ON relay_processing(started_at, status)
WHERE status = 'processing';

-- Comment on table
COMMENT ON TABLE relay_processing IS 'Tracks relay jobs being processed to prevent duplicate delivery via atomic INSERT...ON CONFLICT';
COMMENT ON COLUMN relay_processing.message_id IS 'Reference to messages.id being relayed';
COMMENT ON COLUMN relay_processing.worker_id IS 'BullMQ job ID that claimed processing of this message';
COMMENT ON COLUMN relay_processing.status IS 'Current status: processing (active), completed (finished), failed (error)';
