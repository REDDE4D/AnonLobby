# Rate Limit: Single Warning Per Window

## Problem

When a user forwards 100 media files to the bot with a rate limit of 20 messages per minute, they would receive 80 violations (one for each message after the 20th), which would:

- Immediately trigger an auto-block after just 3 messages over the limit
- Send 80 warning messages
- Send 80 audit log notifications
- Create a poor user experience

## Solution

Added a `warningShownThisWindow` flag to track whether a warning has already been shown in the current rate limit window.

### Changes Made

**File:** `src/bot/services/rateLimit/userRateLimit.ts`

1. **Added new flag to interface:**

   ```typescript
   interface UserRateLimitData {
     // ... existing fields
     warningShownThisWindow?: boolean; // Track if warning was already shown in current window
   }
   ```

2. **Reset flag on new window:**

   ```typescript
   if (windowElapsed >= USER_RATE_LIMIT_WINDOW_MS) {
     userRateLimits.set(userId, {
       messageCount: 1,
       windowStart: now,
       violations: userData.violations,
       warningShownThisWindow: false, // Reset for new window
     });
     return { allowed: true };
   }
   ```

3. **Only increment violations once per window:**

   ```typescript
   const shouldIncrementViolation = !userData.warningShownThisWindow;
   const newViolations = shouldIncrementViolation
     ? userData.violations + 1
     : userData.violations;
   ```

4. **Set flag when showing warning:**

   ```typescript
   userRateLimits.set(userId, {
     ...userData,
     violations: newViolations,
     warningShownThisWindow: true, // Mark as shown
   });
   ```

5. **Only send audit log for new violations:**
   ```typescript
   if (shouldIncrementViolation && (newViolations === 1 || newViolations === 2)) {
     auditSystemEvent(...); // Only log once per window
   }
   ```

## Behavior After Fix

### Scenario: User forwards 100 media files (rate limit: 20/min)

**Before:**

- Messages 1-20: Allowed ✅
- Message 21: Warning 1/3, violation count = 1
- Message 22: Warning 2/3, violation count = 2
- Message 23: Warning 3/3, violation count = 3
- Message 24+: Auto-blocked for 1 hour 🚫
- Total audit logs: 80+

**After:**

- Messages 1-20: Allowed ✅
- Message 21: Warning 1/3, violation count = 1 (first warning this window)
- Messages 22-100: All show "Warning 1/3" but violation stays at 1
- User can continue in next window (after 60 seconds)
- Total audit logs: 1 ✅

## Benefits

1. **Better UX**: Users get one clear warning per burst, not hundreds
2. **Fairer enforcement**: Violations only count once per time window
3. **Reduced spam**: One audit log per violation instead of one per message
4. **Clearer intent**: Differentiates between "spam burst" vs "repeated offender"

## Testing

Added comprehensive test suite in `tests/userRateLimit.test.ts`:

- ✅ Verifies only 1 violation for 70 messages (20 over limit)
- ✅ Confirms all rejected messages show same violation count
- ✅ Validates messages under limit are allowed

## Migration

No database migrations required. The new flag is automatically added to the in-memory cache as needed.
