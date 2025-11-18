# Clear Topics Feature

## Overview

Added admin commands to clear messages from forum topics in the admin group. This helps maintain a clean admin interface by allowing admins to bulk delete messages from specific topics.

## New Commands

### `/clearbotlog`

- **Access Level:** Admin only
- **Description:** Clears all messages in the bot log topic
- **Confirmation:** Requires confirmation via inline button before executing
- **Limitations:** Can only delete messages less than 48 hours old (Telegram API restriction)

### `/clearapprovals`

- **Access Level:** Admin only
- **Description:** Clears all messages in the approvals topic
- **Confirmation:** Requires confirmation via inline button before executing
- **Limitations:** Can only delete messages less than 48 hours old (Telegram API restriction)

### `/clearaudit`

- **Access Level:** Admin only
- **Description:** Clears all messages in the audit log topic
- **Confirmation:** Requires confirmation via inline button before executing
- **Limitations:** Can only delete messages less than 48 hours old (Telegram API restriction)

### `/clearflag`

- **Access Level:** Admin only
- **Description:** Clears all messages in the flag topic
- **Confirmation:** Requires confirmation via inline button before executing
- **Limitations:** Can only delete messages less than 48 hours old (Telegram API restriction)

## How It Works

1. **Command Execution:**

   - Admin executes one of the clear commands (e.g., `/clearbotlog`)
   - Bot checks if the topic is configured
   - Bot displays a confirmation message with inline buttons

2. **Confirmation:**

   - Admin clicks "Yes, Clear [Topic]" to confirm
   - Admin can click "Cancel" to abort the operation

3. **Clearing Process:**

   - Bot sends a test message to the topic to get the latest message ID
   - Bot deletes the test message
   - Bot attempts to delete messages sequentially backwards from the latest ID
   - Stops after 50 consecutive failures or 1000 messages (whichever comes first)
   - Small delays are added every 10 deletions to avoid rate limiting

4. **Results:**
   - Bot displays the number of messages successfully deleted
   - All actions are logged for audit purposes

## Technical Implementation

### Files Modified

1. **`src/bot/handlers/moderation.ts`**

   - Added 4 new command handlers:
     - `clearbotlog`
     - `clearapprovals`
     - `clearaudit`
     - `clearflag`
   - Each command checks for admin role and topic configuration
   - Each command displays confirmation dialog with inline buttons

2. **`src/bot/handlers/callbacks.ts`**
   - Added config import
   - Added 5 new callback handlers:
     - `cancel_clear_topic` - Handles cancellation
     - `confirm_clear_botlog` - Handles bot log clearing
     - `confirm_clear_approvals` - Handles approvals clearing
     - `confirm_clear_audit` - Handles audit log clearing
     - `confirm_clear_flag` - Handles flag clearing
   - Added helper function `clearTopicMessages()` - Core clearing logic
   - Updated admin help text to include new commands

### Helper Function: `clearTopicMessages()`

```typescript
async function clearTopicMessages(
  ctx: BotContext,
  topicId: number
): Promise<number>;
```

**Parameters:**

- `ctx`: Bot context
- `topicId`: The forum topic ID to clear

**Returns:**

- Number of messages successfully deleted

**Algorithm:**

1. Verifies the chat is a forum
2. Sends a test message to get the latest message ID
3. Deletes messages sequentially backwards
4. Stops after 50 consecutive failures or 1000 messages
5. Includes rate limiting protection (100ms delay every 10 deletions)

**Limitations:**

- Can only delete messages less than 48 hours old (Telegram API restriction)
- Cannot delete pinned messages
- Cannot guarantee all messages will be deleted due to Telegram API limitations

## Configuration Requirements

The following environment variables must be set for the respective commands to work:

- `BOT_LOG_TOPIC_ID` - For `/clearbotlog`
- `APPROVAL_TOPIC_ID` - For `/clearapprovals`
- `AUDIT_LOG_TOPIC_ID` - For `/clearaudit`
- `FLAG_TOPIC_ID` - For `/clearflag`

If a topic ID is not configured, the corresponding command will inform the user that the topic is not set up.

## Usage Example

1. Admin runs `/clearbotlog`
2. Bot responds:

   ```
   ⚠️ Clear Bot Log Topic

   This will delete all messages in the bot log topic.

   Are you sure you want to continue?

   [✅ Yes, Clear Bot Log] [❌ Cancel]
   ```

3. Admin clicks "✅ Yes, Clear Bot Log"
4. Bot shows progress:

   ```
   🔄 Clearing bot log topic...
   ```

5. Bot shows results:

   ```
   ✅ Bot Log Cleared

   Successfully deleted 142 message(s) from the bot log topic.
   ```

## Safety Features

1. **Admin-only access:** Only admins can execute these commands
2. **Confirmation required:** All clear operations require explicit confirmation
3. **Topic verification:** Verifies the chat is a forum before attempting to clear
4. **Rate limiting:** Includes delays to avoid hitting Telegram API rate limits
5. **Error handling:** Graceful error handling with informative messages
6. **Logging:** All clearing operations are logged for audit purposes
7. **Safety limits:** Maximum 1000 messages per operation to prevent infinite loops
8. **Consecutive failure limit:** Stops after 50 consecutive failures

## Admin Help Integration

The new commands are automatically included in the admin help menu accessed via:

- `/help` → Click "🔧 Admin Commands" (for admins)
- Inline button: `admin_help`

New section added:

```
🧹 Topic Management (Admin Only)
  /clearbotlog - Clear bot log topic
  /clearapprovals - Clear approvals topic
  /clearaudit - Clear audit log topic
  /clearflag - Clear flag topic
```

## Potential Improvements

1. **Batch deletion:** Implement batch deletion using Telegram's `deleteMessages` API once proper type definitions are available
2. **Progress updates:** Show real-time progress for large clearing operations
3. **Selective deletion:** Add options to delete messages older than X days/hours
4. **Message counting:** Show estimated message count before clearing
5. **Pause/resume:** Add ability to pause and resume long clearing operations

## Notes

- Messages older than 48 hours cannot be deleted due to Telegram API restrictions
- The clearing process uses sequential deletion which may be slow for topics with many messages
- The bot must have admin rights in the group to delete messages
- Pinned messages and service messages may not be deletable
