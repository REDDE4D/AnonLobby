-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- 135_cross_user_dedupe.sql
-- Phase 1 of cross-user/perceptual dedupe.
-- Adds:
--   - files.phash* columns (unused until Phase 2; pre-staged here to avoid a
--     second migration when Phase 2 lands)
--   - dedupe_whitelist table (false-positive escape hatch)
--   - performance indexes for cross-user lookup
--   - 9 new bot_settings rows

BEGIN;

-- 1. files: pre-stage perceptual-hash columns (Phase 2 will populate them)
ALTER TABLE files
  ADD COLUMN IF NOT EXISTS phash BYTEA,
  ADD COLUMN IF NOT EXISTS frame_hashes BYTEA[],
  ADD COLUMN IF NOT EXISTS phash_status TEXT
    CHECK (phash_status IN ('pending','computed','failed','skipped')),
  ADD COLUMN IF NOT EXISTS phash_computed_at TIMESTAMP WITH TIME ZONE;

-- 2. Partial index for the Phase 2 lookup; harmless in Phase 1.
-- Note: files table uses first_seen_at (NOT created_at) — see migration 046.
CREATE INDEX IF NOT EXISTS idx_files_phash_status_first_seen
  ON files(phash_status, first_seen_at DESC)
  WHERE phash_status = 'computed';

-- 3. Tier 1 lookup uses this to find recent active messages by file_id.
CREATE INDEX IF NOT EXISTS idx_messages_file_created_active
  ON messages(file_id, created_at DESC)
  WHERE is_deleted = FALSE OR is_deleted IS NULL;

-- 4. False-positive whitelist (used in both Phase 1 and Phase 2).
CREATE TABLE IF NOT EXISTS dedupe_whitelist (
  id SERIAL PRIMARY KEY,
  file_id_a INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  file_id_b INTEGER NOT NULL REFERENCES files(id) ON DELETE CASCADE,
  whitelisted_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  CHECK (file_id_a < file_id_b),
  UNIQUE (file_id_a, file_id_b)
);

-- 5. New bot_settings rows.
INSERT INTO bot_settings (key, value, category, type, description, min_value, max_value) VALUES
  ('cross_user_duplicate_enabled', 'true', 'relay', 'boolean',
   'Block media that any other user already sent within the window', null, null),
  ('cross_user_duplicate_window_days', '30', 'relay', 'number',
   'Cross-user duplicate lookback window in days (0 = forever)', 0, 365),
  ('cross_user_duplicate_action', '"silent_block"', 'relay', 'string',
   'Action when a cross-user duplicate is detected: silent_block, block_no_quota, block_and_flag', null, null),
  ('perceptual_dedupe_enabled', 'true', 'relay', 'boolean',
   '[Phase 2/3] Enable perceptual-hash duplicate detection (no effect until Phase 2 ships)', null, null),
  ('perceptual_dedupe_window_days', '30', 'relay', 'number',
   '[Phase 2/3] Perceptual-hash lookback window in days', 0, 365),
  ('perceptual_dedupe_hamming_threshold_images', '6', 'relay', 'number',
   '[Phase 2] Max Hamming distance to consider images duplicates (0-32, lower = stricter)', 0, 32),
  ('perceptual_dedupe_hamming_threshold_videos', '8', 'relay', 'number',
   '[Phase 3] Max Hamming distance to consider video frames duplicates (0-32)', 0, 32),
  ('perceptual_dedupe_video_frame_count', '5', 'relay', 'number',
   '[Phase 3] Number of frames to sample per video for hashing', 3, 10),
  ('perceptual_dedupe_max_file_mb', '19', 'relay', 'number',
   '[Phase 2/3] Skip perceptual hashing for files larger than this (Bot API caps download at 20MB)', 1, 19)
ON CONFLICT (key) DO NOTHING;

COMMIT;
