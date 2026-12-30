-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 095: Add archive and voucher settings
-- Requires migration 094 (adds 'archive' enum value) to be committed first

-- Archive system enable/disable
INSERT INTO bot_settings (key, value, category, type, description)
VALUES ('archive_payments_enabled', 'true', 'archive', 'boolean', 'Enable or disable the archive payment system')
ON CONFLICT (key) DO NOTHING;

-- Voucher system enable/disable
INSERT INTO bot_settings (key, value, category, type, description)
VALUES ('archive_vouchers_enabled', 'true', 'archive', 'boolean', 'Enable or disable voucher redemption for archive access')
ON CONFLICT (key) DO NOTHING;

-- Archive pricing rates (JSON)
INSERT INTO bot_settings (key, value, category, type, description)
VALUES (
  'archive_pricing_rates',
  '{"photo":{"stars":1,"perFiles":10},"video":{"stars":1,"perFiles":5},"document":{"stars":1,"perFiles":10},"audio":{"stars":1,"perFiles":10},"voice":{"stars":1,"perFiles":20},"animation":{"stars":1,"perFiles":10},"sticker":{"stars":1,"perFiles":20},"video_note":{"stars":1,"perFiles":20}}',
  'archive',
  'json',
  'Archive pricing rates per media type. Each entry has stars (cost) and perFiles (number of files per star unit).'
)
ON CONFLICT (key) DO NOTHING;
