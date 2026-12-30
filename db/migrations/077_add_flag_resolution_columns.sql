-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Add resolution tracking columns to flags table
-- These allow tracking who resolved/dismissed a flag and why

ALTER TABLE flags ADD COLUMN IF NOT EXISTS resolution TEXT;
ALTER TABLE flags ADD COLUMN IF NOT EXISTS resolved_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE flags ADD COLUMN IF NOT EXISTS resolved_at TIMESTAMP WITH TIME ZONE;

-- Add index for resolved_by_user_id
CREATE INDEX IF NOT EXISTS idx_flags_resolved_by ON flags(resolved_by_user_id);
