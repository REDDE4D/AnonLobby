-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 048: Add archive payments support with Telegram Stars

-- Create archive_purchases table to track all purchases
CREATE TABLE IF NOT EXISTS archive_purchases (
  id SERIAL PRIMARY KEY,

  -- User who purchased
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,

  -- Purchase type: full (all files) or incremental (new files since last purchase)
  purchase_type TEXT NOT NULL CHECK (purchase_type IN ('full', 'incremental')),

  -- Pricing breakdown (JSONB for flexibility)
  -- Example: {"photo": 5, "video": 10, "document": 2, "total": 17}
  price_breakdown JSONB NOT NULL,

  -- Total price in Telegram Stars
  total_stars INTEGER NOT NULL,

  -- Payment information from Telegram
  telegram_payment_charge_id TEXT NOT NULL,
  invoice_payload TEXT NOT NULL,

  -- File counts at time of purchase
  -- Example: {"photo": 50, "video": 50, "document": 20, ...}
  file_counts JSONB NOT NULL,

  -- For incremental purchases: only files created after this timestamp
  cutoff_timestamp TIMESTAMP WITH TIME ZONE,

  -- Tracking timestamps
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  delivered_at TIMESTAMP WITH TIME ZONE,

  -- Delivery status: pending, delivering, completed, failed
  delivery_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (delivery_status IN ('pending', 'delivering', 'completed', 'failed')),

  -- Error message if delivery failed
  delivery_error TEXT
);

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_archive_purchases_user_id ON archive_purchases(user_id);
CREATE INDEX IF NOT EXISTS idx_archive_purchases_created_at ON archive_purchases(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_archive_purchases_delivery_status ON archive_purchases(delivery_status);

-- Composite index for finding user's last successful purchase
CREATE INDEX IF NOT EXISTS idx_archive_purchases_user_completed ON archive_purchases(user_id, created_at DESC)
  WHERE delivery_status = 'completed';

-- Add last_archive_purchase_at column to users table for quick lookup
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_archive_purchase_at TIMESTAMP WITH TIME ZONE;

-- Index for filtering users with purchases
CREATE INDEX IF NOT EXISTS idx_users_last_archive_purchase ON users(last_archive_purchase_at DESC)
  WHERE last_archive_purchase_at IS NOT NULL;

-- Comments for documentation
COMMENT ON TABLE archive_purchases IS 'Tracks archive purchases with Telegram Stars payments';
COMMENT ON COLUMN archive_purchases.purchase_type IS 'Type: full (all files) or incremental (new files since last purchase)';
COMMENT ON COLUMN archive_purchases.price_breakdown IS 'Per-category pricing breakdown in JSON format';
COMMENT ON COLUMN archive_purchases.cutoff_timestamp IS 'For incremental purchases: only files after this timestamp';
COMMENT ON COLUMN archive_purchases.delivery_status IS 'Status: pending, delivering, completed, failed';
COMMENT ON COLUMN users.last_archive_purchase_at IS 'Timestamp of user''s last completed archive purchase';
