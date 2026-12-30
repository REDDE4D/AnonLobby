-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration: Add quota enforcement toggle setting
-- Created: 2025-12-26
-- Description: Adds setting to completely disable quota enforcement cron job
-- When disabled, users will not be removed for failing weekly or initial quota requirements

INSERT INTO bot_settings (key, value, category, type, description) VALUES
  (
    'quota_enforcement_enabled',
    'true',
    'quotas',
    'boolean',
    'Enable automatic removal of users who fail quota requirements. When disabled, quotas are tracked but users are never removed for failing them.'
  )
ON CONFLICT (key) DO NOTHING;
