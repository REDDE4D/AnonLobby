-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Add index on created_at for efficient cleanup of old message mappings
-- Messages older than 48 hours cannot be deleted via Telegram API
-- so we can safely clean them up to prevent table bloat

CREATE INDEX IF NOT EXISTS idx_relayed_messages_created_at
  ON relayed_messages(created_at);

-- NOTE: Initial cleanup is NOT done here to avoid migration timeout
-- The cleanup will be handled by:
-- 1. The automated cron job (runs every 6 hours)
-- 2. Manual batched cleanup script (see scripts/cleanup_old_mappings.js)
