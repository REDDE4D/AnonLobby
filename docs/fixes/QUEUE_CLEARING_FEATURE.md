# Queue Clearing Feature - Emergency Recovery

**Date**: 2025-11-21  
**Status**: ✅ Implemented

---

## Overview

This feature provides mechanisms to clear all message queues and reset the bot to a workable state. This is essential for recovering from:

- **Stuck queues** - Messages stuck in processing
- **Memory buildup** - Large queues consuming excessive memory
- **Relay storms** - Too many messages being processed simultaneously
- **State corruption** - Processing state inconsistencies
- **After maintenance** - Clean slate after database/API maintenance

---

## Features

### 1. Automatic Queue Clearing on Restart

Set `CLEAR_QUEUES_ON_RESTART=true` in your `.env` file to automatically clear all queues when the bot restarts.

```env
# Clear all queues and reset bot state on restart
CLEAR_QUEUES_ON_RESTART=true
```

**What gets cleared:**

- ✅ Rate limit queue (outbound message queue)
- ✅ Sender throttle queue (per-user message queue)
- ✅ Processing messages tracking (duplicate prevention)
- ✅ Processing media groups tracking
- ✅ Media group buffers (incomplete album buffers)
- ✅ Last send time cache

**When to use:**

- After extended downtime when queues may have grown large
- When recovering from a hung/stuck state
- After database maintenance
- When messages are taking too long to process

### 2. Manual Queue Clearing Command

Administrators can manually clear all queues without restarting the bot:

```
/clearqueues
```

**Response:**

```
🧹 All Queues Cleared

✅ Rate limit queue cleared
✅ Sender throttle queue cleared
✅ Relay state reset
✅ Media group buffers cleared

The bot is now in a clean state and ready to process new messages.
```

**When to use:**

- Bot is responding slowly or hanging
- Messages are stuck in processing
- Queue statistics show excessive queue lengths
- Emergency recovery without full restart

### 3. Queue Statistics Monitoring

Check current queue status with:

```
/queuestats
```

**Response example:**

```
📊 Queue Statistics

Sender Throttle Queue:
• Active senders: 5
• Messages queued: 12
• Currently processing: 2

Rate Limit Queue:
• Total messages queued: 45
• Active user queues: 8
• Currently processing: 3
• Tracked chats: 142

The sender throttle prevents relay storms by queuing rapid messages from individual users.
The rate limit queue manages outbound Telegram API calls to respect rate limits.
```

---

## Technical Implementation

### Queue Types Cleared

#### 1. Rate Limit Queue (`rateLimitService.ts`)

- **Purpose**: Manages outbound Telegram API calls to prevent rate limiting
- **Clearing**: Rejects all pending messages with error, clears all tracking
- **Function**: `clearQueue()`

#### 2. Sender Throttle Queue (`senderThrottle.ts`)

- **Purpose**: Prevents relay storms by queuing messages per sender
- **Clearing**: Removes all sender queues and processing state
- **Function**: `clearAllSenderQueues()`

#### 3. Relay State (`relay/index.ts`)

- **Purpose**: Tracks processing messages and media group assembly
- **Clearing**: Clears processing message sets and media group buffers
- **Function**: `clearAllRelayState()`
- **Components**:
  - `processingMessages` - Set of message IDs currently being processed
  - `processingMediaGroups` - Set of media group IDs being processed
  - `mediaGroupBuffers` - Incomplete media group albums being assembled

### Configuration

Add to `.env`:

```env
# Clear Queues on Restart (Optional)
# When enabled, clears all message queues and resets bot state on restart
# Useful for recovering from stuck states, overloaded queues, or after maintenance
# Clears: rate limit queue, sender throttle queue, processing messages, media group buffers
# Set to "true" to clear queues on restart, "false" to persist them
# Default: false
CLEAR_QUEUES_ON_RESTART=false
```

---

## Usage Scenarios

### Scenario 1: Bot is Slow or Hanging

**Symptoms:**

- Messages taking minutes to relay
- Users reporting delays
- Queue statistics show large queues

**Solution:**

1. Check queue stats: `/queuestats`
2. Clear queues: `/clearqueues`
3. Monitor: Check `/queuestats` again after 1-2 minutes

### Scenario 2: After Extended Downtime

**Symptoms:**

- Bot was offline for hours/days
- Many pending updates accumulated
- Queues may have old messages

**Solution:**

