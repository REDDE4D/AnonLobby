-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 030: Add Rejection Reasons System
-- Adds predefined rejection reasons for approvals with usage tracking

-- Create rejection_reasons table
CREATE TABLE IF NOT EXISTS rejection_reasons (
  id SERIAL PRIMARY KEY,
  reason_text TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  display_order INTEGER NOT NULL,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  created_by BIGINT,
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),

  CONSTRAINT rejection_reason_text_length CHECK (length(reason_text) >= 3 AND length(reason_text) <= 200),
  CONSTRAINT rejection_reason_display_order_positive CHECK (display_order >= 0)
);

-- Create rejection_reason_usage table for analytics
CREATE TABLE IF NOT EXISTS rejection_reason_usage (
  id SERIAL PRIMARY KEY,
  reason_id INTEGER REFERENCES rejection_reasons(id) ON DELETE SET NULL,
  reason_text TEXT NOT NULL,
  used_by BIGINT,
  used_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  approval_id INTEGER,
  user_id INTEGER,
  is_custom BOOLEAN NOT NULL DEFAULT false
);

-- Create indexes for performance
CREATE INDEX IF NOT EXISTS idx_rejection_reasons_active_order
  ON rejection_reasons(is_active, display_order) WHERE is_active = true;

CREATE INDEX IF NOT EXISTS idx_rejection_reason_usage_reason
  ON rejection_reason_usage(reason_id);

CREATE INDEX IF NOT EXISTS idx_rejection_reason_usage_used_by
  ON rejection_reason_usage(used_by);

CREATE INDEX IF NOT EXISTS idx_rejection_reason_usage_created
  ON rejection_reason_usage(used_at DESC);

-- Insert default rejection reasons
--INSERT INTO rejection_reasons (reason_text, display_order, is_active) VALUES
  --('Low quality content', 1, true),
  --('Spam or promotional material', 2, true),
  --('Violates community guidelines', 3, true),
  --('Inappropriate content', 4, true),
  --('Duplicate account', 5, true),
  --('Insufficient submissions', 6, true),
  --('Bot/automated account', 7, true),
  --('Off-topic content', 8, true)
--ON CONFLICT DO NOTHING;

-- Create trigger function to update updated_at timestamp
CREATE OR REPLACE FUNCTION update_rejection_reasons_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- Create trigger
DROP TRIGGER IF EXISTS rejection_reasons_updated_at_trigger ON rejection_reasons;
CREATE TRIGGER rejection_reasons_updated_at_trigger
    BEFORE UPDATE ON rejection_reasons
    FOR EACH ROW
    EXECUTE FUNCTION update_rejection_reasons_updated_at();
