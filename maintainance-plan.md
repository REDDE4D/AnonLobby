# Enhanced Maintenance Mode Implementation Plan

## Summary

Transform maintenance mode from a simple media blocker into a comprehensive system pause feature with:
- ✅ **Instant blocking** - All messages blocked for regular users (mods/admins bypass)
- ✅ **Queue pausing** - Workers delay jobs until maintenance ends (no message loss)
- ✅ **User notifications** - Broadcast message to all active users with reason and countdown
- ✅ **Auto-updates** - Messages refresh every 10 minutes with remaining time
- ✅ **Quick start UI** - Click Enable → Pick duration → Done (with optional custom reason)
- ✅ **Dynamic control** - Extend/reduce time, edit reason, manual updates

**User Answers:**
- Mods/admins can send messages during maintenance (bypass enabled)
- Jobs are paused (delayed) not canceled - resume after maintenance
- All active users get notification when maintenance starts
- Quick start flow - duration selection immediate, reason optional

## Overview

Update the maintenance mode system to provide instant message blocking, queue pausing, automated user notifications with time tracking, and button-based admin configuration.

## Current System Analysis

**Existing Implementation:**
- Location: `src/bot/middleware/relay/index.ts:201-212`
- Behavior: Only blocks media, allows text messages
- Control: Toggle in `src/bot/handlers/callbacks/admin/systemControl.ts:225-291`
- Storage: Database setting `maintenance_mode` (boolean) cached in `settingsManager`

