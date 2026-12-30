-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Add welcome message table for customizable welcome messages
CREATE TABLE IF NOT EXISTS welcome_message (
  id SERIAL PRIMARY KEY,
  message TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT NOW()
);

-- Insert default welcome message only if table is empty (idempotent)
INSERT INTO welcome_message (message)
SELECT '🎉 Welcome to the lobby! We''re excited to have you here.

Feel free to share media, engage with others, and enjoy the community.

Remember to follow the rules and stay active to maintain your membership.'
WHERE NOT EXISTS (SELECT 1 FROM welcome_message LIMIT 1);
