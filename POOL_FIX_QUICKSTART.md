# URGENT: Database Pool Exhaustion - Quick Fix

## ⚠️ Critical Error

```
Database pool queue exhaustion
totalConnections: 1
waitingClients: 60
```

## 🔧 Immediate Action Required

### Step 1: Diagnose (30 seconds)

```bash
node scripts/check_db_limits.js
```

### Step 2: Apply Fix Based on Result

#### If database has **1-5 connections** (most free tiers):

Edit `src/db/index.ts` line ~22:

```typescript
max: 3,  // Change from 10 to 3
```

Also update line ~132:

```typescript
const maxConnections = 3; // Change from 10 to 3
```

And line ~54:

```typescript
const utilization = pool.totalCount / 3; // Change from 10 to 3
```

#### If database has **6-10 connections**:

Keep current settings (max: 10) ✅

#### If database has **11-20 connections**:

Edit `src/db/index.ts` line ~22:

```typescript
max: 15,  // Change from 10 to 15
```

Update corresponding lines as above.

### Step 3: Restart Bot

```bash
# Stop current process (Ctrl+C)
npm start
```

### Step 4: Verify

Watch for startup message:

```
✅ Database connection test successful
```

No more queue exhaustion errors should appear.

## 📊 What Changed

1. **Pool max reduced** from 100 → 10 connections
2. **Idle timeout reduced** from 30s → 10s (faster cleanup)
3. **Connection timeout reduced** from 10s → 5s (fail fast)
4. **Added connection recycling** (7500 uses per connection)
5. **Added statement timeout** (30s query limit)
6. **Added startup connection test**

## 🆘 Still Having Issues?

See full documentation: `docs/fixes/DATABASE_POOL_EXHAUSTION.md`

## 💡 Why This Happened

Your database provider limits concurrent connections (common with free tiers). The pool was configured for 100 connections but the database only allows 1-10, causing a massive queue of waiting clients.

**Free tier limits:**

- Neon: 1 connection
- Supabase: 5 connections
- Render: 1 connection
- Railway: Varies

**Solution:** Either reduce pool size to match limits OR upgrade database plan.
