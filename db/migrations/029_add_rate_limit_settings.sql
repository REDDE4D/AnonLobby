-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 029: Add configurable rate limit settings
-- Adds all hardcoded rate limits to bot_settings for admin configurability
--
-- Purpose: Allow admins to tune rate limits without code changes
-- Primary Fix: Increase queue job limit from 20 to 50 to match user message limit
--
-- Category: rate_limits
-- Settings added:
--   - queue_job_limit_per_minute: Queue-level job rate limit (20 -> 50)
--   - user_rate_auto_block_violations: Violations before auto-block (3)
--   - user_rate_auto_block_duration_hours: Auto-block duration in hours (1)
--   - command_rate_flag_per_minute: Rate limit for /flag command (5)
--   - command_rate_block_per_minute: Rate limit for /block command (10)
--   - command_rate_user_per_minute: Rate limit for /user command (20)

INSERT INTO bot_settings (key, value, category, type, description, min_value, max_value) VALUES
  -- Queue job rate limit (PRIMARY FIX - increase from 20 to 50 to match user rate limit)
  ('queue_job_limit_per_minute', '50', 'rate_limits', 'number',
   'Maximum jobs a user can enqueue per minute (queue-level rate limit)', 10, 500),

  -- User rate limit auto-block settings
  ('user_rate_auto_block_violations', '3', 'rate_limits', 'number',
   'Number of rate limit violations before auto-blocking user', 1, 10),

  ('user_rate_auto_block_duration_hours', '1', 'rate_limits', 'number',
   'Duration of auto-block in hours (after max violations)', 1, 168),

  -- Command-specific rate limits
  ('command_rate_flag_per_minute', '5', 'rate_limits', 'number',
   'Maximum /flag commands per user per minute', 1, 100),

  ('command_rate_block_per_minute', '10', 'rate_limits', 'number',
   'Maximum /block commands per user per minute', 1, 100),

  ('command_rate_user_per_minute', '20', 'rate_limits', 'number',
   'Maximum /user lookups per minute', 1, 100)

ON CONFLICT (key) DO NOTHING;
