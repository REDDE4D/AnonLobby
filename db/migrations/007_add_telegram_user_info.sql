-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Add Telegram user information fields
ALTER TABLE users ADD COLUMN IF NOT EXISTS first_name TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_name TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS username TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS language_code TEXT;

-- Create index on username for efficient lookups
CREATE INDEX IF NOT EXISTS idx_users_username ON users(username);

-- Note: These fields will be populated/updated when users interact with the bot
