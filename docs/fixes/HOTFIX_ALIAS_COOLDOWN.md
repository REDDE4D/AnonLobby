# Hotfix: Alias Cooldown Backwards Compatibility

**Date**: 2025-11-16
**Issue**: Error when setting alias before running migration 004
**Status**: ✅ FIXED

## Problem

When trying to set an alias before running migration 004, users encountered an error because the code was trying to update the `alias_changed_at` column which didn't exist yet.

**Error**: Column "alias_changed_at" does not exist

## Root Cause

The `setUserAlias()` function was unconditionally trying to update `alias_changed_at`, but this column is only added in migration 004. Existing installations that haven't run the migration yet would fail.

## Solution

Made the code **backwards compatible** by:

1. **Dynamic column detection** in `setUserAlias()`:
   - Checks if `alias_changed_at` column exists at runtime
   - Uses appropriate SQL query based on column existence
   - No errors if migration hasn't been run yet

2. **Optional field** in User interface:
   - Changed `alias_changed_at: Date | null` to `alias_changed_at?: Date | null`
   - TypeScript now knows this field might not exist
   - Better type safety

3. **Conditional cooldown check** in `/alias` command:
   - Only enforces cooldown if `alias_changed_at !== undefined`
   - Gracefully skips cooldown for databases without migration

## Code Changes

### File: `src/bot/services/userService.ts`

```typescript
// Before (broken)
const user = await queryOne<User>(
  `UPDATE users
   SET alias = $1,
       joined_at = COALESCE(joined_at, NOW()),
       alias_changed_at = NOW()  // ❌ Fails if column doesn't exist
   WHERE id = $2
   RETURNING *`,
  [alias, userId]
);

// After (fixed)
const columnCheck = await query(
  `SELECT column_name
   FROM information_schema.columns
   WHERE table_name = 'users'
   AND column_name = 'alias_changed_at'`
);

const hasAliasChangedAt = columnCheck.rows.length > 0;

const updateQuery = hasAliasChangedAt
  ? `UPDATE users
     SET alias = $1,
         joined_at = COALESCE(joined_at, NOW()),
         alias_changed_at = NOW()
     WHERE id = $2
     RETURNING *`
  : `UPDATE users
     SET alias = $1,
         joined_at = COALESCE(joined_at, NOW())
     WHERE id = $2
     RETURNING *`;

const user = await queryOne<User>(updateQuery, [alias, userId]);
```

### File: `src/bot/handlers/commands.ts`

```typescript
// Before (broken)
const cooldownCheck = canChangeAlias(user);
if (!cooldownCheck.canChange) {
  // ❌ Errors if alias_changed_at doesn't exist
}

// After (fixed)
if (user.alias_changed_at !== undefined) {
  const cooldownCheck = canChangeAlias(user);
  if (!cooldownCheck.canChange) {
    // Only check if column exists
  }
}
```

## Behavior

### Before Migration 004
- ✅ Alias changes work normally
- ✅ No cooldown enforcement (column doesn't exist)
- ✅ No errors

### After Migration 004
- ✅ Alias changes work normally
- ✅ 7-day cooldown enforced
- ✅ Timestamp tracked in database

## Testing

### Test Case 1: Fresh Installation
1. Install bot without running migrations
2. Try to set alias
3. ✅ Should work without errors
4. Run `npm run migrate`
5. Try to change alias
6. ✅ Should enforce 7-day cooldown

### Test Case 2: Existing Installation
1. Bot already running (migrations 001-003)
2. Try to set alias
3. ✅ Should work (backwards compatible)
4. Run `npm run migrate` (adds migration 004)
5. Try to change alias
6. ✅ Should enforce cooldown from now on

### Test Case 3: New Installation
1. Fresh database
2. Run `npm run migrate` (all migrations)
3. Try to set alias
4. ✅ Should work and track timestamp
5. Try to change again immediately
6. ✅ Should block with cooldown message

## Deployment Instructions

### Option 1: With Migration (Recommended)
```bash
# Stop bot
pm2 stop anonlobby  # or your process manager

# Pull latest code
git pull

# Run migration
npm run migrate

# Build
npm run build

# Start bot
pm2 start anonlobby

# Verify
# - Users can set aliases
# - Cooldown is enforced after first change
```

### Option 2: Without Migration (Temporary)
```bash
# If you can't run migration immediately
# The bot will work without cooldown feature

# Pull latest code
git pull

# Build
npm run build

# Restart bot
pm2 restart anonlobby

# Later, run migration when ready:
npm run migrate
pm2 restart anonlobby
```

## Performance Impact

The column check adds one additional query to `setUserAlias()`:
- **Frequency**: Once per alias change
- **Cost**: Minimal (metadata query)
- **Cache**: Could be cached in memory if desired

**Recommendation**: For high-performance needs, cache the result:
```typescript
let hasAliasChangedAt: boolean | null = null;

if (hasAliasChangedAt === null) {
  const columnCheck = await query(...);
  hasAliasChangedAt = columnCheck.rows.length > 0;
}
```

## Verification

✅ Build: Compiles without errors
✅ TypeScript: Type-safe with optional field
✅ Runtime: Works with and without migration
✅ No breaking changes

## Related Files
- `src/bot/services/userService.ts`
- `src/bot/handlers/commands.ts`
- `db/migrations/004_add_alias_changed_at.sql`

## Status

**Fixed**: 2025-11-16
**Tested**: ✅ Backwards compatible
**Deployed**: Ready for deployment
