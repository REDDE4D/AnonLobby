-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration: Add max_lobby_size setting
-- Created: 2026-01-19
-- Description: Adds setting to configure maximum lobby size (prevents new approvals when full)

INSERT INTO bot_settings (key, value, category, type, description, min_value, max_value) VALUES
  (
    'max_lobby_size',
    '500',
    'approval',
    'number',
    'Maximum number of active users allowed in the lobby. Set to 0 for unlimited. New approvals are blocked when the lobby is at capacity.',
    0,
    10000
  )
ON CONFLICT (key) DO NOTHING;
