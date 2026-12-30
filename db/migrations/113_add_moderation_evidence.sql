-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 113: Add moderation_evidence table for tracking content associated with warnings/bans
-- This enables the Cases dashboard page where admins can review moderation actions with the original content

CREATE TABLE IF NOT EXISTS moderation_evidence (
  id SERIAL PRIMARY KEY,
  -- Links to the moderation action (at least one must be set)
  warning_id INTEGER REFERENCES warnings(id) ON DELETE CASCADE,
  ban_id INTEGER REFERENCES bans(id) ON DELETE CASCADE,
  -- Source information
  flag_id INTEGER REFERENCES flags(id) ON DELETE SET NULL,
  message_id INTEGER REFERENCES messages(id) ON DELETE SET NULL,
  -- Snapshot fields (insurance against future hard-deletes)
  message_type TEXT,
  caption TEXT,
  file_id INTEGER REFERENCES files(id) ON DELETE SET NULL,
  file_data JSONB,
  -- Metadata
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  -- At least one of warning_id or ban_id must be set
  CONSTRAINT evidence_has_action CHECK (warning_id IS NOT NULL OR ban_id IS NOT NULL),
  -- Prevent duplicate evidence per action
  CONSTRAINT evidence_unique_warning UNIQUE (warning_id),
  CONSTRAINT evidence_unique_ban UNIQUE (ban_id)
);

CREATE INDEX IF NOT EXISTS idx_moderation_evidence_warning ON moderation_evidence(warning_id) WHERE warning_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_moderation_evidence_ban ON moderation_evidence(ban_id) WHERE ban_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_moderation_evidence_flag ON moderation_evidence(flag_id) WHERE flag_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_moderation_evidence_message ON moderation_evidence(message_id) WHERE message_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_moderation_evidence_created_at ON moderation_evidence(created_at DESC);
