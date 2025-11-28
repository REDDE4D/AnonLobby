# Topic Clearing - Database-Backed Solution

## Problem

The `/clearbotlog` (and similar clear commands) were causing all messages in the admin group to be forwarded to the target topic before deletion, because the previous implementation used `forwardMessage` to "verify" topic membership - which doesn't actually verify anything.

## Solution

Implemented a database-backed tracking system for topic messages:

### 1. Database Schema (Migration 013)

Created `topic_messages` table to track all messages sent to topics:

- `message_id`: Telegram message ID
- `chat_id`: Chat where message was sent
- `topic_id`: Forum topic ID
- `topic_type`: One of: `bot_log`, `approval`, `audit`, `flag`
- `created_at`: Timestamp for 48-hour cleanup logic

### 2. Message Tracking

Updated all topic message senders to save message IDs to database:

- **Audit logs** (`src/utils/auditLog.ts`): Tracks audit messages
- **Bot logs** (`src/utils/auditLog.ts`): Tracks operational logs
- **Approval messages** (`src/bot/middleware/relay/approvalFlow.ts`): Tracks approval requests
- **Flag messages** (`src/bot/handlers/commands.ts`): Tracks both flag notifications and forwarded messages

### 3. Cleanup Logic

Updated `clearTopicMessages()` in `src/bot/handlers/callbacks.ts`:

- Queries database for message IDs in the target topic
- Only retrieves messages < 48 hours old (Telegram's deletion limit)
- Attempts to delete each message directly (no forwarding!)
- Removes successfully deleted messages from database
- Provides accurate progress feedback

### 4. Automatic Cleanup

Added cron job in `src/bot/index.ts`:

- Runs every 6 hours
- Removes message records older than 48 hours from database
- Keeps database lean and performant

## Benefits

1. **No unwanted forwarding**: Messages are never forwarded during cleanup
2. **Accurate tracking**: Only deletes messages actually in the topic
3. **Efficient**: Direct lookups instead of scanning hundreds of messages
4. **48-hour aware**: Only attempts to delete messages that can be deleted
5. **Clean database**: Automatic cleanup of old records

## Migration Required

Run migration 013 before deploying:

```bash
npm run migrate
```

## Testing

1. Send some messages to bot log topic
2. Run `/clearbotlog` command
3. Verify only bot log messages are deleted
4. Verify no unwanted forwarding occurs
5. Check database cleanup runs every 6 hours

## Files Modified

- `db/migrations/013_add_topic_messages.sql` - New database table
- `src/types/database.ts` - Added TopicMessage type
- `src/db/index.ts` - Added tracking and cleanup functions
- `src/bot/handlers/callbacks.ts` - Updated clearTopicMessages function
- `src/utils/auditLog.ts` - Added message tracking to audit/bot logs
- `src/bot/middleware/relay/approvalFlow.ts` - Added message tracking for approvals
- `src/bot/handlers/commands.ts` - Added message tracking for flags
- `src/bot/index.ts` - Added cleanup cron job
