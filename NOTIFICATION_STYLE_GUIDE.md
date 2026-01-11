# Unified Lobby Notification Style Guide

This document defines the standard formatting for all lobby notifications to ensure consistency across the bot.

## Core Principles

1. **Visual Hierarchy**: Use separators and headers to create clear sections
2. **Consistent Labeling**: All fields use `<b>Label:</b> Value` format
3. **Emoji Usage**: Each notification type has a specific primary emoji
4. **Timestamp Format**: Always use ISO format with UTC timezone
5. **Moderator Display**: Always show rank emoji + alias

## Standard Notification Template

```
━━━━━━━━━━━━━━━━━━━━━━
{EMOJI} <b>{TITLE}</b>
━━━━━━━━━━━━━━━━━━━━━━

<b>{Field 1}:</b> {Value 1}
<b>{Field 2}:</b> {Value 2}
...

<i>{Footer context or help text}</i>
```

## Notification Type Standards

### 1. Moderation Actions (Lobby Broadcast)

**Used for:** Warnings, Bans, Kicks, Mutes, Unmutes

```
━━━━━━━━━━━━━━━━━━━━━━
⚖️ <b>MODERATION ACTION</b>
━━━━━━━━━━━━━━━━━━━━━━

👤 <b>User:</b> <code>{ALIAS}</code>
{ACTION_EMOJI} <b>Action:</b> <i>{ACTION_NAME}</i>
{DETAIL_EMOJI} <b>{Detail Label}:</b> {Detail Value}
👮 <b>Moderator:</b> {RANK_EMOJI} {MODERATOR_ALIAS}
🕐 <b>Time:</b> {ISO_TIMESTAMP} UTC

<i>📖 Moderation actions are taken to maintain community standards.</i>
```

**Action Emojis:**

- Warning: ⚠️
- Ban: 🚫
- Kick: 👢
- Mute: 🔇
- Unmute: 🔊

### 2. Announcements (Lobby Broadcast)

```
━━━━━━━━━━━━━━━━━━━━━━
🔔 <b>ANNOUNCEMENT</b>
━━━━━━━━━━━━━━━━━━━━━━

📣 <b>From:</b> {LOBBY_NAME}

{ANNOUNCEMENT_CONTENT}

🕐 <b>Time:</b> {ISO_TIMESTAMP} UTC

<i>📌 This message has been pinned for your attention.</i>
```

### 3. Flag Notifications (Admin Group)

```
━━━━━━━━━━━━━━━━━━━━━━
🚩 <b>CONTENT FLAGGED</b>
━━━━━━━━━━━━━━━━━━━━━━

<b>Flagged by:</b> {FLAGGER_ALIAS}
<b>Reason:</b> <i>{REASON_TEXT}</i>

<b>📄 Message Details:</b>
<b>Author:</b> {AUTHOR_ALIAS} <code>(ID: {USER_ID})</code>
<b>Type:</b> {MESSAGE_TYPE}
<b>Sent:</b> {ISO_TIMESTAMP} UTC
<b>Flag ID:</b> <code>#{FLAG_ID}</code>

<i>👁️ Review content and take appropriate action.</i>
```

### 4. Approval Notifications (Admin Group)

```
━━━━━━━━━━━━━━━━━━━━━━
🔔 <b>NEW USER APPROVAL REQUEST</b>
━━━━━━━━━━━━━━━━━━━━━━

👤 <b>User:</b> {TELEGRAM_NAME} <code>(ID: {USER_ID})</code>
✍️ <b>Alias:</b> <code>{ALIAS}</code>
📊 <b>Media submitted:</b> {COUNT} items
🕐 <b>Submitted:</b> {ISO_TIMESTAMP} UTC

<i>👁️ Review submissions and approve or reject below.</i>
```

### 5. User Direct Notifications

#### Warning Notification (Direct PM)

```
⚠️ <b>WARNING RECEIVED</b>

<b>Reason:</b> <i>{REASON}</i>
<b>Warnings:</b> {CURRENT_COUNT} / {MAX_WARNINGS}
<b>Moderator:</b> {RANK_EMOJI} {MODERATOR_ALIAS}
🕐 <b>Time:</b> {ISO_TIMESTAMP} UTC

<i>📖 Contact an administrator if you believe this was a mistake.</i>
```

#### Ban Notification (Direct PM)

```
🚫 <b>YOU HAVE BEEN BANNED</b>

<b>Reason:</b> <i>{REASON}</i>
<b>Moderator:</b> {RANK_EMOJI} {MODERATOR_ALIAS}
🕐 <b>Time:</b> {ISO_TIMESTAMP} UTC

<i>This ban is permanent. You will no longer be able to access the lobby.</i>
```

#### Kick Notification (Direct PM)

```
👢 <b>YOU HAVE BEEN KICKED</b>

<b>Reason:</b> <i>{REASON}</i>
<b>Moderator:</b> {RANK_EMOJI} {MODERATOR_ALIAS}
🕐 <b>Time:</b> {ISO_TIMESTAMP} UTC

<i>You may request re-approval by using /start again.</i>
```

#### Mute Notification (Direct PM)

```
🔇 <b>YOU HAVE BEEN MUTED</b>

<b>Reason:</b> <i>{REASON}</i>
<b>Duration:</b> {DURATION}
<b>Expires:</b> {ISO_TIMESTAMP} UTC
<b>Moderator:</b> {RANK_EMOJI} {MODERATOR_ALIAS}

<i>You cannot send messages until the mute expires.</i>
```

