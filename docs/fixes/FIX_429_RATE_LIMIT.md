# Fix: 429 Too Many Requests Error

## Issue

**Date:** 2025-11-18T04:35:03.591Z  
**Error:** `429: Too Many Requests: retry after 3`  
**Location:** `src/bot/middleware/relay/index.ts:81`  
**User Impact:** Messages failed to relay when rate limits were hit

## Root Cause

Multiple direct calls to `ctx.reply()` and `ctx.telegram.sendMessage()` throughout the relay middleware were **bypassing the rate limiting service**. This caused the bot to hit Telegram's API rate limits, especially when:

- Processing media groups with multiple items
- Sending notifications to many users simultaneously
- Handling high-volume message traffic

The specific error occurred at line 81 when sending "📸 Receiving media..." confirmation messages for media group items without rate limiting.

## Solution

Replaced **all** direct `ctx.reply()` and `ctx.telegram.sendMessage()` calls with `sendMessageRateLimited()` from the rate limiting service in:

1. **src/bot/middleware/relay/index.ts**

   - Timeout notifications
   - Error notifications
   - Rate limit exceeded notifications
   - Forwarded message rejection
   - Duplicate media detection
   - Media receiving confirmation (line 81 - where the error occurred)
   - Media group processing notifications
   - Initial media count notifications
   - Permission error notifications
   - Large audience acknowledgments
   - Partial delivery failure notifications
   - Initial requirement not met notifications
   - minimalCtx.reply wrapper function

2. **src/bot/middleware/relay/approvalFlow.ts**
   - Approval submission notifications
   - Admin group approval requests
   - Error notifications

## Technical Details

### Rate Limiting Service Features

The `sendMessageRateLimited()` function provides:

- **Message queuing** - All messages go through a queue
- **Random delays** - 100-500ms between sends to appear natural
- **Per-chat rate limiting** - Minimum 1 second between messages to same chat
- **Exponential backoff** - Automatic retry with backoff on 429 errors
- **Blocked user handling** - Gracefully handles 403 errors
- **Deadlock protection** - Watchdog timer prevents queue from getting stuck

### Configuration

```typescript
const MIN_DELAY_MS = 100; // Min delay between sends
const MAX_DELAY_MS = 500; // Max delay between sends
const PER_CHAT_MIN_DELAY_MS = 1000; // Min delay per chat
const MAX_RETRIES = 3; // Retry attempts for 429 errors
const INITIAL_RETRY_DELAY_MS = 1000; // Start retry delay
const MAX_RETRY_DELAY_MS = 30000; // Max retry delay
```

## Files Modified

- `src/bot/middleware/relay/index.ts` - Replaced 17 direct calls
- `src/bot/middleware/relay/approvalFlow.ts` - Replaced 3 direct calls, added import

## Testing

After deployment, monitor for:

- ✅ No more 429 errors in logs
- ✅ Messages still deliver successfully
- ✅ Acceptable latency (should be minimal due to batching)
- ✅ Queue stats remain healthy (check with `getQueueStats()`)

## Prevention

**Rule:** Never use `ctx.reply()` or `ctx.telegram.sendMessage()` directly in production code. Always use:

- `sendMessageRateLimited()` for text messages
- `sendPhotoRateLimited()` for photos
- `sendVideoRateLimited()` for videos
- `sendMediaGroupRateLimited()` for media groups
- etc.

## Related Issues

- Rate limiting service implemented in: `src/bot/services/rateLimitService.ts`
- Uses LRUCache for memory-efficient tracking: `src/utils/lruCache.ts`
- Integrates with existing batch processing in relay middleware

## Monitoring

Check queue health:

```typescript
import { getQueueStats } from "./services/rateLimitService";
const stats = getQueueStats();
console.log(`Queue: ${stats.queueLength}, Processing: ${stats.isProcessing}`);
```

Clear queue in emergency:

```typescript
import { clearQueue } from "./services/rateLimitService";
clearQueue(); // Clears all pending messages
```