1. Set in `.env`: `CLEAR_QUEUES_ON_RESTART=true`
2. Set in `.env`: `SKIP_PENDING_UPDATES_ON_RESTART=true`
3. Restart bot
4. Set back to `false` for normal operation

### Scenario 3: After Database Maintenance

**Symptoms:**

- Database was down or slow
- Many messages failed/timed out
- Queues may contain stale operations

**Solution:**

1. Complete database maintenance
2. Run `/clearqueues` to reset bot state
3. Monitor `/queuestats` to verify clean state

### Scenario 4: Memory Usage is High

**Symptoms:**

- Bot memory usage is unusually high
- Queue stats show excessive items
- Performance is degraded

**Solution:**

1. Check queue stats: `/queuestats`
2. If queues are large (>1000 items), clear them: `/clearqueues`
3. Monitor memory usage
4. Consider enabling `CLEAR_QUEUES_ON_RESTART=true` for next restart

---

## Safety Considerations

### What Happens to Queued Messages?

When queues are cleared:

1. **Rate Limit Queue**: All pending messages are rejected with error

   - These were already received by the bot
   - Users won't see errors (already got confirmation)
   - Messages are stored in database, just won't relay

2. **Sender Throttle Queue**: Queued messages are discarded

   - These were already received and confirmed
   - Will be relayed next time user sends a message (queue will be empty)

3. **Processing State**: Tracking is reset

   - Prevents duplicate message relay protection temporarily
   - Very low risk - duplicates are rare and temporary

4. **Media Group Buffers**: Incomplete albums are discarded
   - Only affects albums currently being assembled (2-second window)
   - Users can resend if album is incomplete

### Best Practices

1. **Use During Low Activity**: Clear queues during low-traffic periods when possible
2. **Monitor After Clearing**: Check `/queuestats` after clearing to verify
3. **Not a Regular Solution**: This is for emergency recovery, not routine operation
4. **Investigate Root Cause**: If you need to clear queues often, investigate why:
   - Is database too slow?
   - Are too many users sending at once?
   - Is a specific user causing issues?
   - Are rate limits being hit?

---

## Monitoring

### Commands

- `/queuestats` - View current queue statistics (admin only)
- `/clearqueues` - Clear all queues (admin only)

### Log Messages

Queue clearing produces these log messages:

```
[INFO] 🧹 Clearing all queues and resetting bot state...
[INFO] Rate limit queues cleared
[INFO] [SENDER_THROTTLE] All sender queues cleared
[INFO] [RELAY] All relay state cleared (processingMessages, processingMediaGroups, mediaGroupBuffers)
[INFO] ✅ All queues cleared and bot state reset
```

On startup with `CLEAR_QUEUES_ON_RESTART=true`:

```
[INFO] ⚠️ CLEAR_QUEUES_ON_RESTART is enabled - all queues have been cleared
```

---

## Related Files

- **Config**: `src/utils/config.ts` - Added `clearQueuesOnRestart` config option
- **Main Bot**: `src/bot/index.ts` - Implements `clearAllQueues()` function and startup logic
- **Rate Limit Service**: `src/bot/services/rateLimitService.ts` - Added `clearQueue()` export
- **Sender Throttle**: `src/bot/middleware/relay/senderThrottle.ts` - Added `clearAllSenderQueues()`
- **Relay Middleware**: `src/bot/middleware/relay/index.ts` - Added `clearAllRelayState()`
- **Moderation Handler**: `src/bot/handlers/moderation.ts` - Added `/clearqueues` command
- **Environment Files**: `.env`, `.env.example` - Added `CLEAR_QUEUES_ON_RESTART` setting

---

## Future Enhancements

Possible improvements:

1. **Selective Queue Clearing**: Clear only specific queue types
2. **Queue Pausing**: Temporarily pause queue processing without clearing
3. **Automatic Clearing Triggers**: Auto-clear when queues exceed threshold
4. **Queue Persistence**: Save/restore queues across restarts (opposite of clearing)
5. **Per-User Queue Clearing**: Clear queues for specific problematic users

---

## Summary

The queue clearing feature provides essential emergency recovery capabilities:

✅ **Automatic clearing on restart** - Set `CLEAR_QUEUES_ON_RESTART=true`  
✅ **Manual clearing command** - Use `/clearqueues` as admin  
✅ **Queue monitoring** - Check status with `/queuestats`  
✅ **Complete state reset** - Clears all queue types  
✅ **Safe operation** - Messages already stored in database  
✅ **Well documented** - Clear usage instructions

This feature ensures the bot can always be recovered to a working state, even in worst-case scenarios.
