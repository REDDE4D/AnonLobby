-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 049: Add category purchase type to archive_purchases

-- Drop the old constraint
ALTER TABLE archive_purchases DROP CONSTRAINT IF EXISTS archive_purchases_purchase_type_check;

-- Add new constraint with 'category' option
ALTER TABLE archive_purchases ADD CONSTRAINT archive_purchases_purchase_type_check
  CHECK (purchase_type IN ('full', 'incremental', 'category'));

-- Add optional category field to track which category was purchased
ALTER TABLE archive_purchases ADD COLUMN IF NOT EXISTS purchased_category TEXT;

-- Update comment
COMMENT ON COLUMN archive_purchases.purchase_type IS 'Type: full (all files), incremental (new files since last purchase), or category (specific media type)';
COMMENT ON COLUMN archive_purchases.purchased_category IS 'For category purchases: the media type purchased (photo, video, document, etc.)';
