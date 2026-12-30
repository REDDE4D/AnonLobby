-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration: Enhance audit_log table for comprehensive audit tracking
-- Adds columns for user tracking, resource identification, IP logging, and severity

-- Add new columns to audit_log table
ALTER TABLE audit_log ADD COLUMN user_telegram_id INTEGER;
ALTER TABLE audit_log ADD COLUMN resource_type TEXT;
ALTER TABLE audit_log ADD COLUMN resource_id TEXT;
ALTER TABLE audit_log ADD COLUMN ip_address TEXT;
ALTER TABLE audit_log ADD COLUMN severity TEXT CHECK(severity IN ('info', 'warning', 'critical')) DEFAULT 'info';

-- Add indexes for efficient querying
CREATE INDEX IF NOT EXISTS idx_audit_log_user_id ON audit_log(user_telegram_id);
CREATE INDEX IF NOT EXISTS idx_audit_log_resource ON audit_log(resource_type, resource_id);
CREATE INDEX IF NOT EXISTS idx_audit_log_severity ON audit_log(severity);
