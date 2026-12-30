-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Add transferred_media column to pending_approvals
-- Stores media metadata (with source bot ID) for approvals transferred from another bot.
-- The file_ids in this JSON reference the SOURCE bot's Telegram files, not the target bot.
ALTER TABLE pending_approvals ADD COLUMN IF NOT EXISTS transferred_media JSONB;
