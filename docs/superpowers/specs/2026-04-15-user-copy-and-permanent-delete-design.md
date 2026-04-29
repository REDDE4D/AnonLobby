# User Copy Between Bots & Permanent Delete

## Overview

Two new dashboard features:
1. **Copy user profile between bots** — transfer a user's core profile data from one bot to another
2. **Permanently delete user** — hard-delete a user and all their data from the database with no recovery

Both available from the user detail page and cross-bot search results.

## Architecture

Follows the existing **Bot API + Dashboard Orchestration** pattern (same as cross-bot moderation). Each bot exposes new API endpoints; the dashboard orchestrates cross-bot operations via HTTP requests with API key auth.

---

## Bot API Endpoints

### `POST /api/users/import-profile` (admin only)

Creates or overwrites a user from an imported profile payload.

**Request body:**
```json
{
  "telegramId": 123456789,
  "alias": "CoolUser",
  "role": "user",
  "reputation": 150,
  "isWhitelisted": false,
  "overwrite": false,
  "firstName": "John",
  "lastName": "Doe",
  "username": "johndoe",
  "weeklyMediaCount": 10,
  "initialMediaCount": 5
}
```

**Responses:**
- Success: `{ "success": true, "userId": 42, "created": true }`
- Conflict (overwrite=false): `{ "success": false, "error": "user_exists", "existingUser": { "id": 7, "alias": "OtherAlias", "reputation": 50 } }`

**Responses:**
- Alias conflict: `{ "success": false, "error": "alias_taken", "takenBy": { "id": 3, "telegramId": 987654321 } }`

**Logic:**
1. Check if user exists by `telegram_id`
2. If exists and `overwrite: false` — return `user_exists` with existing user info
3. Check alias availability — if taken by a different `telegram_id`, return `alias_taken` error
4. If exists and `overwrite: true` — update profile fields (alias, role_id, reputation, is_whitelisted, first_name, last_name, username, weekly_media_count, initial_media_count)
5. If not exists — insert new user row, look up `role_id` from role name via RoleCache. Set `needs_reapproval = FALSE` (admin-initiated copy = auto-approved)
6. Invalidate recipient cache

### `DELETE /api/users/:id/permanent-delete` (admin only)

Hard-deletes user and all related data from the database.

**Response:**
```json
{
  "success": true,
  "deletedTables": {
    "users": 1,
    "archived_users": 2,
    "blocks": 5,
    "warnings": 1,
    "bans": 0,
    "kicks": 0,
    "messages": 42,
    "relayed_messages": 318,
    "mutes": 1,
    "moderation_actions": 3,
    "user_removals": 1,
    "pending_approvals": 0,
    "flags": 0,
    "notes": 2
  }
}
```

**Logic:**
1. Check user exists
2. Check user is not admin/mod (hierarchy_level > 0 blocks deletion)
3. Get `telegram_id` before deletion
4. In a transaction:
   - Delete from `archived_users` WHERE `telegram_id = ?`
   - Delete from `user_removals` WHERE `telegram_id = ?`
   - Delete from `users` WHERE `id = ?` (FK cascades handle: blocks, warnings, bans, kicks, flags, messages, relayed_messages, mutes, moderation_actions, pending_approvals, notes)
5. Invalidate recipient cache
6. Return counts of deleted rows per table

---

## Dashboard Backend Routes

### `POST /api/cross-bot-users/copy`

Orchestrates copying a user profile from one bot to another.

**Request body:**
```json
{
  "telegramId": 123456789,
  "sourceBotId": "bot-uuid-1",
  "targetBotId": "bot-uuid-2",
  "overwrite": false
}
```

**Responses:**
- Success: `{ "success": true, "created": true }`
- Conflict: `{ "success": false, "error": "user_exists", "conflict": { "existingUser": { "id": 7, "alias": "OtherAlias", "reputation": 50 } } }`

**Flow:**
1. Permission check: admin must have `users.management` on both source and target bot
2. Fetch user profile from source bot via `GET /api/users/by-telegram-id/:telegramId`
3. Send profile to target bot via `POST /api/users/import-profile`
4. If `user_exists` and `overwrite: false` — return conflict info
5. Audit log the copy operation

