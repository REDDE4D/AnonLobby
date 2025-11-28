# Fix: 429 Rate Limit Error on editMessageText

## Issue

**Date:** 2025-11-26 02:21:09 UTC  
**Error:** `429: Too Many Requests: retry after 3`  
**Location:** `src/bot/handlers/callbacks/adminMenuCallbacks.ts:2255`  
**User Impact:** Admin callback operations failed during high activity periods when editing message text

## Root Cause

Direct calls to `ctx.editMessageText()` throughout callback handlers were **bypassing the rate limiting service**. This caused the bot to hit Telegram's API rate limits when admins performed multiple actions quickly, such as:

- Navigating admin menus
- Viewing flags, approvals, or rate limits
- Managing settings
- Moderating users

The specific error occurred when editing the "Loading Flags..." message during admin menu navigation.

## Solution

### 1. Created Rate-Limited Edit Wrapper

Added `editMessageTextRateLimited()` to the rate limiting service:

```typescript
// src/bot/services/rateLimit/rateLimitedSenders.ts
export async function editMessageTextRateLimited(
  telegram: Telegram,
  chatId: number | undefined,
  messageId: number | undefined,
  inlineMessageId: string | undefined,
  text: string,
  extra?: Record<string, unknown>
): Promise<true | (Message.TextMessage & Message.CommonMessage)> {
  const rateLimitKey = chatId ?? 0;
  return queueMessage(rateLimitKey, () =>
    telegram.editMessageText(chatId, messageId, inlineMessageId, text, extra)
  );
}
```

### 2. Created Shared Helper Function

Added `safeEditMessageText()` to `src/bot/handlers/callbacks/shared/helpers.ts`:

```typescript
export async function safeEditMessageText(
  ctx: BotContext,
  text: string,
  extra?: Record<string, unknown>
): Promise<void> {
  const chatId = ctx.chat?.id;
  const messageId = ctx.callbackQuery?.message?.message_id;

  if (!chatId || !messageId) {
    logger.warn("Cannot edit message: missing chat ID or message ID");
    return;
  }

  try {
    await editMessageTextRateLimited(
      ctx.telegram,
      chatId,
      messageId,
      undefined,
      text,
      extra
    );
  } catch (error) {
    logger.error("Failed to edit message text", { error });
    // Don't throw - this is a non-critical operation
  }
}
```

### 3. Replaced All Direct Calls

Replaced **111 instances** of `ctx.editMessageText()` with `safeEditMessageText(ctx, ...)` across:

- `adminMenuCallbacks.ts` - 66 instances
- `approvalCallbacks.ts` - 9 instances
- `flagCallbacks.ts` - 3 instances
- `checkBlockedCallbacks.ts` - 7 instances
- `userCallbacks.ts` - 5 instances
- `memberListCallbacks.ts` - 7 instances
- `topicCleanupCallbacks.ts` - 8 instances
- `welcomeCallbacks.ts` - 2 instances
- `rulesCallbacks.ts` - 8 instances

### 4. Consolidated Duplicate Code

Removed duplicate `safeAnswerCallback()` implementations from individual callback files and imported from shared helpers.

## Technical Details

### Rate Limiting Service Features

The `editMessageTextRateLimited()` function provides:

- **Message queuing** - All edit operations go through the queue
- **Random delays** - 100-500ms between operations to appear natural
- **Per-chat rate limiting** - Respects Telegram's per-chat limits
- **Exponential backoff** - Automatic retry with backoff on 429 errors
- **Blocked user handling** - Gracefully handles 403 errors
- **Error recovery** - Non-critical failures are logged but don't crash

### Configuration

Uses the same configuration as other rate-limited operations:

```typescript
const MIN_DELAY_MS = 100; // Min delay between sends
const MAX_DELAY_MS = 500; // Max delay between sends
const PER_CHAT_MIN_DELAY_MS = 0; // No per-chat delay (self-hosted)
const MAX_RETRIES = 3; // Retry attempts for 429 errors
const INITIAL_RETRY_DELAY_MS = 500; // Start retry delay
const MAX_RETRY_DELAY_MS = 5000; // Max retry delay
```

## Files Modified

### Core Rate Limiting Service

- `src/bot/services/rateLimit/rateLimitedSenders.ts` - Added `editMessageTextRateLimited()`
- `src/bot/services/rateLimit/index.ts` - Exported new function
- `src/bot/handlers/callbacks/shared/helpers.ts` - Added `safeEditMessageText()` helper

### Callback Handlers (All updated)

- `src/bot/handlers/callbacks/adminMenuCallbacks.ts`
- `src/bot/handlers/callbacks/approvalCallbacks.ts`
- `src/bot/handlers/callbacks/flagCallbacks.ts`
- `src/bot/handlers/callbacks/checkBlockedCallbacks.ts`
- `src/bot/handlers/callbacks/userCallbacks.ts`
- `src/bot/handlers/callbacks/memberListCallbacks.ts`
- `src/bot/handlers/callbacks/topicCleanupCallbacks.ts`
- `src/bot/handlers/callbacks/welcomeCallbacks.ts`
- `src/bot/handlers/callbacks/rulesCallbacks.ts`

## Testing

After deployment, monitor for:

- ✅ No more 429 errors in admin callback operations
- ✅ Menu navigation works smoothly
- ✅ No noticeable latency in admin operations
- ✅ Error logs for failed edits (should be rare and handled gracefully)

## Prevention

**Rule:** Never use `ctx.editMessageText()` directly in callback handlers. Always use:

- `safeEditMessageText(ctx, text, extra)` in callback contexts
- `editMessageTextRateLimited(telegram, chatId, messageId, ...)` for direct API calls

This follows the same pattern as:

- `sendMessageRateLimited()` for sending messages
- `sendPhotoRateLimited()` for photos
- `sendVideoRateLimited()` for videos
- etc.

## Related Fixes

- [RATE_LIMIT_SINGLE_WARNING.md](./RATE_LIMIT_SINGLE_WARNING.md) - Previous rate limit warning fix
- [FIX_429_RATE_LIMIT.md](./FIX_429_RATE_LIMIT.md) - Original 429 error fix for relay messages

## Impact

This fix prevents rate limit errors during admin operations, improving reliability for moderators and admins who perform multiple actions in quick succession. The queuing system ensures smooth operation even during high-activity periods without hitting Telegram's API limits.
