-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 119: Add federation transfer tracking
-- Instead of using is_banned to stop relay for transferred users,
-- use a dedicated column that records where they were transferred to.

ALTER TABLE users ADD COLUMN IF NOT EXISTS federation_transferred_to TEXT DEFAULT NULL;

-- Index for quick lookups (recipient filter checks this)
CREATE INDEX IF NOT EXISTS idx_users_federation_transferred
  ON users(federation_transferred_to)
  WHERE federation_transferred_to IS NOT NULL;