### `DELETE /api/cross-bot-users/permanent-delete`

Permanently deletes a user from specific bots.

**Request body:**
```json
{
  "telegramId": 123456789,
  "botIds": ["bot-uuid-1", "bot-uuid-2"]
}
```

**Response:**
```json
{
  "results": [
    { "botId": "bot-uuid-1", "botName": "Bot A", "success": true, "deletedTables": { "users": 1, "..." : "..." } },
    { "botId": "bot-uuid-2", "botName": "Bot B", "success": false, "error": "User not found" }
  ]
}
```

**Flow:**
1. Permission check: admin must have `users.management` on each target bot
2. For each bot: find user by `telegram_id`, call `DELETE /api/users/:id/permanent-delete`
3. Return per-bot results
4. Audit log with severity `critical`

---

## Frontend — User Detail Page

Two new buttons in **DashboardActions.tsx**:

### "Copy to Bot" Button
- Visible when multi-bot mode is active
- Opens modal with target bot dropdown (excludes current bot)
- On submit: calls `POST /api/cross-bot-users/copy` with `overwrite: false`
- If conflict: second confirmation dialog — "User already exists in [bot] as [alias] (rep: X). Overwrite?"
- On success: toast "User copied to [bot name]"

### "Permanently Delete" Button
- Red styling, placed at bottom of actions (danger zone)
- Opens confirmation modal with:
  - Warning: "This will permanently erase all data for this user. This cannot be undone."
  - Alias confirmation input (must type exact alias to enable delete button)
- On success: toast notification, redirect to users list

Both gated behind `users.management` permission.

---

## Frontend — Cross-Bot Search Results

Per-user action menu (dropdown) on each row in cross-bot search results:

### "Copy to Bot"
- Modal with source bot dropdown (pre-populated with bots user exists in) and target bot dropdown (excludes selected source)
- Same conflict/overwrite flow as user detail page

### "Permanently Delete"
- Modal with checkboxes for each bot the user exists in
- "Select All" option
- Alias confirmation input
- Delete button calls `DELETE /api/cross-bot-users/permanent-delete` with selected botIds

### Permissions
- Actions only shown for bots where admin has `users.management`
- No action menu if admin has no `users.management` on any of the user's bots

---

## Files to Create/Modify

### Bot API (new files)
- `src/api/routes/users/userTransferRoutes.ts` — import-profile endpoint
- `src/api/routes/users/userPermanentDeleteRoutes.ts` — permanent-delete endpoint

### Bot API (modify)
- `src/api/routes/users/index.ts` — register new route files

### Dashboard Backend (new files)
- `dashboard/server/routes/crossBotUserManagementRoutes.ts` — copy and permanent-delete orchestration

### Dashboard Backend (modify)
- `dashboard/server/index.ts` — register new routes

### Dashboard Frontend (new files)
- `dashboard/src/components/userDetail/CopyToBotModal.tsx` — copy modal for user detail page
- `dashboard/src/components/userDetail/PermanentDeleteModal.tsx` — delete confirmation modal
- `dashboard/src/components/crossBotSearch/UserActionMenu.tsx` — action dropdown for search results
- `dashboard/src/components/crossBotSearch/CrossBotCopyModal.tsx` — copy modal with source/target selection
- `dashboard/src/components/crossBotSearch/CrossBotDeleteModal.tsx` — multi-bot delete modal

### Dashboard Frontend (modify)
- `dashboard/src/api/userApi.ts` — add API functions for copy and permanent-delete
- `dashboard/src/components/userDetail/DashboardActions.tsx` — add new action buttons
- `dashboard/src/pages/UserDetailPage.tsx` — add modal state and mutations
- Cross-bot search page (wherever search results are rendered) — add action menu

### Bot API (existing endpoint needed)
- `GET /api/users/by-telegram-id/:telegramId` — if not already present, add to `userDetailRoutes.ts`
