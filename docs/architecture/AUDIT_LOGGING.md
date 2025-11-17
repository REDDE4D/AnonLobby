# Audit Logging Implementation

## Overview

Complete audit logging system that sends all moderation, admin, and approval actions to the admin group chat.

## Features Implemented

### 1. Audit Log Infrastructure (`src/utils/auditLog.ts`)

- **sendAuditLog(message, context?)**: Core function to send formatted audit messages to admin channel
- **auditModAction(modAlias, targetAlias, action, reason)**: Logs moderation actions (warns, kicks, bans)
- **auditAdminAction(adminAlias, action, details)**: Logs admin actions (promotions, announcements, whitelisting)
- **auditSystemEvent(event, details)**: Logs system events (bot startup, errors)
- **auditApprovalAction(adminAlias, userId, action)**: Logs approval decisions

### 2. HTML Formatting

All messages throughout the bot now use HTML parse mode:

- Converted all `**bold**` markdown to `<b>bold</b>` HTML tags
- Added `parse_mode: 'HTML'` to all message sends
- Ensures consistent formatting across all bot messages

### 3. Moderation Actions Logged

All moderation commands now send audit logs to the admin channel:

- `/warn <alias> <reason>` → "Warning Issued"
- `/kick <alias> <reason>` → "User Kicked"
- `/ban <alias> <reason>` → "User Banned"
- `/unban <alias>` → "User Unbanned"
- `/delwarn <alias>` → "Warning Deleted"
- `/delkick <alias>` → "Kick Deleted"
- `/delban <alias>` → "Ban Deleted"

### 4. Admin Actions Logged

Admin-only commands send detailed audit logs:

- `/promote <alias> <role>` → "User Promoted: {alias}" with new role details
- `/whitelist <alias>` → "User Whitelisted: {alias}"
- `/unwhitelist <alias>` → "User Unwhitelisted: {alias}"
- `/announce <message>` → "Announcement Sent" with message preview (first 100 chars)

### 5. Approval Actions Logged

Media approval decisions are tracked:

- Approve button → "User {userId} approval: approved"
- Reject button → "User {userId} approval: rejected"

### 6. System Events Logged

- Bot startup → "Bot Started" with timestamp

## Message Format

Audit messages follow this format:

```
📋 <b>Audit Log</b>

{emoji} <b>{Action Title}</b>

{Context details}

🕒 {Timestamp}
```

### Example Audit Messages

**Moderation Action:**

```
📋 Audit Log

⚠️ Warning Issued

👤 Moderator: JohnMod
🎯 Target: BadUser123
📝 Reason: Spamming lobby

🕒 2024-01-15 14:30:25
```

**Admin Action:**

```
📋 Audit Log

👑 User Promoted: JaneUser

📝 Details: New role: mod

🕒 2024-01-15 14:32:10
```

**Approval Action:**

```
📋 Audit Log

✅ Media Approval

👤 Admin: AdminUser
🆔 User ID: 12345
✅ Action: approved

🕒 2024-01-15 14:35:42
```

## Configuration

Audit logs are sent to the admin group chat ID specified in `.env`:

```env
ADMIN_GROUP_CHAT_ID=-1003292608332
```

## Implementation Details

- Bot instance is set via `setAuditBotInstance(bot)` in `src/bot/index.ts`
- All audit functions are async and use try-catch to prevent audit logging from breaking bot functionality
- Timestamps use UTC format
- Failed audit sends are logged but don't interrupt command execution

## Files Modified

1. **Created:**

   - `src/utils/auditLog.ts` - Complete audit logging system

2. **Modified:**
   - `src/bot/index.ts` - Added audit bot instance setup and startup event
   - `src/bot/handlers/moderation.ts` - Added audit calls to all mod/admin commands
   - `src/bot/handlers/callbacks.ts` - Added audit calls to approval actions
   - `src/bot/handlers/commands.ts` - Converted markdown to HTML
   - `src/bot/middleware/relay.ts` - Uses HTML parse mode

## Testing

To test the audit logging system:

1. Execute any moderation command (e.g., `/warn testuser spam`)
2. Check the admin group chat for the audit log message
3. Verify the message contains all required details
4. Test admin actions and approval decisions similarly

## Future Enhancements

Possible additions:

- Audit log retention/archival
- Audit log search/filtering
- Weekly/monthly audit reports
- Role change history tracking
- Rule edit audit logging (when rules are modified via /editrules)
