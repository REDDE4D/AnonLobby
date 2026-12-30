-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 088: Add invite-only system settings
-- Created: 2026-02-17
-- Description: Seeds bot_settings with invite_only configuration

INSERT INTO bot_settings (key, value, category, type, description, min_value, max_value) VALUES
  (
    'invite_only_enabled',
    'false',
    'approval',
    'boolean',
    'When enabled, new users must have a valid invite link to join. Existing approval mode still applies after invite validation.',
    null,
    null
  ),
  (
    'invite_link_expiry_hours',
    '168',
    'approval',
    'number',
    'Number of hours before an approved invite link expires. Default: 168 (7 days).',
    1,
    8760
  ),
  (
    'max_pending_invites',
    '3',
    'approval',
    'number',
    'Maximum number of pending/approved (unused) invitations a user can have at one time.',
    1,
    50
  ),
  (
    'invite_strike_threshold',
    '3',
    'approval',
    'number',
    'Number of strikes before a user permanently loses invite privileges. Strikes are issued when an invited user receives their 2nd+ warning.',
    1,
    20
  )
ON CONFLICT (key) DO NOTHING;
