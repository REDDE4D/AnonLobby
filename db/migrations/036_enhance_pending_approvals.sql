-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration: Enhance pending approvals with additional context
-- Created: 2025-12-22
-- Description: Adds columns to pending_approvals for richer approval context including Telegram account details and approval mode

-- Add new columns to pending_approvals
ALTER TABLE pending_approvals
  ADD COLUMN IF NOT EXISTS introduction_text TEXT,
  ADD COLUMN IF NOT EXISTS telegram_account_age_days INTEGER,
  ADD COLUMN IF NOT EXISTS telegram_username TEXT,
  ADD COLUMN IF NOT EXISTS telegram_is_premium BOOLEAN DEFAULT false,
  ADD COLUMN IF NOT EXISTS telegram_language_code TEXT,
  ADD COLUMN IF NOT EXISTS approval_mode TEXT DEFAULT 'media';

-- Add check constraint for approval_mode
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'valid_approval_mode'
    AND conrelid = 'pending_approvals'::regclass
  ) THEN
    ALTER TABLE pending_approvals
      ADD CONSTRAINT valid_approval_mode
      CHECK (approval_mode IN ('media', 'text', 'instant', 'hybrid'));
  END IF;
END $$;

-- Create index for approval mode filtering
CREATE INDEX IF NOT EXISTS idx_pending_approvals_mode ON pending_approvals(approval_mode);

-- Add comments for documentation
COMMENT ON COLUMN pending_approvals.introduction_text IS 'User text introduction for text/hybrid approval modes';
COMMENT ON COLUMN pending_approvals.telegram_account_age_days IS 'Approximate age of Telegram account in days at time of approval request';
COMMENT ON COLUMN pending_approvals.telegram_username IS 'Telegram username (@handle) at time of approval request';
COMMENT ON COLUMN pending_approvals.telegram_is_premium IS 'Whether user has Telegram Premium at time of approval request';
COMMENT ON COLUMN pending_approvals.telegram_language_code IS 'User language code from Telegram profile';
COMMENT ON COLUMN pending_approvals.approval_mode IS 'Mode that triggered this approval: media, text, instant, or hybrid';