**Queue System:**
- 6 BullMQ queues in `src/queue/index.ts`
- No built-in pause mechanism (BullMQ doesn't support queue-level pause)
- Workers process jobs independently in `src/workers/`

## Design Decisions

### 1. Queue Pausing Strategy
**Approach:** Worker-level maintenance checks
- Workers check `maintenance_mode` flag from settings cache before processing each job
- If maintenance active, skip processing and either:
  - Re-queue job with delay (for time-sensitive jobs)
  - Wait and retry (for background jobs)
- No queue-level changes needed

**Rationale:** Integrates cleanly with existing settings system, no BullMQ API limitations

### 2. Message Blocking Strategy
**Approach:** Early relay middleware rejection with role exemptions
- Move maintenance check earlier in relay middleware (before any processing)
- Block ALL message types (text and media) for regular users when maintenance active
- **Allow mods and admins to bypass** (similar to content restrictions pattern)
- Return maintenance info message immediately for blocked users

### 3. User Notification System
**Approach:** Broadcast + Periodic Updates
- When maintenance starts: Send info message to all active users (has alias, not banned)
- Store message IDs in new setting: `maintenance_message_ids` (JSONB)
- Scheduled cron job (every 10 minutes): Update all stored messages with current status
- When maintenance ends: Send "back online" message, clear stored IDs

**Notification Message Format:**
```
🛠️ Maintenance Mode Active

{reason or "System maintenance in progress"}

⏱️ Expected duration: X minutes
🕐 Expected end: HH:MM AM/PM

Please try again later.
```

**Update Message Format (sent every 10 min):**
- Edits the original message with updated remaining time
- If time runs out before manual end: Shows "Ending soon..."
- Message updates stop when maintenance ends

### 4. Time Management
**Storage:**
- `maintenance_end_time`: ISO timestamp string (nullable)
- `maintenance_reason`: Text string (nullable)

**UI Patterns:**
- Quick duration buttons: 15min, 30min, 1hr, 2hr, 4hr, Custom
- Adjustment buttons: +15min, +30min, +1hr, -15min, -30min
- Dynamic display of remaining time

### 5. Admin Interface
**Location:** Enhance `src/bot/handlers/callbacks/admin/systemControl.ts`

**Menu Structure (Quick Start Flow):**
```
🛠️ System Control
├─ 🔧 Maintenance Mode [OFF/ON]
   │
   ├─ When OFF: Click "Enable Maintenance"
   │  └─ Immediately shows duration selection:
   │     ├─ [15 minutes] [30 minutes] [1 hour]
   │     ├─ [2 hours] [4 hours] [Custom...]
   │     └─ [📝 Set Reason First] (optional)
   │     → Click duration → Maintenance starts immediately
   │
   ├─ When ON: Show current status + controls
   │  ├─ Status: Remaining X minutes
   │  ├─ Reason: {reason or "System maintenance"}
   │  ├─ Users notified: X users
   │  ├─ Manage Time:
   │  │  ├─ [+15min] [+30min] [+1hr]
   │  │  └─ [-15min] [-30min]
   │  ├─ [📝 Edit Reason]
   │  ├─ [🔄 Send Update Now]
   │  └─ [🛑 End Maintenance]
```

## Implementation Steps

### Phase 1: Database Schema
**File:** Create new migration `db/migrations/070_add_maintenance_enhancements.sql`

**Changes:**
```sql
-- Add new settings to bot_settings table
INSERT INTO bot_settings (key, value, category, description)
VALUES
  ('maintenance_reason', '"System maintenance"', 'system', 'Reason displayed during maintenance mode'),
  ('maintenance_end_time', 'null', 'system', 'ISO timestamp when maintenance ends'),
  ('maintenance_message_ids', '[]', 'system', 'JSONB array of {user_id, message_id} for update tracking')
ON CONFLICT (key) DO NOTHING;
```

### Phase 2: Settings Service Updates
**File:** `src/bot/services/settingsService.ts`

**Changes:**
1. Add getter functions:
   - `getMaintenanceReason()`: Returns string
   - `getMaintenanceEndTime()`: Returns Date | null
   - `getMaintenanceMessageIds()`: Returns Array<{userId: number, messageId: number}>

2. Add setter functions:
   - `setMaintenanceMode(enabled, reason?, endTime?)`: Start/stop maintenance
   - `setMaintenanceEndTime(endTime)`: Update end time
   - `addMaintenanceMessageId(userId, messageId)`: Track sent messages
   - `clearMaintenanceMessageIds()`: Clear all tracked messages

### Phase 3: Worker Maintenance Checks (Pause Jobs)
**Files:**
- `src/workers/processors/relayJobProcessor.ts`
- `src/workers/processors/mediaGroupJobProcessor.ts`

**Changes for Each Worker:**
```typescript
// At start of processor function (after job data extraction)
const maintenanceMode = await getSetting('maintenance_mode');
if (maintenanceMode === true) {
  logger.info('Maintenance mode active, pausing job', { jobId: job.id });

  // Re-queue job with 2-minute delay so it will be retried after maintenance
  // Jobs will continue to be delayed until maintenance ends
  await job.moveToDelayed(Date.now() + 120000);
  return;
}
```

**Behavior:**
- Jobs remain in queue during maintenance (not canceled)
- Workers continuously check and re-delay jobs until maintenance ends
- After maintenance ends, delayed jobs process normally
- No message loss

**Note:** Only apply to relay and media group processors. Admin ops, approval ops, rating updates, and backup invites should continue processing during maintenance.

### Phase 4: Enhanced Relay Middleware Check (with Role Exemptions)
**File:** `src/bot/middleware/relay/index.ts`

**Changes:**
1. Move maintenance check earlier (before race condition check, around line 90)
2. Add role checks to allow mods/admins to bypass
3. Enhance maintenance message to include time remaining and reason

**Implementation:**
```typescript
// Check maintenance mode early (after user fetch, before race condition check)
const maintenanceMode = config.maintenanceMode;
if (maintenanceMode) {
  // Allow mods and admins to bypass maintenance mode (similar to content restrictions)
  const isBypassAllowed = user.role === 'mod' || user.role === 'admin';

  if (!isBypassAllowed) {
    const reason = await getSetting('maintenance_reason');
    const endTime = await getSetting('maintenance_end_time');

    let message = '🛠️ <b>Maintenance Mode Active</b>\n\n';
    message += `${reason || 'System maintenance in progress.'}\n\n`;

    if (endTime) {
      const remaining = Math.max(0, new Date(endTime).getTime() - Date.now());
      const minutes = Math.ceil(remaining / 60000);

      if (minutes > 0) {
        message += `⏱️ Expected duration: ${minutes} minute${minutes !== 1 ? 's' : ''}\n`;
        message += `🕐 Expected end: ${new Date(endTime).toLocaleTimeString()}`;
      } else {
        message += `⏱️ Maintenance ending soon...`;
      }
    } else {
      message += '⏱️ Duration: Indefinite';
    }

    message += '\n\n<i>Please try again later.</i>';

    await ctx.reply(message, { parse_mode: 'HTML' });
    return; // Stop processing
  }

  // Mods/admins bypass - log for audit
  logger.info(`[Maintenance] ${user.role} ${user.alias} bypassed maintenance mode`);
}
```

### Phase 5: Maintenance Notification Service
**File:** Create new `src/bot/services/maintenanceService.ts`

**Functions:**

1. `startMaintenance(reason: string, durationMinutes: number)`
   - Set maintenance_mode = true
   - Set maintenance_reason
   - Set maintenance_end_time (current time + duration)
   - Call `notifyAllUsers()`
   - Log to audit trail

2. `endMaintenance()`
   - Set maintenance_mode = false
   - Send "back online" message to all users
   - Clear maintenance_message_ids
   - Log to audit trail

3. `notifyAllUsers()`
   - Query all active users: `SELECT * FROM users WHERE is_banned = false AND alias IS NOT NULL`
   - Send maintenance info message to each user in batches (50 users, 100ms delay between batches)
   - Store successful message IDs in maintenance_message_ids setting as `[{userId, messageId}, ...]`
   - Handle send failures gracefully (user blocked bot, account deleted, etc.)
   - Return notification statistics (sent, failed)

4. `updateMaintenanceMessages()`
   - Fetch stored message IDs
   - Calculate remaining time
   - Edit each message with updated status
   - Remove failed message IDs from tracking

5. `extendMaintenance(minutesToAdd: number)`
   - Update maintenance_end_time
   - Call `updateMaintenanceMessages()`
   - Log to audit trail

6. `reduceMaintenance(minutesToSubtract: number)`
   - Update maintenance_end_time (ensure not in past)
   - Call `updateMaintenanceMessages()`
   - Log to audit trail

### Phase 6: Scheduled Job for Message Updates
**File:** `src/bot/jobs.ts`

**Changes:**
1. Add new cron job: Every 10 minutes
2. Check if maintenance_mode is active
3. Call `updateMaintenanceMessages()` from maintenance service
4. Auto-end maintenance if end time has passed

**Implementation:**
```typescript
cron.schedule('*/10 * * * *', async () => {
  if (maintenanceUpdateJobRunning) return;

  try {
    maintenanceUpdateJobRunning = true;

    const maintenanceMode = await getSetting('maintenance_mode');
    if (!maintenanceMode) return;

    const endTime = await getSetting('maintenance_end_time');

    // Check if maintenance should auto-end
    if (endTime && new Date(endTime) <= new Date()) {
      logger.info('Maintenance period ended, auto-disabling');
      await endMaintenance();
      return;
    }

    // Update all user messages
    await updateMaintenanceMessages();

  } catch (error) {
    logger.error('Failed to update maintenance messages', { error });
  } finally {
    maintenanceUpdateJobRunning = false;
  }
});
```

### Phase 7: Admin UI Enhancement
**File:** `src/bot/handlers/callbacks/admin/systemControl.ts`

**New Callbacks (Quick Start Flow):**

1. `control:maintenance` (existing - enhance)
   - Show current status
   - If OFF: Show "Enable Maintenance" button → `maintenance:select_duration`
   - If ON: Show current info + management buttons

2. `maintenance:select_duration` (new)
   - Show preset duration buttons: 15min, 30min, 1hr, 2hr, 4hr
   - Show "Custom Duration" button → text input for minutes
   - Show "Set Reason First" button → `maintenance:set_reason_first`
   - Clicking duration → immediately calls `maintenance:start:{duration}` with default reason

3. `maintenance:set_reason_first` (new)
   - Prompt user to enter custom reason
   - Store in session
   - Return to duration selection (with custom reason in session)

4. `maintenance:start:{duration}` (new)
   - Get reason from session or use default: "System maintenance"
   - Call `startMaintenance(reason, duration)`
   - Show confirmation with notification stats
   - Return to maintenance status view

5. `maintenance:custom_duration` (new)
   - Prompt user to enter duration in minutes
   - Store in text input session
   - After input, call `maintenance:start:{customMinutes}`

6. `maintenance:extend:{minutes}` (new)
   - Call `extendMaintenance(minutes)`
   - Refresh status display

7. `maintenance:reduce:{minutes}` (new)
   - Call `reduceMaintenance(minutes)`
   - Refresh status display

8. `maintenance:edit_reason` (new)
   - Store session in `maintenanceReasonSessions` LRUCache
   - Prompt for text input

9. `maintenance:update_now` (new)
   - Call `updateMaintenanceMessages()` immediately
   - Show confirmation

10. `maintenance:end` (new)
   - Call `endMaintenance()`
   - Show confirmation
   - Return to system control menu

**Text Input Handler:**
**File:** `src/bot/handlers/textInput/maintenanceTextHandler.ts` (new)
- Handle reason input from session
- Validate length (max 500 chars)
- Update maintenance_reason setting
- Clear session
- Show confirmation

### Phase 8: Config Updates
**File:** `src/utils/config.ts`

**Changes:**
Add environment variable support (optional, for initial values):
- `MAINTENANCE_REASON` - Default maintenance reason
- `MAINTENANCE_AUTO_END` - Whether to auto-end maintenance after duration

### Phase 9: Integration Testing Checklist
1. Enable maintenance mode with 15-minute duration
2. Verify all users receive notification message
3. Send test message as regular user → should be blocked
4. Verify workers pause relay jobs (check queue stats)
5. Wait 10 minutes → verify messages update with new time
6. Extend maintenance by 30 minutes → verify immediate update
7. Send manual update → verify messages refresh
8. Edit reason → verify next update shows new reason
9. End maintenance early → verify "back online" messages sent
10. Verify queued jobs resume processing
11. Test with no end time set (indefinite maintenance)
12. Test reducing time to past → should auto-end

## Critical Files

### New Files:
- `db/migrations/070_add_maintenance_enhancements.sql` - Database schema
- `src/bot/services/maintenanceService.ts` - Core maintenance logic
- `src/bot/handlers/textInput/maintenanceTextHandler.ts` - Reason input handler

### Modified Files:
- `src/bot/middleware/relay/index.ts` - Enhanced blocking + info message
- `src/bot/handlers/callbacks/admin/systemControl.ts` - Admin UI
- `src/bot/services/settingsService.ts` - Settings helpers
- `src/workers/processors/relayJobProcessor.ts` - Worker pause check
- `src/workers/processors/mediaGroupJobProcessor.ts` - Worker pause check
- `src/bot/jobs.ts` - Scheduled update job
- `src/bot/index.ts` - Register new text handler

### Files to Read:
- `src/utils/settingsManager.ts` - Understand cache behavior
- `src/bot/handlers/callbacks/admin/settingsMenu.ts` - UI pattern reference
- `src/bot/services/userService.ts` - User querying patterns

## Edge Cases & Considerations

1. **Users blocking bot:** Handle send failures gracefully, remove from tracking, don't crash notification process
2. **Negative remaining time:** Display "Ending soon..." if calculated time goes negative
3. **No end time set:** Display "Duration: Indefinite" in messages (for emergency maintenance without known end)
4. **Large user base:** Batch notification sending (50 users per batch, 100ms delay) - tested pattern from relay system
5. **Message edit failures:** Log but don't crash, remove invalid message IDs from tracking array
6. **Maintenance during queue processing:** Jobs continuously delayed, resume after maintenance ends - no loss
7. **Admin commands during maintenance:** Always work (not affected by relay blocking), mods/admins bypass checks
8. **Cache refresh timing:** Call `settingsManager.refresh()` immediately after changes to ensure instant effect
9. **Concurrent maintenance toggles:** Settings update is atomic, last write wins (acceptable for admin-only operation)
10. **Auto-end timing:** Cron job checks every 10 minutes, may run up to 10 minutes past end time before auto-ending
11. **Worker restart during maintenance:** Workers read fresh setting from cache on each job, maintenance state preserved
12. **Message ID storage limit:** JSONB can handle thousands of entries, but practical limit is ~10k users (acceptable)

## Testing Strategy

**Unit Tests:** (if test suite added later)
- Maintenance service functions
- Time calculation logic
- Message formatting

**Integration Tests:**
- Enable → Send messages → Disable flow
- Time extension/reduction
- Auto-end on expiry
- Worker pause/resume

**Manual Tests:**
- Admin UI navigation
- User notification delivery
- Message updates every 10 minutes
- Queue behavior during maintenance

## Implementation Order & Dependencies

**Safe Implementation Order:**
1. **Phase 1** (Database) - Safe to deploy, just adds settings
2. **Phase 2** (Settings Service) - Safe to deploy, just adds helper functions
3. **Phase 3** (Worker Checks) - Safe to deploy, won't trigger until maintenance enabled
4. **Phase 4** (Relay Middleware) - Deploy with caution, test with small maintenance window
5. **Phase 5** (Notification Service) - Safe to deploy, won't trigger until maintenance enabled
6. **Phase 6** (Scheduled Job) - Safe to deploy, only runs when maintenance active
7. **Phase 7** (Admin UI) - Safe to deploy, UI only visible to admins
8. **Phase 8** (Text Handler) - Safe to deploy, only handles maintenance reason input
9. **Phase 9** (Integration) - Register text handler in main bot

**Critical Dependencies:**
- Phase 5 (Notification Service) depends on Phase 2 (Settings helpers)
- Phase 7 (Admin UI) depends on Phase 5 (Notification Service functions)
- Phase 6 (Scheduled Job) depends on Phase 5 (Update functions)
- All phases depend on Phase 1 (Database schema)

**Deployment Strategy:**
- Can deploy Phases 1-3 together (foundation + worker pausing)
- Can deploy Phases 4-6 together (middleware + notifications + updates)
- Can deploy Phases 7-9 together (admin UI)
- Test each group thoroughly before proceeding

**Rollback Plan:**
- If issues occur, disable maintenance mode via database: `UPDATE bot_settings SET value = 'false' WHERE key = 'maintenance_mode'`
- Workers will resume processing immediately
- Admin UI will reflect disabled state
- No data loss (jobs are paused, not canceled)

## Future Enhancements (Out of Scope)

1. Maintenance history log
2. Scheduled maintenance (set future start time)
3. Partial maintenance (specific features only)
4. Maintenance mode API endpoint
5. Push notification to admins when maintenance ends
6. Maintenance announcement preview (test message before broadcast)