#### Unmute Notification (Direct PM)

```
🔊 <b>YOU HAVE BEEN UNMUTED</b>

<b>Moderator:</b> {RANK_EMOJI} {MODERATOR_ALIAS}
🕐 <b>Time:</b> {ISO_TIMESTAMP} UTC

<i>You can now send messages to the lobby again.</i>
```

#### Welcome Notification (Direct PM)

```
━━━━━━━━━━━━━━━━━━━━━━
✅ <b>WELCOME TO THE LOBBY!</b>
━━━━━━━━━━━━━━━━━━━━━━

<b>Your alias:</b> <code>{ALIAS}</code>
<b>Approved by:</b> {RANK_EMOJI} {MODERATOR_ALIAS}
🕐 <b>Time:</b> {ISO_TIMESTAMP} UTC

<i>Your messages will now be relayed to all lobby members. Use /help to learn more.</i>
```

## Formatting Rules

### 1. Separators

- Always use box-drawing character: `━` (U+2501)
- Standard length: 22 characters
- Format: `━━━━━━━━━━━━━━━━━━━━━━`

### 2. Timestamps

- Always use ISO format: `YYYY-MM-DD HH:MM:SS UTC`
- Convert using: `new Date(timestamp).toISOString().replace('T', ' ').substring(0, 19) + ' UTC'`
- Label format: `🕐 <b>Time:</b> {TIMESTAMP}`

### 3. User References

- Always escape HTML: `escapeHtml(alias)`
- Format with code tag: `<code>{ALIAS}</code>`
- Include ID when relevant: `{ALIAS} <code>(ID: {USER_ID})</code>`

### 4. Moderator Display

- Always include rank emoji: `{RANK_EMOJI} {ALIAS}`
- Get rank emoji: `getRankEmoji(reputation)`
- Label format: `👮 <b>Moderator:</b> {RANK_EMOJI} {MODERATOR_ALIAS}`

### 5. Field Labels

- Always bold: `<b>Label:</b>`
- Always use colon separator
- Values can be plain, code, or italic depending on context:
  - Aliases: `<code>alias</code>`
  - Reasons: `<i>reason text</i>`
  - Counts/IDs: plain text

### 6. Footer Text

- Always italic: `<i>Footer text here.</i>`
- Should provide context or next steps
- Use emoji prefix for visual clarity (📖, 👁️, 📌, etc.)

### 7. Emoji Usage

**Primary Indicators:**

- ⚖️ - Moderation Action
- 🔔 - Announcement / Important Notification
- 🚩 - Content Flag
- ✅ - Success / Welcome
- ⚠️ - Warning
- 🚫 - Ban / Block
- 👢 - Kick
- 🔇 - Mute
- 🔊 - Unmute

**Field Indicators:**

- 👤 - User
- 👮 - Moderator
- 📣 - Announcement Source
- 📄 - Document / Message Details
- 📊 - Statistics
- ✍️ - Alias / Name
- 🕐 - Timestamp
- 📖 - Help / Documentation
- 👁️ - Review / View
- 📌 - Pin / Important

## Implementation

### Utility Functions

Create shared utilities in `src/utils/notificationFormatting.ts`:

```typescript
// Format ISO timestamp
export function formatTimestamp(date: Date | string): string {
  const d = typeof date === "string" ? new Date(date) : date;
  return d.toISOString().replace("T", " ").substring(0, 19) + " UTC";
}

// Create separator line
export function createSeparator(): string {
  return "━━━━━━━━━━━━━━━━━━━━━━";
}

// Format notification header
export function formatNotificationHeader(emoji: string, title: string): string {
  return `${createSeparator()}\n${emoji} <b>${title}</b>\n${createSeparator()}`;
}

// Format moderator display
export function formatModerator(alias: string, reputation: number): string {
  const rankEmoji = getRankEmoji(reputation);
  return `${rankEmoji} ${escapeHtml(alias)}`;
}

// Format user reference
export function formatUserRef(
  alias: string,
  includeCode: boolean = true
): string {
  const escaped = escapeHtml(alias);
  return includeCode ? `<code>${escaped}</code>` : escaped;
}

// Format footer
export function formatFooter(emoji: string, text: string): string {
  return `<i>${emoji} ${text}</i>`;
}
```

## Migration Plan

1. Create `src/utils/notificationFormatting.ts` with utility functions
2. Update `src/bot/services/moderationNotificationService.ts` to use new format
3. Update `src/workers/processors/admin/announceProcessor.ts` for announcements
4. Update `src/bot/services/flagNotificationService.ts` for flags
5. Update approval-related handlers in `src/bot/handlers/callbacks/approval/`
6. Test all notification types in staging environment
7. Deploy to production

## Testing Checklist

- [ ] Moderation actions (warn, ban, kick, mute, unmute) - Lobby broadcast
- [ ] Moderation actions (warn, ban, kick, mute, unmute) - User PM
- [ ] Announcements
- [ ] Flag notifications
- [ ] Approval requests (admin group)
- [ ] Welcome messages (user PM)
- [ ] All timestamps use ISO format
- [ ] All separators are 24 characters
- [ ] All moderator displays include rank emoji
- [ ] All user aliases are escaped and in code tags
- [ ] All footers are italicized with emoji prefix
