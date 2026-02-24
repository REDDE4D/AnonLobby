# AnonLobby Codebase Review & Optimization Plan

## Executive Summary
Comprehensive code review identified **3 critical performance issues**, **6 code duplication problems**, **5 database optimizations**, and **6 dead files** (6773 lines) to remove.

---

## Phase 1: Critical Performance Fixes

### 1.1 Redis Lock Connection Leaks [CRITICAL]
**File**: `src/utils/redisLock.ts`

**Problem**: Every call to `acquireRedisLock()`, `releaseRedisLock()`, `isLocked()` creates a new Redis client but doesn't await disconnect. Under high load, this exhausts connection pools.

**Fix**: Create singleton Redis client for lock operations instead of creating/destroying per call.

### 1.2 Recipient Cache Global Invalidation [HIGH]
**File**: `src/bot/services/user/recipientFilter.ts`

**Problem**: `invalidateRecipientCache()` clears ENTIRE cache (all 1000+ senders) when any user blocks someone. Causes DB query spikes.

**Fix**: Add selective invalidation `invalidateRecipientCacheForSender(userId)` and update all callers to use it where possible.

### 1.3 Parallel Batching Rate Limits [HIGH]
**File**: `src/bot/middleware/relay/relayOrchestrator.ts`

**Problem**: 3 parallel × 75 batch = 225 concurrent Telegram API calls hits rate limits (~30 msg/sec limit).

**Fix**: Reduce to 2 parallel × 30 batch with 100ms delay. Add adaptive backoff on 429 responses.

---

## Phase 2: Database Performance

### 2.1 N+1 Query in toggleBlock()
**File**: `src/bot/services/blockService.ts` (lines 97-110)

**Problem**: Calls `isBlocked()` then `blockUser()`/`unblockUser()` = 2 queries.

**Fix**: Single atomic CTE query that deletes if exists, inserts if not.

### 2.2 SQL Injection in Leaderboard
**File**: `src/bot/services/leaderboardService.ts` (line 104)

**Problem**: `'${timeInterval}'` string interpolation in SQL.

**Fix**: Use parameterized query with `$2::interval`.

### 2.3 Excessive SELECT *
**File**: `src/bot/services/user/userCrud.ts`

**Problem**: `getUserById()`, `getAllUsers()`, etc. fetch all 30+ columns when only 3-5 needed.

**Fix**: Add column-specific query variants for high-frequency operations.

---

## Phase 3: Code Duplication Cleanup

### 3.1 Duplicate Functions to Consolidate

| Function | Location 1 | Location 2 | Action |
|----------|-----------|-----------|--------|
| `safeAnswerCallback()` | `callbacks/shared/helpers.ts` | `didYouMeanCallbacks.ts` | Keep in helpers, delete local |
| `sendLobbyNotification()` | `moderation/shared.ts` | `callbacks/shared/helpers.ts` | Keep in moderation/shared, delete from helpers |
| `parseDuration()` | `moderationService.ts` | `didYouMeanCallbacks.ts` | Extract to `src/utils/duration.ts` |
| Permission functions | `moderation/shared.ts` | `callbacks/shared/helpers.ts` | Consolidate naming, keep one set |

### 3.2 Extract Common Patterns

**Safe Delete Message** (27 occurrences across 13 files):
```typescript
// Create: src/utils/telegram.ts
export async function safeDeleteMessage(telegram: Telegram, chatId: number, messageId: number): Promise<boolean>
```

---

## Phase 4: Dead Code Removal

### Files to Delete (6773 lines total)
1. `src/bot/index_old.ts`
2. `src/bot/middleware/relay.ts.old`
3. `src/bot/handlers/callbacks/approvalCallbacks_old.ts` (1490 lines)
4. `src/bot/handlers/moderationTextHandler_old.ts`
5. `src/bot/handlers/moderation/adminCommands_old.ts`
6. `src/workers/processors/adminOpsJobProcessor_old.ts`

**Verification**: Grep for imports before deletion to confirm no runtime references.

---

## Phase 5: Large File Refactoring (Optional)

Files exceeding 500-line guideline:
- `flagCallbacks.ts` - 1129 lines → Split by flag action type
- `memberListCallbacks.ts` - 1002 lines → Split by view type
- `moderationCallbacks.ts` - 769 lines → Split by action type

---

## Implementation Order

| Order | Task | Risk | Files |
|-------|------|------|-------|
| 1 | Redis lock singleton | Low | `redisLock.ts` |
| 2 | Delete dead files | Very Low | 6 files |
| 3 | Rate limit tuning | Medium | `relayOrchestrator.ts` |
| 4 | Selective cache invalidation | Medium | `recipientFilter.ts` + callers |
| 5 | SQL injection fix | Low | `leaderboardService.ts` |
| 6 | toggleBlock N+1 fix | Low | `blockService.ts` |
| 7 | Code duplication cleanup | Low | Multiple files |
| 8 | Safe delete message extraction | Low | 13 files |
| 9 | Large file splitting | Medium | 3 files |

---

## Verification Plan

1. **Redis Lock**: Monitor Redis connection count under load (`redis-cli INFO clients`)
2. **Cache Invalidation**: Log cache hit/miss ratio before and after
3. **Rate Limits**: Monitor 429 error frequency in relay logs
4. **Database**: Check query execution times via pg_stat_statements
5. **General**: Run full relay test with 100+ recipients after each phase

---

## Files to Modify

**Critical Path**:
- `src/utils/redisLock.ts`
- `src/bot/services/user/recipientFilter.ts`
- `src/bot/middleware/relay/relayOrchestrator.ts`

**Database**:
- `src/bot/services/blockService.ts`
- `src/bot/services/leaderboardService.ts`

**Duplication**:
- `src/bot/handlers/callbacks/didYouMeanCallbacks.ts`
- `src/bot/handlers/callbacks/shared/helpers.ts`
- `src/bot/handlers/moderation/shared.ts`
- `src/utils/telegram.ts` (add safeDeleteMessage)
- Create `src/utils/duration.ts`

**Delete**:
- 6 `*_old.*` files
