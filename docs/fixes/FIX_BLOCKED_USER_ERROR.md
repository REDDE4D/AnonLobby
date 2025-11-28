# Fix: Blocked User Error (403 Forbidden)

**Date:** 2025-11-17  
**Issue:** Bot crashes when trying to send messages to users who have blocked it  
**Status:** ✅ Fixed

## Problem

The bot was throwing critical errors when users who had blocked the bot interacted with it or when the bot attempted to send them messages. The specific error was:

```
403: Forbidden: bot was blocked by the user
```

This error occurred in:

- Auth middleware (`requireAliasMiddleware`) at line 99
- Any other place where `ctx.reply()` was called for blocked users
- The bot treated these as critical unhandled errors and logged them to the error channel

## Root Cause

When a user blocks a bot on Telegram, any attempt to send them messages results in a 403 error with the message "bot was blocked by the user". The bot's middleware and handlers were not catching this specific error type, treating it as a critical failure rather than an expected scenario.

## Solution

Implemented a comprehensive error handling system for blocked users:

### 1. Created Utility Functions (`src/utils/telegram.ts`)

Added two new utility functions:

```typescript
/**
 * Check if an error is a "bot was blocked by user" error
 */
export function isBlockedByUserError(error: any): boolean;
```

Detects various forms of "user blocked bot" errors:

- "bot was blocked by the user"
- "bot can't initiate conversation with a user"
- "user is deactivated"
- 403 Forbidden errors related to user blocking

```typescript
/**
 * Safely send a message to a user, handling the case where they blocked the bot
 * Returns true if message was sent successfully, false if user blocked the bot
 */
export async function safeSendMessage(
  ctx: any,
  message: string,
  options?: any
): Promise<boolean>;
```

Wraps `ctx.reply()` calls with proper error handling for blocked users.

### 2. Updated Auth Middleware (`src/bot/middleware/auth.ts`)

Replaced all `ctx.reply()` calls in middleware functions with `safeSendMessage()`:

- `checkBannedMiddleware`
- `requireAliasMiddleware`
- `requireModMiddleware`
- `requireAdminMiddleware`

### 3. Enhanced Global Error Handler (`src/bot/index.ts`)

Updated the bot's global error handler to:

1. Detect blocked user errors specifically
2. Log them as info-level events (not critical errors)
3. Prevent cascading error messages
4. Only log actual errors to the critical error channel

## Files Changed

1. **src/utils/telegram.ts**

   - Added `isBlockedByUserError()` function
   - Added `safeSendMessage()` function

2. **src/bot/middleware/auth.ts**

   - Import `safeSendMessage` utility
   - Updated all reply calls to use `safeSendMessage()`

3. **src/bot/index.ts**
   - Import `isBlockedByUserError` utility
   - Enhanced error handler to specifically handle blocked user errors

## Benefits

1. **No More False Alarms**: Blocked user scenarios are logged as informational events, not critical errors
2. **Graceful Degradation**: Bot continues operating normally when users block it
3. **Better Logging**: Actual errors are easier to identify in logs
4. **Reusable Pattern**: `safeSendMessage()` can be used anywhere in the codebase

## Testing Recommendations

1. Have a test user block the bot
2. Verify that interactions from that user don't cause critical errors
3. Check that info-level logs are created for blocked user scenarios
4. Ensure the bot continues to function normally for other users

## Future Improvements

Consider:

1. Adding a database field to track which users have blocked the bot
2. Implementing a cleanup job to remove blocked users from recipient lists
3. Creating metrics to track how many users block the bot over time
4. Using this information in relay targeting logic

## Notes

- This fix is backward compatible and doesn't require any database migrations
- The `safeSendMessage()` function re-throws non-blocked-user errors, maintaining existing error handling
- Info logs include user ID, username, and chat ID for debugging purposes
