-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration: Add registration_open setting and allowed IDs whitelist
-- Created: 2026-01-16
-- Description: Adds settings to control new user registration and whitelist specific IDs

INSERT INTO bot_settings (key, value, category, type, description, min_value, max_value) VALUES
  (
    'registration_open',
    'true',
    'approval',
    'boolean',
    'Control whether new user registrations are accepted. When disabled, new users cannot complete the approval process and are notified that registration is closed.',
    null,
    null
  ),
  (
    'registration_allowed_ids',
    '[]',
    'approval',
    'json',
    'List of Telegram IDs that can register even when registration is closed. Managed via /allowregister and /denyregister commands.',
    null,
    null
  )
ON CONFLICT (key) DO NOTHING;
