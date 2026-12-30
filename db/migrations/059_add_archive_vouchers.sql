-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 059: Add archive voucher system for free purchases

-- Create vouchers table
CREATE TABLE IF NOT EXISTS archive_vouchers (
  id SERIAL PRIMARY KEY,

  -- Voucher code (unique, case-insensitive)
  code TEXT NOT NULL UNIQUE,

  -- Creation metadata
  created_by_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),

  -- Expiration (NULL = never expires)
  expires_at TIMESTAMP WITH TIME ZONE,

  -- Redemption tracking
  status TEXT NOT NULL DEFAULT 'unused'
    CHECK (status IN ('unused', 'redeemed', 'revoked', 'expired')),

  -- Redemption metadata (NULL if not redeemed)
  redeemed_by_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  redeemed_at TIMESTAMP WITH TIME ZONE,

  -- Link to the purchase this voucher was used for
  purchase_id INTEGER REFERENCES archive_purchases(id) ON DELETE SET NULL,

  -- Notes/description for admin reference
  notes TEXT
);

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_archive_vouchers_code_lower ON archive_vouchers(LOWER(code));
CREATE INDEX IF NOT EXISTS idx_archive_vouchers_status ON archive_vouchers(status);
CREATE INDEX IF NOT EXISTS idx_archive_vouchers_created_by ON archive_vouchers(created_by_user_id);
CREATE INDEX IF NOT EXISTS idx_archive_vouchers_redeemed_by ON archive_vouchers(redeemed_by_user_id);
CREATE INDEX IF NOT EXISTS idx_archive_vouchers_expires_at ON archive_vouchers(expires_at)
  WHERE expires_at IS NOT NULL;

-- Composite index for finding active vouchers
CREATE INDEX IF NOT EXISTS idx_archive_vouchers_active ON archive_vouchers(status, expires_at)
  WHERE status = 'unused';

-- Add voucher reference to archive_purchases table
ALTER TABLE archive_purchases ADD COLUMN IF NOT EXISTS voucher_id INTEGER
  REFERENCES archive_vouchers(id) ON DELETE SET NULL;

-- Index for voucher purchases
CREATE INDEX IF NOT EXISTS idx_archive_purchases_voucher ON archive_purchases(voucher_id)
  WHERE voucher_id IS NOT NULL;

-- Comments
COMMENT ON TABLE archive_vouchers IS 'Tracks one-time voucher codes for free archive access';
COMMENT ON COLUMN archive_vouchers.code IS 'Unique voucher code (case-insensitive matching)';
COMMENT ON COLUMN archive_vouchers.status IS 'Status: unused, redeemed, revoked, or expired';
COMMENT ON COLUMN archive_vouchers.expires_at IS 'Expiration timestamp (NULL = never expires)';
COMMENT ON COLUMN archive_vouchers.notes IS 'Admin notes about the voucher purpose/recipient';
COMMENT ON COLUMN archive_purchases.voucher_id IS 'Reference to voucher used for this purchase (NULL if paid)';
