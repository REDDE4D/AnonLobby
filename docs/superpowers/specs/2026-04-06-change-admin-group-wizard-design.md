# Change Admin Group Wizard & MOD_GROUP Removal

**Date:** 2026-04-06
**Status:** Approved

## Summary

Two bundled changes:

1. **Remove MOD_GROUP_CHAT_ID** — The mod group is vestigial. Only one place in the codebase (`socialCommands.ts` invite notifications) actually sends to it. All other notifications (approvals, flags, audit logs) go to the admin group exclusively. Remove it entirely and redirect invite notifications to the admin group.

2. **Add "Change Admin Group" wizard** — A button on the BotEnvironmentPage that opens a multi-step modal for changing the admin group chat ID with validation, forum topic detection, and topic mapping. Currently the only way to change the admin group is editing raw env vars, and the topic detection during provisioning is broken (detected topics are never recorded).

## Part 1: Remove MOD_GROUP_CHAT_ID

### Current Usage

| Location | Usage | Action |
|----------|-------|--------|
| `src/utils/config.ts` | Parses env var | Remove `modGroupChatId` field |
| `src/utils/adminGroupSender.ts` | `sendToModGroup`, `deleteFromModGroup`, `isModGroupConfigured`, `getModGroupChatIdNum` | Remove all mod group functions |
| `src/bot/handlers/commands/socialCommands.ts` | Sends invite notifications to mod group | Redirect to admin group via `sendToAdminGroup` |
| `src/bot/middleware/auth.ts` | Allows callbacks/text from mod group | Remove mod group checks |
| `src/bot/index.ts` | Startup logging | Remove mod group log line |
| `dashboard/server/services/provisioningService.ts` | Generates env file with MOD_GROUP_CHAT_ID | Remove |
| `dashboard/server/services/envManagementService.ts` | Env var schema | Remove from schema |
| `dashboard/src/components/createBot/Step2GroupsForm.tsx` | "Use same group for moderators" checkbox | Remove mod group UI |
| `dashboard/src/components/createBot/Step5Review.tsx` | Review display | Remove mod group display |
| `dashboard/src/components/createBot/CreateBotModal.tsx` | Mod group state | Remove mod group state |
| `.env.example` | Documentation | Remove MOD_GROUP_CHAT_ID |

### Not affected
- No database migrations needed (MOD_GROUP_CHAT_ID was env-only)
- `bot_settings` table unaffected
- `settingsManager.ts` unaffected

## Part 2: Change Admin Group Wizard

### Entry Point

A "Change Admin Group" button in the "Group Chat IDs" category section of `BotEnvironmentPage.tsx`. Opens `ChangeAdminGroupModal.tsx`.

### Wizard Steps

#### Step 1 — Enter & Validate Group ID

- Text input for the new admin group chat ID
- "Validate" button calls existing `POST /api/telegram/validate-admin-group` endpoint
- Displays validation results:
  - Group name and type
  - Bot permissions (admin status, can_delete_messages, can_manage_topics)
  - Whether the group is a forum
- **If validation fails:** show error message, user can edit and retry
- **If valid + not a forum:** skip to Step 3 (confirm)
- **If valid + is a forum:** proceed to Step 2

#### Step 2 — Topic Mapping (forum groups only)

- Shows all detected existing topic IDs
- For each of the 5 topic types (Approvals, Audit Log, Bot Log, Flags, Purchase Log):
  - Dropdown to select from detected topic IDs, or "Create New", or manual entry
  - If current env already has a topic ID that was detected in the new group, pre-fill the mapping
- "Create Missing Topics" button batch-creates unmapped topics via existing `POST /api/telegram/create-topics` endpoint
- After creation, newly created topic IDs auto-fill into the mappings

#### Step 3 — Confirm & Save

- Summary of changes:
  - Old admin group → new admin group (with names)
  - Topic ID mappings (if forum)
