-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration: Add spam detection settings
-- Created: 2025-12-10
-- Description: Adds configurable spam detection settings to bot_settings table

-- Add spam detection settings
INSERT INTO bot_settings (key, value, category, type, description, min_value, max_value) VALUES
  (
    'spam_detection_enabled',
    'true',
    'relay',
    'boolean',
    'Enable or disable spam detection for user messages',
    null,
    null
  ),
  (
    'spam_reject_threshold',
    '70',
    'relay',
    'number',
    'Spam score threshold for rejection (0-100). Messages scoring at or above this value will be rejected.',
    0,
    100
  ),
  (
    'spam_warn_threshold',
    '40',
    'relay',
    'number',
    'Spam score threshold for logging (0-100). Messages scoring at or above this value will be logged as suspicious.',
    0,
    100
  ),
  (
    'max_repeated_chars',
    '15',
    'relay',
    'number',
    'Maximum consecutive repeated characters allowed (e.g., "aaaa"). Prevents excessive character spam.',
    5,
    50
  ),
  (
    'max_repeated_chars_percent',
    '0.6',
    'relay',
    'number',
    'Maximum percentage of message that can be repeated characters (0.0-1.0).',
    0.1,
    1.0
  )
ON CONFLICT (key) DO NOTHING;
