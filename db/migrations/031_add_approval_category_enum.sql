-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration: Add approval category to setting_category enum
-- Created: 2025-12-22
-- Description: Adds 'approval' as a valid category for bot settings

-- Add 'approval' to the setting_category enum
-- This must be in a separate migration from using the value due to PostgreSQL enum constraints
ALTER TYPE setting_category ADD VALUE IF NOT EXISTS 'approval';
