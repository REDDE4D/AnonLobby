-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 134: invitation_uses lifecycle (reserved → confirmed | released)
-- Created: 2026-05-10
-- Description: Splits invite consumption into a two-stage lifecycle so that
--   only completed registrations count toward an invite's max_uses. A row
--   in invitation_uses now means one of:
--     - reserved : confirmed_at IS NULL AND released_at IS NULL
--                  (user clicked an invite link; slot is pending completion)
--     - confirmed: confirmed_at IS NOT NULL AND released_at IS NULL
--                  (user finished onboarding; slot permanently consumed)
--     - released : released_at IS NOT NULL
--                  (reservation cancelled, e.g. on rejection; slot returned)
--   The invitations.uses_count counter is only incremented on confirmation
--   so the dashboard's displayed count reflects completed registrations.

ALTER TABLE invitation_uses
  ADD COLUMN IF NOT EXISTS confirmed_at TIMESTAMP WITH TIME ZONE,
  ADD COLUMN IF NOT EXISTS released_at  TIMESTAMP WITH TIME ZONE;

-- Backfill: existing rows were created by the prior single-step consume
-- logic at alias-set time, which under the old contract meant "this user
-- has completed onboarding". Treat them as confirmed.
UPDATE invitation_uses
   SET confirmed_at = used_at
 WHERE confirmed_at IS NULL
   AND released_at  IS NULL;

-- Hot path: lookup the active (non-released) slots for an invitation when
-- computing remaining capacity (max_uses - reserved_or_confirmed_count).
CREATE INDEX IF NOT EXISTS idx_invitation_uses_active
  ON invitation_uses(invitation_id)
  WHERE released_at IS NULL;

-- Hot path: confirm/release flows look up a user's pending reservation.
CREATE INDEX IF NOT EXISTS idx_invitation_uses_user_pending
  ON invitation_uses(used_by_user_id)
  WHERE confirmed_at IS NULL AND released_at IS NULL;
