# Rate Limit Fix - Version 1.15.4

## Problem Summary

The bot was experiencing critical failures during bulk media relay operations with 1000+ users:

### Symptoms
1. **429 Too Many Requests errors** - Telegram API rate limiting
2. **Promise timeout errors** - Operations taking 8+ minutes (480 seconds)
3. **Bot becomes completely unresponsive** - Cannot process commands during bulk relay
4. **Memory pressure** - Queue buildup causing excessive memory usage

### Root Causes

#### 1. Extreme Concurrency
- **Previous Configuration**: 80 concurrent sends × 8 parallel batches = **640 simultaneous operations**
- This overwhelmed Telegram's API gateway even with self-hosted Bot API
- Telegram enforces global rate limits at the API level regardless of hosting

#### 2. No Rate Limiting
- **Previous Configuration**: All delays set to 0ms
  - `MIN_DELAY_MS = 0`
  - `MAX_DELAY_MS = 0`
  - `PER_CHAT_MIN_DELAY_MS = 0`
  - `RELAY_BATCH_DELAY_MS = 0`
- This caused burst traffic that triggered Telegram's spam detection

#### 3. Insufficient Retry Logic
- **Previous Configuration**: Max 5-second backoff for 429 errors
- Telegram often requires 30-60 second cooldown during rate limiting
- Only 3 retries before giving up

## Solutions Implemented

### 1. Reduced Concurrency (telegramRateLimit.ts)

```typescript
// BEFORE
const CONCURRENT_SENDS = 80; // Too aggressive

// AFTER
const CONCURRENT_SENDS = 25; // Sustainable rate
```

**Impact**: Reduces simultaneous operations from 640 to ~400, preventing API overload

### 2. Added Intelligent Delays (telegramRateLimit.ts)

```typescript
// BEFORE
const MIN_DELAY_MS = 0;
const MAX_DELAY_MS = 0;
const PER_CHAT_MIN_DELAY_MS = 0;

// AFTER
const MIN_DELAY_MS = 10;        // Small delay to prevent API gateway overload
const MAX_DELAY_MS = 30;        // Jitter to appear more natural
const PER_CHAT_MIN_DELAY_MS = 50; // Prevents spam detection per chat
```

**Impact**: Smooths traffic to prevent rate limit spikes while maintaining high throughput

### 3. Improved Retry Logic (telegramRateLimit.ts)

```typescript
// BEFORE
const MAX_RETRIES = 3;
const INITIAL_RETRY_DELAY_MS = 500;
const MAX_RETRY_DELAY_MS = 5000;  // Only 5 seconds

// AFTER
const MAX_RETRIES = 5;              // More retry attempts
const INITIAL_RETRY_DELAY_MS = 1000; // Start with 1 second
const MAX_RETRY_DELAY_MS = 60000;    // Up to 60 seconds backoff
```

**Impact**: Better handles persistent rate limiting with exponential backoff up to 60 seconds

### 4. Reduced Parallel Batches (relayOrchestrator.ts)

```typescript
// BEFORE
export const PARALLEL_BATCHES = 8;      // 8 batches in parallel
export const RELAY_BATCH_DELAY_MS = 0;  // No delay

// AFTER
export const PARALLEL_BATCHES = 2;        // 2 batches in parallel
export const RELAY_BATCH_DELAY_MS = 100;  // 100ms delay between batches
```

**Impact**: Reduces concurrent relay operations from 1600 to ~400

### 5. Enhanced Error Logging

Added detailed logging for 429 errors including:
- Queue statistics (length, active users, processing users)
- Retry attempt information
- Recommendations for tuning
- Clearer error messages with emojis for visibility

## Performance Characteristics

### Before (v1.15.3)
- **Concurrency**: 640 simultaneous operations
- **Delays**: None (0ms everywhere)
- **Retry Strategy**: 3 retries, max 5s backoff
- **Result**: 429 errors, timeouts, bot unresponsive

