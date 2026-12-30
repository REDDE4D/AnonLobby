-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 133: multi-use admin invite links
-- Created: 2026-05-10
-- Description: Adds max_uses + uses_count to invitations, plus an
--   invitation_uses child table that records every joiner. Enables
--   admin-created invite links that can be claimed by N people.

-- Add per-invitation usage limits and counter
ALTER TABLE invitations
  ADD COLUMN IF NOT EXISTS max_uses   INTEGER NOT NULL DEFAULT 1 CHECK (max_uses   >= 1),
  ADD COLUMN IF NOT EXISTS uses_count INTEGER NOT NULL DEFAULT 0 CHECK (uses_count >= 0);

-- Per-joiner record. The legacy invitations.used_by_user_id column is
-- preserved for back-compat and continues to point at the FIRST joiner.
CREATE TABLE IF NOT EXISTS invitation_uses (
  id              SERIAL PRIMARY KEY,
  invitation_id   INTEGER NOT NULL REFERENCES invitations(id) ON DELETE CASCADE,
  used_by_user_id INTEGER NOT NULL REFERENCES users(id)       ON DELETE CASCADE,
  used_at         TIMESTAMP WITH TIME ZONE DEFAULT NOW() NOT NULL,
  UNIQUE (invitation_id, used_by_user_id)
);

CREATE INDEX IF NOT EXISTS idx_invitation_uses_invitation ON invitation_uses(invitation_id);
CREATE INDEX IF NOT EXISTS idx_invitation_uses_user       ON invitation_uses(used_by_user_id);