- "Save Changes" button calls existing `PUT /api/bots/:id/environment` endpoint to update:
  - `ADMIN_GROUP_CHAT_ID`
  - `APPROVAL_TOPIC_ID`, `AUDIT_LOG_TOPIC_ID`, `BOT_LOG_TOPIC_ID`, `FLAG_TOPIC_ID`, `PURCHASE_TOPIC_ID` (if forum)
- Does **not** restart the bot
- After save: closes modal, shows "restart required" banner on the env page

### Topic Detection Fix

The current `detectExistingTopics()` in `telegramValidationService.ts` is broken — it probes topic IDs 1-50 by sending test messages but never records the results. All topics are initialized as `{ found: false }` at the end.

#### Fix

Rewrite `detectExistingTopics()` to:

1. Probe topic IDs 1-50 by sending/deleting test messages (same approach — Telegram Bot API has no "list topics" endpoint)
2. **Actually store** detected topic IDs in an array as they're found
3. Return a new shape:

```typescript
interface TopicDetectionResponse {
  /** Raw list of topic IDs that exist in the group */
  detectedTopicIds: number[];
  /** Pre-filled mappings where current env vars match detected IDs */
  suggestedMappings: Record<string, TopicDetectionResult>;
}
```

4. For `suggestedMappings`: if the bot's current env has e.g. `APPROVAL_TOPIC_ID=5` and topic ID 5 was detected, pre-fill `approval: { found: true, topicId: 5 }`. This handles the case where the user is re-validating the same group.

5. Since Telegram doesn't expose topic names via Bot API, we **cannot auto-match by name**. The user must manually map detected topic IDs to roles via the Step 2 dropdowns. This is honest about the API limitation.

This fix benefits both the new wizard and the existing provisioning flow (Step2GroupsForm).

## File Changes

### Backend

| File | Change |
|------|--------|
| `src/utils/config.ts` | Remove `modGroupChatId` |
| `src/utils/adminGroupSender.ts` | Remove all mod group functions |
| `src/bot/handlers/commands/socialCommands.ts` | Redirect invite notification to admin group |
| `src/bot/middleware/auth.ts` | Remove mod group from allowed-group checks |
| `src/bot/index.ts` | Remove mod group startup log |
| `dashboard/server/services/telegramValidationService.ts` | Fix `detectExistingTopics()` to store results; new return shape |
| `dashboard/server/routes/telegramRoutes.ts` | No new endpoints — reuse existing validate/create-topics |
| `dashboard/server/services/envManagementService.ts` | Remove MOD_GROUP_CHAT_ID from schema |
| `dashboard/server/services/provisioningService.ts` | Remove mod group from env file generation |
| `.env.example` | Remove MOD_GROUP_CHAT_ID |

### Frontend

| File | Change |
|------|--------|
| `dashboard/src/pages/BotEnvironmentPage.tsx` | Add "Change Admin Group" button |
| **New:** `dashboard/src/components/ChangeAdminGroupModal.tsx` | Wizard modal (3 steps) |
| `dashboard/src/components/createBot/Step2GroupsForm.tsx` | Remove mod group checkbox and fields |
| `dashboard/src/components/createBot/Step5Review.tsx` | Remove mod group from review |
| `dashboard/src/components/createBot/CreateBotModal.tsx` | Remove mod group state |

### Permissions

The existing `validate-admin-group` and `create-topics` endpoints require `topics.manage` permission. The env PUT endpoint requires `environment.manage`. The wizard modal should only be visible to users with `environment.manage` permission (since it ultimately writes env vars). No permission changes needed on the backend — the existing checks are sufficient.

### No Changes Needed

- No database migrations (MOD_GROUP_CHAT_ID was env-only)
- `settingsManager.ts` unaffected (topic routing settings in DB are separate)
- `bot_settings` table unaffected
- `dashboard/src/config/forumTopics.ts` unchanged (already has correct topic definitions)
