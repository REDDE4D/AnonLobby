-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 112: Add refund/cancel support to archive_purchases
-- Extends the delivery_status constraint to include 'refunded' and 'cancelled', adds refund metadata columns

-- Expand delivery_status CHECK to include 'refunded' and 'cancelled'
ALTER TABLE archive_purchases DROP CONSTRAINT archive_purchases_delivery_status_check;
ALTER TABLE archive_purchases ADD CONSTRAINT archive_purchases_delivery_status_check
  CHECK (delivery_status IN ('pending', 'delivering', 'completed', 'failed', 'refunded', 'cancelled'));

-- Add refund metadata columns
ALTER TABLE archive_purchases ADD COLUMN IF NOT EXISTS refunded_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE archive_purchases ADD COLUMN IF NOT EXISTS refunded_by_admin_id INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE archive_purchases ADD COLUMN IF NOT EXISTS refund_reason TEXT;

-- Partial index for refunded purchases
CREATE INDEX IF NOT EXISTS idx_archive_purchases_refunded
  ON archive_purchases(delivery_status) WHERE delivery_status = 'refunded';

COMMENT ON COLUMN archive_purchases.refunded_at IS 'Timestamp when the refund was issued';
COMMENT ON COLUMN archive_purchases.refunded_by_admin_id IS 'Admin user ID who issued the refund';
COMMENT ON COLUMN archive_purchases.refund_reason IS 'Optional reason for the refund';
