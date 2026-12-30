-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration: Add lobby_rules table
-- Purpose: Store customizable lobby rules that admins can manage
-- Idempotent: Safe to run multiple times

-- Create lobby_rules table
CREATE TABLE IF NOT EXISTS lobby_rules (
    id SERIAL PRIMARY KEY,
    rule_number INTEGER NOT NULL UNIQUE,
    icon VARCHAR(10) NOT NULL,
    title VARCHAR(100) NOT NULL,
    description TEXT NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

-- Create indexes for performance
CREATE INDEX IF NOT EXISTS idx_lobby_rules_is_active ON lobby_rules(is_active);
CREATE INDEX IF NOT EXISTS idx_lobby_rules_rule_number ON lobby_rules(rule_number);

-- Add comment for documentation
COMMENT ON TABLE lobby_rules IS 'Stores lobby rules that admins can create, edit, and toggle. Rules are displayed to users with /rules command.';