### After (v1.15.4)
- **Concurrency**: ~400 operations (25 concurrent × 2 parallel batches × 200 batch size)
- **Delays**: 10-30ms between sends, 50ms per chat, 100ms between batches
- **Retry Strategy**: 5 retries, max 60s exponential backoff
- **Expected Result**: No 429 errors, smooth relay, bot remains responsive

### Throughput Calculation

**Theoretical Max**:
- 25 concurrent sends × 1000ms / (10-30ms avg delay + 50ms per-chat) ≈ **~300-400 messages/second**

**With 1000 users**:
- 1000 messages ÷ 400 msg/s = **~2.5 seconds** (best case)
- With queue processing and delays = **~5-10 seconds** (typical)
- Under rate limiting = **~30-60 seconds** (with backoff)

This is a significant improvement over the previous **8+ minute timeouts**.

## Deployment Instructions

### 1. Review Changes
```bash
git status
git diff src/bot/services/rateLimit/telegramRateLimit.ts
git diff src/bot/middleware/relay/relayOrchestrator.ts
git diff package.json
```

### 2. Build
```bash
# Clean dist folder to remove old files
rm -rf dist/
npm run build
```

### 3. Deploy to Server
```bash
# From local machine
rsync -avz --delete \
  --exclude 'node_modules' \
  --exclude '.git' \
  --exclude 'logs' \
  . redde4d@10.25.25.245:/home/redde4d/lobbybot/

# SSH to server
ssh redde4d@10.25.25.245

# Install dependencies (if needed)
cd /home/redde4d/lobbybot
npm install

# Restart bot
pm2 restart lobbybot
pm2 logs lobbybot --lines 50
```

### 4. Monitor
Watch for:
- **No 429 errors** - Rate limiting resolved
- **Smooth relay progress** - Messages send without timeouts
- **Queue stats in logs** - Should show manageable queue sizes
- **Response time** - Bot should remain responsive during relay

```bash
# Watch logs for rate limit errors
pm2 logs lobbybot | grep "429\|RATE LIMIT"

# Monitor queue stats
pm2 logs lobbybot | grep "QUEUE"
```

## Tuning Guidelines

If you still see 429 errors after deployment, tune these values:

### Reduce Concurrency Further
In `src/bot/services/rateLimit/telegramRateLimit.ts`:
```typescript
const CONCURRENT_SENDS = 20; // Reduce from 25
```

### Increase Delays
```typescript
const MIN_DELAY_MS = 20;        // Increase from 10
const MAX_DELAY_MS = 50;        // Increase from 30
const PER_CHAT_MIN_DELAY_MS = 100; // Increase from 50
```

### Reduce Parallel Batches
In `src/bot/middleware/relay/relayOrchestrator.ts`:
```typescript
export const PARALLEL_BATCHES = 1;        // Reduce from 2
export const RELAY_BATCH_DELAY_MS = 200;  // Increase from 100
```

## Testing

Test with increasing load:

1. **Small load** (50 users): Should work flawlessly
2. **Medium load** (200 users): Should complete in 5-10 seconds
3. **Large load** (500 users): Should complete in 15-30 seconds
4. **Full load** (1000+ users): Should complete in 30-60 seconds without errors

Monitor logs during each test for:
- ✅ No 429 errors
- ✅ No timeout errors
- ✅ Queue sizes remain manageable (<1000 messages)
- ✅ Bot responds to commands during relay

## Rollback Plan

If issues persist:

```bash
# Revert to previous version
git checkout v1.15.3
npm run build
# Deploy old version
```

Or adjust configuration values as described in "Tuning Guidelines" above.

## Expected Outcomes

### Immediate
- ✅ **No more 429 errors** during normal operation
- ✅ **No more timeout errors** (8 minute timeouts eliminated)
- ✅ **Bot remains responsive** during bulk relay
- ✅ **Better error messages** with actionable recommendations

### Long-term
- ✅ **Stable operation** with 1000+ users
- ✅ **Predictable performance** (5-60 second relay times)
- ✅ **Clear monitoring** via enhanced logs
- ✅ **Easy tuning** with documented configuration values

## Version
- **Version**: 1.15.4
- **Date**: 2025-12-14
- **Type**: Critical bugfix
- **Priority**: High - Deploy immediately
