-- SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
-- SPDX-License-Identifier: ISC

-- Migration 118: Alias improvements
-- 1. Auto-resolve case-colliding aliases among active users
-- 2. Case-insensitive unique index on alias for active users
-- Note: Alphanumeric requirement is enforced at application level (validateAlias)
-- Note: Constraint cleanup is handled by migration 000

DO $$
DECLARE
  rec RECORD;
  new_alias TEXT;
  suffix INTEGER;
BEGIN
  -- Drop index if it exists from a previous partial run
  EXECUTE 'DROP INDEX IF EXISTS idx_users_alias_lower_active';

  -- Auto-resolve case-collisions by appending a numeric suffix to newer duplicates.
  -- For each collision group, the oldest user (lowest id) keeps their alias unchanged.
  -- Newer users get a suffix like "_2", "_3", etc.
  FOR rec IN
    SELECT u.id, u.alias, u.telegram_id,
           ROW_NUMBER() OVER (PARTITION BY LOWER(u.alias) ORDER BY u.id) AS rn
    FROM users u
    INNER JOIN (
      SELECT LOWER(alias) AS lower_alias
      FROM users
      WHERE alias IS NOT NULL AND is_archived = FALSE
      GROUP BY LOWER(alias)
      HAVING COUNT(*) > 1
    ) dupes ON LOWER(u.alias) = dupes.lower_alias
    WHERE u.is_archived = FALSE
    ORDER BY LOWER(u.alias), u.id
  LOOP
    IF rec.rn > 1 THEN
      suffix := rec.rn;
      new_alias := rec.alias || '_' || suffix;

      WHILE EXISTS (
        SELECT 1 FROM users
        WHERE LOWER(alias) = LOWER(new_alias) AND is_archived = FALSE
      ) LOOP
        suffix := suffix + 1;
        new_alias := rec.alias || '_' || suffix;
      END LOOP;

      RAISE NOTICE 'Resolving alias collision: user % (telegram_id %) "%" -> "%"',
        rec.id, rec.telegram_id, rec.alias, new_alias;

      UPDATE users SET alias = new_alias WHERE id = rec.id;
    END IF;
  END LOOP;

  -- Create case-insensitive unique index for active users
  EXECUTE 'CREATE UNIQUE INDEX IF NOT EXISTS idx_users_alias_lower_active
           ON users (LOWER(alias))
           WHERE alias IS NOT NULL AND is_archived = FALSE';
END $$;
