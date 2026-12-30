-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Add role_id FK column to users table
-- Keeps the old 'role' ENUM column for backward compatibility during transition

-- Step 1: Add nullable role_id column
ALTER TABLE users ADD COLUMN IF NOT EXISTS role_id INTEGER REFERENCES roles(id) ON DELETE SET NULL;

-- Step 2: Backfill role_id from existing role ENUM
UPDATE users SET role_id = r.id
FROM roles r
WHERE users.role::text = r.name
  AND users.role_id IS NULL;

-- Step 3: Create index
CREATE INDEX IF NOT EXISTS idx_users_role_id ON users(role_id);

-- Step 4: Set NOT NULL with default after backfill
DO $$
DECLARE
  default_role_id INTEGER;
BEGIN
  SELECT id INTO default_role_id FROM roles WHERE name = 'user';

  -- Set remaining NULLs to default (safety net)
  UPDATE users SET role_id = default_role_id WHERE role_id IS NULL;

  -- Add NOT NULL constraint
  ALTER TABLE users ALTER COLUMN role_id SET NOT NULL;

  -- Set default using EXECUTE (SET DEFAULT requires a constant, not a variable)
  EXECUTE format('ALTER TABLE users ALTER COLUMN role_id SET DEFAULT %s', default_role_id);
END $$;
