# Issues Fixed - Summary

## Summary

This document tracks all fixes applied to the AnonLobby bot codebase.

---

## Latest Fixes

### Issue: Duplicate Approval Requests (2025-11-18) ✅

**Problem:** Approval requests sent to the admin group were sometimes duplicating (appearing 2 or more times for the same user).

**Root Cause:** The `sendApprovalRequest()` function didn't check if a pending approval already existed before creating a new one. This allowed duplicates in scenarios like:

- Media groups triggering multiple quota completion checks
- Race conditions during concurrent operations
- Retry logic creating multiple approvals

**Solution:** Added a guard check at the start of `sendApprovalRequest()` that queries the database for existing pending approvals. If any exist, the function logs a warning and returns early without creating a duplicate.

**Changes:**

- Updated `src/bot/middleware/relay/approvalFlow.ts`
- Added import for `getUserPendingApprovals` from approvalService
- Added duplicate check before creating new approval

**Impact:**

- ✅ Prevents duplicate approval requests in admin group
- ✅ No database schema changes required
- ✅ Fully backwards compatible
- ✅ Minimal performance impact (one additional indexed query)

**Documentation:** See `docs/fixes/FIX_DUPLICATE_APPROVALS.md` for detailed information.

---

## Media Group Handling Fixes (2025-11-17)

### Issue 1: Media Group Caption HTML Formatting ✅

**Problem:** Media group captions were showing literal HTML tags like `<b>Alias</b>` instead of rendering them as bold text.

**Solution:** Added `parse_mode: "HTML"` to each media item in the media group array. When sending media groups via Telegram's API, the parse mode must be specified on each individual media item, not just as a parameter to the sendMediaGroup function.

**Changes:**

- Updated `relayMediaGroupToRecipient()` function in `src/bot/middleware/relay.ts`
- Added `parse_mode: "HTML" as const` to photo, video, and document media items (lines 699, 707, 715)

---

### Issue 2: Improved Media Group Buffering ✅

**Problem:** Bot used a fixed 1-second timeout which was insufficient for large media uploads (e.g., 100 photos). Users couldn't be sure if the bot received all their media.

**Solution:** Implemented a **dynamic buffering system** that extends the timer when new media arrives in the same group.

**Changes:**

- Increased buffer timeout from 1 second to **2 seconds** after the last media item
- Implemented **dynamic timer reset** - each new media in the group resets the 2-second countdown
- Added new data structures:
  - `mediaGroupTimers` - Tracks active timers per media group
  - `userUploadSessions` - Tracks user upload sessions for album numbering
  - Configuration constants: `MEDIA_GROUP_BUFFER_MS` (2000ms) and `USER_SESSION_TIMEOUT_MS` (10000ms)

**How it works:**

1. When first media arrives → Start 2-second timer + show "Receiving media..." message
2. Each new media in same group → Reset the 2-second timer
3. After 2 seconds of no new media → Process and relay the complete group

---

### Issue 3: Immediate Media Confirmation ✅

**Problem:** Users didn't receive confirmation of how many media items were received before relay processing.

**Solution:** Added two-stage confirmation system:

**Stage 1 - Initial Receipt:**

- When first media in a group arrives: "⏳ Receiving media... Please wait until all items are uploaded."

**Stage 2 - Processing Complete:**

- After buffer timeout: "✅ **X media received**" (where X is the actual count)

**Changes:**

- Added immediate confirmation in `handleMediaGroup()` (lines 112-119)
- Added completion confirmation in `processMediaGroupRelay()` (lines 206-213)

---

### Issue 4: Album Numbering System ✅

**Problem:** When users send multiple albums, there was no indication of which album was which (e.g., "Album 1/10").

**Solution:** Implemented a **session-based album numbering system**.

**How it works:**

1. Each user's upload activity is tracked in a session (expires after 10 seconds of inactivity)
2. Each media group is registered in the user's session and assigned a sequential number
3. Captions now include "Album X/Y" when multiple albums are present in the same session

**Example output:**

```
🥉 JohnDoe
Album 2/5

User's caption here...
```

**Changes:**

- Added helper functions:
  - `getUserSession()` - Get or create user upload session
  - `registerMediaGroupInSession()` - Register media group and get album number
  - `getTotalMediaGroupsInSession()` - Get total album count
- Updated `relayMediaGroupToRecipient()` to accept `albumNumber` and `totalAlbums` parameters
- Updated `relaySenderMediaGroup()` to pass album numbering parameters
- Modified caption formatting to insert album info between alias header and user caption

**Session Management:**

- Sessions expire after 10 seconds of inactivity
- Album numbers are only shown when `totalAlbums > 1`
- Format: `<i>Album X/Y</i>` (italicized)

---

## Testing

All changes have been validated:

- ✅ **ESLint**: No errors (91 pre-existing warnings remain)
- ✅ **TypeScript Build**: Compiles successfully with no errors
- ✅ **Code Quality**: No unused variables or compilation issues

---

## Files Modified

- `src/bot/middleware/relay.ts` - Main relay logic and media group handling
- `src/bot/middleware/relay/approvalFlow.ts` - Approval request deduplication

---

## Technical Details

### Media Group Buffer Flow

```
User uploads 100 photos
  ↓
Photo 1 arrives → Start 2s timer + "Receiving media..."
  ↓
Photos 2-100 arrive → Reset timer on each arrival
  ↓
2 seconds after photo 100 → Process all 100 photos
  ↓
Send "✅ 100 media received"
  ↓
Relay to all recipients with "Album X/Y" if multiple albums
```

### Album Numbering Logic

```
User Session (10s timeout)
  ├─ Album 1 (media_group_id: abc123)
  ├─ Album 2 (media_group_id: def456)
  └─ Album 3 (media_group_id: ghi789)

Each album gets numbered: Album 1/3, Album 2/3, Album 3/3
```

---

## Configuration

New configurable constants in `relay.ts`:

- `MEDIA_GROUP_BUFFER_MS = 2000` - Wait 2 seconds after last media
- `USER_SESSION_TIMEOUT_MS = 10000` - Consider session done after 10 seconds

These can be adjusted based on real-world usage patterns.
