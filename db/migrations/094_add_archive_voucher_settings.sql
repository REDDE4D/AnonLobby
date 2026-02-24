-- Migration 094: Add 'archive' to setting_category enum
-- Must be in its own transaction before the new value can be used in INSERTs
ALTER TYPE setting_category ADD VALUE IF NOT EXISTS 'archive';
