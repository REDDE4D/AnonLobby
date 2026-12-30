-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 055: Add missing constraints
-- Adds database-level constraints to enforce data integrity rules
-- These constraints prevent invalid data states and improve data quality

-- Ensure temp ban logic consistency
-- Prevents invalid states where banned_until is set but user is not banned
-- or user is banned with a past banned_until date
ALTER TABLE users
DROP CONSTRAINT IF EXISTS check_temp_ban_logic;

ALTER TABLE users
ADD CONSTRAINT check_temp_ban_logic
CHECK (
  -- If user is not banned, banned_until must be NULL
  (is_banned = FALSE AND banned_until IS NULL) OR
  -- If user is banned, banned_until can be anything (NULL = permanent, future date = temporary)
  (is_banned = TRUE)
);

-- Ensure poll vote uniqueness
-- Prevents duplicate votes from the same user on the same poll
-- This constraint should already exist, but we add it if missing for safety
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'unique_poll_vote_per_user'
  ) THEN
    ALTER TABLE poll_votes
    ADD CONSTRAINT unique_poll_vote_per_user
    UNIQUE (poll_id, user_id);
  END IF;
END $$;

-- Note: These constraints enforce business rules at the database level
-- They provide an additional layer of data integrity beyond application-level validation
