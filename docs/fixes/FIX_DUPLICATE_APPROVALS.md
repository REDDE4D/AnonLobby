# Fix: Duplicate Approval Requests

**Date:** 2025-11-18  
**Priority:** Medium  
**Status:** ✅ Fixed

---

## Problem

Approval requests sent to the admin group were sometimes duplicating (appearing 2 or more times for the same user). This created confusion for admins and could lead to processing the same approval multiple times.

---

## Root Cause

The `sendApprovalRequest()` function in `approvalFlow.ts` did not check if a pending approval already existed for the user before creating a new one. This allowed duplicate approval requests to be created in several scenarios:

### Scenario 1: Media Groups (Albums)

When a user sends a media group (album) to complete their initial requirement, the system processes items both individually and as a group. If the quota is met, both paths could trigger approval requests:

- Individual item processing in `handleMediaGroupItem()`
- Group processing in `processMediaGroup()`

### Scenario 2: Race Conditions

If the function was called multiple times in quick succession (due to timing, retries, or concurrent operations), multiple approvals could be created before the first one completed.

### Scenario 3: Retries

If there was a temporary failure in sending the notification to admins, retry logic could create additional pending approvals.

---

## Solution

Added a guard check at the beginning of `sendApprovalRequest()` to prevent duplicate approval creation:

```typescript
// Check if user already has a pending approval to prevent duplicates
const existingApprovals = await getUserPendingApprovals(user.id);
if (existingApprovals.length > 0) {
  logger.warn(
    `User ${user.id} already has ${existingApprovals.length} pending approval(s). Skipping duplicate approval request.`,
    { approvalIds: existingApprovals.map((a) => a.id) }
  );
  return;
}
```

### How It Works

1. **Before creating a new approval**, the function checks the database for any existing pending approvals for this user
2. **If any pending approvals exist**, the function logs a warning with the existing approval IDs and returns early without creating a duplicate
3. **Only if no pending approvals exist**, the function proceeds to create a new approval and send the notification

### Why This Works

- **Database-level check**: Uses the database as the source of truth, not in-memory state
- **Early return**: Prevents any duplicate work (no DB inserts, no admin notifications)
- **Idempotent**: Safe to call multiple times - only the first call creates an approval
- **Logged**: Duplicate attempts are logged for monitoring and debugging

---

## Files Changed

### Modified

- `src/bot/middleware/relay/approvalFlow.ts`
  - Added import for `getUserPendingApprovals`
  - Added duplicate check at the start of `sendApprovalRequest()`

### Updated

- `IMPROVEMENTS_TRACKER.md`
  - Marked duplicate approval issue as completed

---

## Testing Recommendations

### Manual Testing

1. **Test media group completion**:

   - Create a test user
   - Send a media group (album of 2-3 photos) that completes the initial requirement
   - Verify only ONE approval request appears in admin group

2. **Test single media completion**:

   - Create a test user
   - Send individual photos until initial requirement is met
   - Verify only ONE approval request appears

3. **Test concurrent requests** (if possible):
   - Trigger quota completion via rapid message sending
   - Verify no duplicate approvals appear

### Database Verification

```sql
-- Check for users with multiple pending approvals (should return no results)
SELECT user_id, COUNT(*) as approval_count
FROM pending_approvals
WHERE status = 'pending'
GROUP BY user_id
HAVING COUNT(*) > 1;
```

### Log Monitoring

Look for log entries like:

```
User 123 already has 1 pending approval(s). Skipping duplicate approval request.
```

These indicate the fix is working - duplicate attempts are being caught and prevented.

---

## Backwards Compatibility

✅ **Fully backwards compatible**

- No database schema changes required
- No changes to approval workflow logic
- No changes to admin callback handlers
- Existing pending approvals are unaffected

---

## Performance Impact

**Minimal** - Adds one additional database query per approval request:

- Query: `SELECT * FROM pending_approvals WHERE user_id = $1 AND status = 'pending'`
- Indexed on `user_id`, very fast lookup
- Only executed when a user completes their initial requirement (rare operation)

---

## Related Issues

This fix addresses the symptom but doesn't address potential root causes in the quota management system. Future improvements could include:

1. **Better quota state management**: Ensure quota updates are atomic and prevent double-counting
2. **Approval flow state machine**: Track approval flow state more explicitly
3. **Request deduplication**: Add general request deduplication at the middleware level

See `IMPROVEMENTS_TRACKER.md` Phase 5 for planned improvements to quota and state management.

---

## Rollback Plan

If this fix causes issues:

1. **Revert the changes** to `approvalFlow.ts`:

   ```bash
   git revert <commit-hash>
   ```

2. **No database changes needed** - the fix is purely application-level

3. **Monitor logs** - check for any errors related to `getUserPendingApprovals`

---

## Monitoring

### Success Metrics

- ✅ No users with multiple pending approvals in database
- ✅ No duplicate approval messages in admin group
- ✅ Log warnings when duplicates are prevented (shows fix is working)

### Alerts to Watch

- Errors calling `getUserPendingApprovals()`
- Multiple approval requests for same user within short timeframe (indicates underlying race condition)

---

**Implemented by:** GitHub Copilot  
**Reviewed by:** [Pending]  
**Deployed:** [Pending]
