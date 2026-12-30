-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- 126_federated_reactions.sql
-- Adds a JSONB column to messages to mirror federated reaction counts from peer bots.
-- Used by the synced-relay reaction convergence protocol (Task 5.2).
-- The column stores a map of emoji -> aggregate count contributed by remote peers,
-- e.g. {"🔥": 3, "❤️": 1}. NULL values are treated as 0.

ALTER TABLE messages
  ADD COLUMN IF NOT EXISTS federated_reactions JSONB DEFAULT '{}'::jsonb NOT NULL;
