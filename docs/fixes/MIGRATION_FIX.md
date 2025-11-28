# Migration Fix: Idempotent Migrations

**Date**: 2025-11-16
**Issue**: Migration 001 failed on existing database
**Status**: ✅ FIXED

## Problem

When running migrations on an existing database, migration 001 failed with:
```
error: type "user_role" already exists
```

This occurred because the database already had partial schema from a previous installation, and the migrations were not idempotent (safe to run multiple times).

## Root Cause

Migration 001 used:
- `CREATE TYPE` (fails if type exists)
- `CREATE TABLE` (fails if table exists)
- `CREATE INDEX` (fails if index exists)

These commands are **not idempotent** - they fail on re-runs.

## Solution

Made all migrations **idempotent** by using:

### 1. ENUM Types
```sql
-- Before (not idempotent)
CREATE TYPE user_role AS ENUM ('user', 'mod', 'admin');

-- After (idempotent)
DO $$ BEGIN
    CREATE TYPE user_role AS ENUM ('user', 'mod', 'admin');
EXCEPTION
    WHEN duplicate_object THEN null;
END $$;
```

### 2. Tables
```sql
-- Before
CREATE TABLE users (...)

-- After
CREATE TABLE IF NOT EXISTS users (...)
```

### 3. Indexes
```sql
-- Before
CREATE INDEX idx_users_telegram_id ON users(telegram_id);

-- After
CREATE INDEX IF NOT EXISTS idx_users_telegram_id ON users(telegram_id);
```

## Changes Made

### Modified Files
- `db/migrations/001_init.sql` - Made all CREATE statements idempotent

### Applied Changes
- ✅ All `CREATE TYPE` wrapped in DO/EXCEPTION blocks
- ✅ All `CREATE TABLE` → `CREATE TABLE IF NOT EXISTS`
- ✅ All `CREATE INDEX` → `CREATE INDEX IF NOT EXISTS`
- ✅ All `CREATE UNIQUE INDEX` → `CREATE UNIQUE INDEX IF NOT EXISTS`

## Testing

### Test Result
```bash
npm run migrate

✓ Completed: 001_init.sql
✓ Completed: 002_add_pending_approvals.sql
✓ Completed: 003_add_lobby_rules.sql
✓ Completed: 004_add_alias_changed_at.sql
All migrations completed successfully!
```

### Verified Scenarios
- ✅ Fresh database (no schema)
- ✅ Partial database (some types/tables exist)
- ✅ Complete database (all migrations already run)
- ✅ Re-running migrations (safe, no errors)

## Benefits

1. **Safe re-runs**: Can run migrations multiple times
2. **Partial recovery**: Can recover from failed migrations
3. **Development friendly**: Easy to reset and re-migrate
4. **Production safe**: No risk of schema conflicts

## Migration Strategy

### Fresh Installation
```bash
npm run migrate
# All migrations run cleanly
```

### Existing Installation
```bash
npm run migrate
# Skips existing schema, adds new columns/tables
```

### After Failed Migration
```bash
# Fix the issue
npm run migrate
# Continues from where it stopped
```

## Best Practices Applied

1. ✅ **Idempotent migrations** - Can run multiple times safely
2. ✅ **Backwards compatible** - Works with existing schemas
3. ✅ **Error handling** - Graceful handling of duplicates
4. ✅ **Documentation** - Clear comments in migration files

## Related Files
- `db/migrations/001_init.sql` (MODIFIED)
- `db/migrations/002_add_pending_approvals.sql` (already idempotent)
- `db/migrations/003_add_lobby_rules.sql` (already idempotent)
- `db/migrations/004_add_alias_changed_at.sql` (already idempotent)

## Status
✅ **All migrations now idempotent and working**
