-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- 127_extend_bot_settings.sql
-- Phase 1 of operator-config-overhaul: schema-only changes for bot_settings.
-- Inserts using the new enum values live in migration 128 because Postgres
-- (PG18 enforces this strictly) requires ALTER TYPE ADD VALUE to be committed
-- before the new value can be referenced.

BEGIN;

-- 1. Add new columns
ALTER TABLE bot_settings
  ADD COLUMN IF NOT EXISTS requires_restart BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE bot_settings
  ADD COLUMN IF NOT EXISTS is_secret BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE bot_settings
  ADD COLUMN IF NOT EXISTS scope TEXT NOT NULL DEFAULT 'bot'
  CHECK (scope IN ('bot', 'federation'));

COMMIT;

-- 2. Extend category enum (must be outside a transaction block)
ALTER TYPE setting_category ADD VALUE IF NOT EXISTS 'groups';
ALTER TYPE setting_category ADD VALUE IF NOT EXISTS 'topics';
ALTER TYPE setting_category ADD VALUE IF NOT EXISTS 'cache';
ALTER TYPE setting_category ADD VALUE IF NOT EXISTS 'queue';
ALTER TYPE setting_category ADD VALUE IF NOT EXISTS 'lifecycle';
ALTER TYPE setting_category ADD VALUE IF NOT EXISTS 'dashboard';
ALTER TYPE setting_category ADD VALUE IF NOT EXISTS 'hub';
ALTER TYPE setting_category ADD VALUE IF NOT EXISTS 'appeals';
