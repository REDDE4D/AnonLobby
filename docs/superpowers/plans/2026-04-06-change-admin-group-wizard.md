# Change Admin Group Wizard & MOD_GROUP Removal — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a guided wizard for changing the admin group from the dashboard, fix broken topic detection, and remove the vestigial MOD_GROUP_CHAT_ID.

**Architecture:** Two workstreams executed sequentially — first remove MOD_GROUP references across bot + dashboard (clean deletion), then fix topic detection in the backend, then build the ChangeAdminGroupModal frontend component that reuses existing validation/creation endpoints.

**Tech Stack:** TypeScript, React, grammy (Telegram Bot API), Express, Telegram Bot API

**Spec:** `docs/superpowers/specs/2026-04-06-change-admin-group-wizard-design.md`

---

## File Map

### Modified Files

| File | Responsibility |
|------|---------------|
| `src/utils/config.ts` | Remove `modGroupChatId` from Config interface and parsing |
| `src/utils/adminGroupSender.ts` | Remove all mod group utility functions |
| `src/bot/index.ts` | Remove mod group startup log |
| `src/bot/handlers/commands/socialCommands.ts` | Redirect invite notification from mod group to admin group |
| `src/bot/middleware/auth.ts` | Remove mod group from allowed-group checks |
| `.env.example` | Remove MOD_GROUP_CHAT_ID line |
| `dashboard/server/services/provisioningService.ts` | Remove modGroupChatId from interface and env generation |
| `dashboard/server/services/envManagementService.ts` | Remove MOD_GROUP_CHAT_ID from schema |
| `dashboard/server/services/telegramValidationService.ts` | Fix `detectExistingTopics()` to actually store results |
| `dashboard/src/types/telegram.ts` | Add `detectedTopicIds` to `AdminGroupValidationResult` |
| `dashboard/src/components/createBot/Step2GroupsForm.tsx` | Remove mod group UI |
| `dashboard/src/components/createBot/Step5Review.tsx` | Remove mod group from review |
| `dashboard/src/components/createBot/CreateBotModal.tsx` | Remove mod group state |
| `dashboard/src/pages/BotEnvironmentPage.tsx` | Add "Change Admin Group" button, wire up modal |

### New Files

| File | Responsibility |
|------|---------------|
| `dashboard/src/components/ChangeAdminGroupModal.tsx` | 3-step wizard modal for changing admin group |

---

## Task 1: Remove MOD_GROUP from bot config and utilities

**Files:**
- Modify: `src/utils/config.ts:9,189`
- Modify: `src/utils/adminGroupSender.ts:30-93`
- Modify: `.env.example:24`

- [ ] **Step 1: Remove `modGroupChatId` from Config interface**

In `src/utils/config.ts`, remove line 9:

```typescript
// DELETE this line:
modGroupChatId?: string;
```

- [ ] **Step 2: Remove `modGroupChatId` from config parsing**

In `src/utils/config.ts`, remove line 189:

```typescript
// DELETE this line:
modGroupChatId: process.env.MOD_GROUP_CHAT_ID || undefined,
```

- [ ] **Step 3: Remove mod group functions from adminGroupSender.ts**

In `src/utils/adminGroupSender.ts`, remove these functions entirely (lines 30-37, 56-63, 72-77, 87-93):

- `sendToModGroup()` (lines 30-37)
- `deleteFromModGroup()` (lines 56-63)
- `isModGroupConfigured()` (lines 72-77)
- `getModGroupChatIdNum()` (lines 87-93)

Also remove the "Admin/Mod" part from the file's doc comment (line 4) — change to just "Admin Group Send Guards".

- [ ] **Step 4: Remove MOD_GROUP_CHAT_ID from .env.example**

In `.env.example`, remove line 24:

```
MOD_GROUP_CHAT_ID=
```

- [ ] **Step 5: Verify no remaining references**

Run: `grep -r "modGroupChatId\|MOD_GROUP_CHAT_ID" src/ --include="*.ts" | grep -v node_modules`

Expected: Only hits in files we'll modify in later tasks (socialCommands.ts, auth.ts, bot/index.ts).

- [ ] **Step 6: Commit**

```bash
git add src/utils/config.ts src/utils/adminGroupSender.ts .env.example
git commit -m "refactor: remove MOD_GROUP_CHAT_ID from config and utilities"
```

---

## Task 2: Remove MOD_GROUP from bot handlers and middleware

**Files:**
- Modify: `src/bot/index.ts:91-95`
- Modify: `src/bot/handlers/commands/socialCommands.ts:345-384`
- Modify: `src/bot/middleware/auth.ts:360-361,384-385`

- [ ] **Step 1: Remove mod group startup log from bot/index.ts**

In `src/bot/index.ts`, delete lines 91-95:

```typescript
// DELETE these lines:
if (config.modGroupChatId) {
  logger.info(`Mod Group Chat ID: ${config.modGroupChatId}`);
} else {
  logger.info("Mod Group Chat ID: not configured");
}
```

- [ ] **Step 2: Redirect invite notification to admin group in socialCommands.ts**

In `src/bot/handlers/commands/socialCommands.ts`, replace lines 345-384 with:

```typescript
  // Send notification to admin group
  if (config.adminGroupChatId) {
    try {
      const rankEmoji = getRankEmoji(user.reputation);
      const notificationText =
        `🎟 <b>New Invite Recommendation</b>\n\n` +
        `<b>From:</b> ${rankEmoji} ${escapeHtml(user.alias)}\n` +
        `<b>Reason:</b> <i>${escapeHtml(reason || "No reason provided")}</i>\n\n` +
        `<b>Pending invitations by this user:</b> ${(canInviteResult.currentCount || 0) + 1}/${canInviteResult.maxAllowed}\n` +
        `<b>Invite strikes:</b> ${canInviteResult.strikeCount || 0}/${canInviteResult.strikeThreshold}\n\n` +
        `<b>Invitation ID:</b> <code>#${invitation.id}</code>`;

      const keyboard = new InlineKeyboard()
        .text("✅ Approve Invite", `invite_approve:${invitation.id}`)
        .text("❌ Reject Invite", `invite_reject:${invitation.id}`);

      const sentMessage = await ctx.api.sendMessage(
        config.adminGroupChatId,
        notificationText,
        {
          parse_mode: "HTML",
          reply_markup: keyboard,
        }
      );

      // Store notification message ID for later editing
      await updateInvitationNotificationMessageId(
        invitation.id,
        sentMessage.message_id
      );
    } catch (error) {
      logger.error("Failed to send invite notification to admin group", {
        error,
        invitationId: invitation.id,
      });
    }
  } else {
    logger.warn("Cannot send invite notification: adminGroupChatId is not configured", {
      invitationId: invitation.id,
    });
  }
```

Note: The only change is `config.modGroupChatId` → `config.adminGroupChatId` and the log message.

- [ ] **Step 3: Remove mod group from auth middleware callback check**

In `src/bot/middleware/auth.ts`, change lines 358-365 from:

```typescript
  if (ctx.callbackQuery) {
    if (
      (config.adminGroupChatId && chatId === config.adminGroupChatId) ||
      (config.modGroupChatId && chatId === config.modGroupChatId)
    ) {
      logger.debug(`Allowing callback query from admin/mod group: ${chatId}`);
      return next();
    }
  }
```

to:

```typescript
  if (ctx.callbackQuery) {
    if (config.adminGroupChatId && chatId === config.adminGroupChatId) {
      logger.debug(`Allowing callback query from admin group: ${chatId}`);
      return next();
    }
  }
```

- [ ] **Step 4: Remove mod group from auth middleware text message check**

In `src/bot/middleware/auth.ts`, change lines 380-386 from:

```typescript
  if (
    ctx.message &&
    "text" in ctx.message &&
    ((config.adminGroupChatId && chatId === config.adminGroupChatId) ||
     (config.modGroupChatId && chatId === config.modGroupChatId))
  ) {
```

to:

```typescript
  if (
    ctx.message &&
    "text" in ctx.message &&
    config.adminGroupChatId && chatId === config.adminGroupChatId
  ) {
```

- [ ] **Step 5: Verify no remaining bot references**

Run: `grep -r "modGroupChatId\|MOD_GROUP_CHAT_ID\|modGroup\|mod_group" src/ --include="*.ts" | grep -v node_modules`

Expected: No hits.

- [ ] **Step 6: Commit**

```bash
git add src/bot/index.ts src/bot/handlers/commands/socialCommands.ts src/bot/middleware/auth.ts
git commit -m "refactor: redirect invite notifications to admin group, remove mod group checks"
```

---

## Task 3: Remove MOD_GROUP from dashboard backend

**Files:**
- Modify: `dashboard/server/services/provisioningService.ts:32,745-746`
- Modify: `dashboard/server/services/envManagementService.ts:98-105`

- [ ] **Step 1: Remove modGroupChatId from provisioning interface**

In `dashboard/server/services/provisioningService.ts`, delete line 32:

```typescript
// DELETE this line:
modGroupChatId?: string;
```

- [ ] **Step 2: Remove modGroupChatId from env file generation**

In `dashboard/server/services/provisioningService.ts`, delete lines 745-747:

```typescript
// DELETE these lines:
if (cfg.modGroupChatId) {
  lines.push(`MOD_GROUP_CHAT_ID=${cfg.modGroupChatId}`);
}
```

- [ ] **Step 3: Remove MOD_GROUP_CHAT_ID from env schema**

In `dashboard/server/services/envManagementService.ts`, delete lines 98-105:

```typescript
// DELETE this object:
{
  key: 'MOD_GROUP_CHAT_ID',
  type: 'string',
  category: 'Chat IDs',
  required: false,
  description: 'Chat ID for moderator notifications (optional if topics mode enabled)',
  pattern: '^-?[0-9]+$',
},
```

- [ ] **Step 4: Commit**

```bash
git add dashboard/server/services/provisioningService.ts dashboard/server/services/envManagementService.ts
git commit -m "refactor: remove MOD_GROUP_CHAT_ID from dashboard provisioning and env schema"
```

---

## Task 4: Remove MOD_GROUP from dashboard frontend (provisioning wizard)

**Files:**
- Modify: `dashboard/src/components/createBot/Step2GroupsForm.tsx`
- Modify: `dashboard/src/components/createBot/Step5Review.tsx:61-62`
- Modify: `dashboard/src/components/createBot/CreateBotModal.tsx:56-58`
- Modify: `dashboard/src/api/botClient.ts:300`

- [ ] **Step 1: Remove modGroupChatId from botClient.ts ProvisioningConfig**

In `dashboard/src/api/botClient.ts`, remove the `modGroupChatId` field from the `ProvisioningConfig` interface (line 300):

```typescript
// DELETE this line:
modGroupChatId?: string;
```

- [ ] **Step 2: Remove mod group state from CreateBotModal.tsx**

In `dashboard/src/components/createBot/CreateBotModal.tsx`, change lines 56-58 from:

```typescript
modGroupChatId: state.notificationMode === 'topics' || state.notificationMode === 'dashboard'
? undefined
: (state.modSameAsAdmin ? state.adminGroupChatId : state.modGroupChatId) || undefined,
```

to simply removing these 3 lines entirely (no modGroupChatId in the config object).

Also remove `modSameAsAdmin` and `modGroupChatId` from the wizard state type and initial state if they exist.

- [ ] **Step 3: Remove mod group UI from Step2GroupsForm.tsx**

In `dashboard/src/components/createBot/Step2GroupsForm.tsx`:

- Remove the `modValidation` state (line 44)
- Remove the `validateModMutation` (line 85)
- Remove the entire mod group section (lines 249-299) — the checkbox "Use same group for moderators", the mod group chat ID input, and the mod group validation display
- Remove any `modSameAsAdmin`, `modGroupChatId` references from the form state

- [ ] **Step 4: Remove mod group from Step5Review.tsx**

In `dashboard/src/components/createBot/Step5Review.tsx`, delete lines 61-62:

```typescript
// DELETE these lines:
{state.notificationMode !== 'topics' && state.notificationMode !== 'dashboard' && (
  <Item label="Mod Group" value={state.modSameAsAdmin ? '(same as admin)' : state.modGroupChatId} />
)}
```

- [ ] **Step 5: Verify no remaining dashboard references**

Run: `grep -r "modGroupChatId\|MOD_GROUP_CHAT_ID\|modSameAsAdmin\|modGroup\|mod_group" dashboard/ --include="*.ts" --include="*.tsx" | grep -v node_modules`

Expected: No hits (or only in files we haven't touched yet that will be addressed).

- [ ] **Step 6: Commit**

```bash
git add dashboard/src/components/createBot/ dashboard/src/api/botClient.ts
git commit -m "refactor: remove mod group from provisioning wizard UI"
```

---

## Task 5: Fix topic detection in telegramValidationService

**Files:**
- Modify: `dashboard/server/services/telegramValidationService.ts:249-322`
- Modify: `dashboard/src/types/telegram.ts:42-56`

- [ ] **Step 1: Update AdminGroupValidationResult type to include detectedTopicIds**

In `dashboard/src/types/telegram.ts`, update the `AdminGroupValidationResult` interface (lines 42-56):

```typescript
export interface AdminGroupValidationResult {
  valid: boolean;
  chatTitle?: string;
  chatType?: string;
  isForum?: boolean;
  botPermissions?: BotPermissions;
  /** Raw list of topic IDs that were detected in the forum group */
  detectedTopicIds?: number[];
  existingTopics?: {
    approval?: TopicDetectionResult;
    auditLog?: TopicDetectionResult;
    botLog?: TopicDetectionResult;
    flag?: TopicDetectionResult;
    purchase?: TopicDetectionResult;
  };
  error?: string;
}
```

- [ ] **Step 2: Update the server-side AdminGroupValidationResult type**

In `dashboard/server/services/telegramValidationService.ts`, update the `AdminGroupValidationResult` interface (lines 42-56) to match — add `detectedTopicIds?: number[];`.

- [ ] **Step 3: Rewrite detectExistingTopics()**

In `dashboard/server/services/telegramValidationService.ts`, replace the entire `detectExistingTopics()` function (lines 249-322) with:

```typescript
/**
 * Detect existing forum topics by scanning topic IDs 1-50.
 * Telegram Bot API has no "list topics" endpoint, so we probe by
 * sending (and immediately deleting) a test message to each ID.
 *
 * Returns the raw list of detected topic IDs plus suggested mappings
 * based on any currently-configured topic env vars.
 */
export async function detectExistingTopics(
  token: string,
  chatId: string
): Promise<{
  detectedTopicIds: number[];
  topicMappings: Record<string, TopicDetectionResult>;
}> {
  const detectedTopicIds: number[] = [];

  // Probe topic IDs 1-50 by sending a test message
  for (let topicId = 1; topicId <= 50; topicId++) {
    try {
      const response = await fetch(
        `https://api.telegram.org/bot${token}/sendMessage`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: chatId,
            message_thread_id: topicId,
            text: '🔍 Topic detection',
            disable_notification: true,
          }),
          signal: AbortSignal.timeout(5000),
        }
      );

      const data = (await response.json()) as TelegramApiResponse;

      if (data.ok) {
        detectedTopicIds.push(topicId);

        // Immediately delete the test message
        const messageId = data.result?.message_id;
        if (messageId) {
          await fetch(
            `https://api.telegram.org/bot${token}/deleteMessage?chat_id=${encodeURIComponent(chatId)}&message_id=${messageId}`,
            { signal: AbortSignal.timeout(5000) }
          ).catch(() => { /* Ignore delete failures */ });
        }
      }

      // Delay to avoid rate limiting
      await new Promise((resolve) => setTimeout(resolve, 100));
    } catch (error) {
      // Topic doesn't exist or network error, continue
    }
  }

  // Build suggested mappings — all start as not found
  const topicKeys = ['approval', 'auditLog', 'botLog', 'flag', 'purchase'];
  const topicMappings: Record<string, TopicDetectionResult> = {};
  for (const key of topicKeys) {
    topicMappings[key] = { found: false };
  }

  return { detectedTopicIds, topicMappings };
}
```

- [ ] **Step 4: Update validateAdminGroupAccess() to pass through detectedTopicIds**

In `dashboard/server/services/telegramValidationService.ts`, update the section that calls `detectExistingTopics()` (around lines 226-238):

```typescript
    // If forum, detect existing topics
    let existingTopics = {};
    let detectedTopicIds: number[] = [];
    if (isForum) {
      const detection = await detectExistingTopics(token, chatId);
      existingTopics = detection.topicMappings;
      detectedTopicIds = detection.detectedTopicIds;
    }

    return {
      valid: true,
      chatTitle: chat.title,
      chatType: chat.type,
      isForum,
      botPermissions,
      detectedTopicIds,
      existingTopics,
    };
```

- [ ] **Step 5: Commit**

```bash
git add dashboard/server/services/telegramValidationService.ts dashboard/src/types/telegram.ts
git commit -m "fix: topic detection now actually records detected topic IDs"
```

---

## Task 6: Build the ChangeAdminGroupModal component

**Files:**
- Create: `dashboard/src/components/ChangeAdminGroupModal.tsx`

This is a 3-step wizard modal:
1. Enter & validate group ID
2. Topic mapping (forum groups only)
3. Confirm & save

- [ ] **Step 1: Create ChangeAdminGroupModal.tsx**

Create `dashboard/src/components/ChangeAdminGroupModal.tsx`:

```tsx
/**
 * Change Admin Group Modal
 * 3-step wizard: validate group → map topics (if forum) → confirm & save
 */

import { useState } from 'react';
import { validateAdminGroupAccess, createForumTopics } from '../api/telegramClient';
import { updateEnvValues } from '../api/envClient';
import { TOPIC_CONFIG } from '../config/forumTopics';
import type { AdminGroupValidationResult } from '../types/telegram';

interface ChangeAdminGroupModalProps {
  isOpen: boolean;
  botId: string;
  currentAdminGroupId: string;
  currentTopicIds: Record<string, string>; // e.g. { APPROVAL_TOPIC_ID: '5', ... }
  onClose: () => void;
  onSaved: () => void; // called after successful save to trigger refresh
}

type WizardStep = 'validate' | 'topics' | 'confirm';

export default function ChangeAdminGroupModal({
  isOpen,
  botId,
  currentAdminGroupId,
  currentTopicIds,
  onClose,
  onSaved,
}: ChangeAdminGroupModalProps) {
  const [step, setStep] = useState<WizardStep>('validate');
  const [chatId, setChatId] = useState('');
  const [validating, setValidating] = useState(false);
  const [validation, setValidation] = useState<AdminGroupValidationResult | null>(null);
  const [error, setError] = useState('');

  // Topic mapping state: topicKey -> topicId string
  const [topicMappings, setTopicMappings] = useState<Record<string, string>>({});
  const [creatingTopics, setCreatingTopics] = useState(false);
  const [saving, setSaving] = useState(false);

  if (!isOpen) return null;

  const handleValidate = async () => {
    if (!chatId.trim()) {
      setError('Please enter a group chat ID');
      return;
    }

    setValidating(true);
    setError('');
    setValidation(null);

    try {
      const result = await validateAdminGroupAccess(botId, chatId.trim());
      setValidation(result);

      if (!result.valid) {
        setError(result.error || 'Validation failed');
        return;
      }

      if (result.isForum && result.detectedTopicIds && result.detectedTopicIds.length > 0) {
        // Pre-fill mappings from current env if those topic IDs exist in the new group
        const prefilled: Record<string, string> = {};
        const envToKey: Record<string, string> = {};
        for (const [key, cfg] of Object.entries(TOPIC_CONFIG)) {
          envToKey[cfg.envVar] = key;
        }
        for (const [envVar, topicId] of Object.entries(currentTopicIds)) {
          const key = envToKey[envVar];
          if (key && topicId && result.detectedTopicIds.includes(Number(topicId))) {
            prefilled[key] = topicId;
          }
        }
        setTopicMappings(prefilled);
        setStep('topics');
      } else if (result.isForum) {
        // Forum but no existing topics — go to topic step to create them
        setTopicMappings({});
        setStep('topics');
      } else {
        // Not a forum — skip to confirm
        setTopicMappings({});
        setStep('confirm');
      }
    } catch (err: any) {
      setError(err.message || 'Failed to validate group');
    } finally {
      setValidating(false);
    }
  };

  const handleCreateTopics = async () => {
    // Find which topics are unmapped
    const topicKeys = Object.keys(TOPIC_CONFIG);
    const unmapped = topicKeys.filter(key => !topicMappings[key]);

    if (unmapped.length === 0) return;

    setCreatingTopics(true);
    try {
      const result = await createForumTopics(botId, chatId.trim(), unmapped);
      if (result.success && result.topicIds) {
        const newMappings = { ...topicMappings };
        for (const [key, id] of Object.entries(result.topicIds)) {
          newMappings[key] = String(id);
        }
        setTopicMappings(newMappings);
      }
    } catch (err: any) {
      setError(err.message || 'Failed to create topics');
    } finally {
      setCreatingTopics(false);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setError('');

    try {
      const updates: Record<string, string> = {
        ADMIN_GROUP_CHAT_ID: chatId.trim(),
      };

      // Add topic ID mappings if forum
      if (validation?.isForum) {
        for (const [key, cfg] of Object.entries(TOPIC_CONFIG)) {
          const topicId = topicMappings[key];
          if (topicId) {
            updates[cfg.envVar] = topicId;
          }
        }
      }

      await updateEnvValues(botId, updates, false); // false = don't restart
      onSaved();
      onClose();
    } catch (err: any) {
      setError(err.message || 'Failed to save changes');
    } finally {
      setSaving(false);
    }
  };

  const handleTopicMapping = (key: string, value: string) => {
    setTopicMappings(prev => ({ ...prev, [key]: value }));
  };

  const allTopicsMapped = Object.keys(TOPIC_CONFIG).every(key => !!topicMappings[key]);

  return (
    <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4">
      <div className="glass-panel rounded-2xl max-w-2xl w-full max-h-[90vh] overflow-hidden flex flex-col shadow-[var(--shadow-xl)]">
        {/* Header */}
        <div className="p-6 border-b border-[var(--color-border-default)]">
          <h2 className="text-xl font-bold text-[var(--color-text-primary)]">Change Admin Group</h2>
          <p className="text-sm text-[var(--color-text-secondary)] mt-1">
            {step === 'validate' && 'Step 1: Enter and validate the new admin group'}
            {step === 'topics' && 'Step 2: Map forum topics'}
            {step === 'confirm' && 'Step 3: Review and save'}
          </p>
          {/* Step indicator */}
          <div className="flex gap-2 mt-4">
            {(['validate', 'topics', 'confirm'] as WizardStep[]).map((s, i) => (
              <div
                key={s}
                className={`h-1.5 flex-1 rounded-full transition-colors ${
                  s === step ? 'bg-blue-500' :
                  (['validate', 'topics', 'confirm'].indexOf(step) > i) ? 'bg-blue-500/40' :
                  'bg-white/10'
                }`}
              />
            ))}
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6">
          {/* Error display */}
          {error && (
            <div className="mb-4 p-3 bg-red-500/10 border border-red-500/30 rounded-xl">
              <p className="text-sm text-red-400">{error}</p>
            </div>
          )}

          {/* Step 1: Validate */}
          {step === 'validate' && (
            <div className="space-y-4">
              {currentAdminGroupId && (
                <div className="p-3 bg-white/[0.04] border border-[var(--color-border-default)] rounded-xl">
                  <p className="text-sm text-[var(--color-text-secondary)]">
                    Current admin group: <code className="text-blue-400">{currentAdminGroupId}</code>
                  </p>
                </div>
              )}

              <div>
                <label className="block text-sm font-medium text-[var(--color-text-primary)] mb-2">
                  New Admin Group Chat ID
                </label>
                <input
                  type="text"
                  value={chatId}
                  onChange={(e) => { setChatId(e.target.value); setError(''); setValidation(null); }}
                  placeholder="e.g. -1001234567890"
                  className="w-full px-3 py-2 rounded-lg border border-white/[0.08] bg-white/[0.04] text-[var(--color-text-primary)] placeholder:text-[var(--color-text-tertiary)] focus:ring-2 focus:ring-indigo-500 focus:border-transparent transition-colors"
                />
                <p className="text-xs text-[var(--color-text-tertiary)] mt-1">
                  Add the bot to the group first, then enter the group's chat ID
                </p>
              </div>

              {/* Validation results */}
              {validation && validation.valid && (
                <div className="p-4 bg-green-500/10 border border-green-500/30 rounded-xl space-y-2">
                  <div className="flex items-center gap-2">
                    <span className="text-green-400 text-lg">✓</span>
                    <span className="text-sm font-medium text-green-400">Group validated</span>
                  </div>
                  <div className="text-sm text-[var(--color-text-primary)] space-y-1">
                    <p>Name: <strong>{validation.chatTitle}</strong></p>
                    <p>Type: {validation.chatType}{validation.isForum ? ' (Forum)' : ''}</p>
                    <p>Bot status: {validation.botPermissions?.status}</p>
                    {validation.isForum && validation.detectedTopicIds && (
                      <p>Detected topics: {validation.detectedTopicIds.length} found</p>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Step 2: Topic Mapping */}
          {step === 'topics' && validation && (
            <div className="space-y-4">
              <p className="text-sm text-[var(--color-text-secondary)]">
                This group has forum topics enabled.
                {validation.detectedTopicIds && validation.detectedTopicIds.length > 0
                  ? ` ${validation.detectedTopicIds.length} existing topic(s) detected. Map them to roles below, or create new ones.`
                  : ' No existing topics detected. You can create them below.'}
              </p>

              {/* Topic mapping rows */}
              {Object.entries(TOPIC_CONFIG).map(([key, cfg]) => (
                <div key={key} className="p-4 bg-white/[0.04] border border-[var(--color-border-default)] rounded-xl">
                  <div className="flex items-center justify-between mb-2">
                    <div>
                      <span className="text-lg mr-2">{cfg.icon}</span>
                      <span className="text-sm font-medium text-[var(--color-text-primary)]">{cfg.name}</span>
                    </div>
                    {topicMappings[key] && (
                      <span className="text-xs px-2 py-0.5 rounded-full bg-green-500/15 text-green-400 border border-green-500/20">
                        Mapped
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-[var(--color-text-tertiary)] mb-2">{cfg.description}</p>
                  <div className="flex gap-2">
                    <select
                      value={topicMappings[key] || ''}
                      onChange={(e) => handleTopicMapping(key, e.target.value)}
                      className="flex-1 px-3 py-2 rounded-lg border border-white/[0.08] bg-white/[0.04] text-[var(--color-text-primary)] text-sm focus:ring-2 focus:ring-indigo-500 focus:border-transparent transition-colors"
                    >
                      <option value="">— Select topic —</option>
                      {validation.detectedTopicIds?.map(id => (
                        <option key={id} value={String(id)}>Topic ID: {id}</option>
                      ))}
                    </select>
                    <input
                      type="number"
                      value={topicMappings[key] || ''}
                      onChange={(e) => handleTopicMapping(key, e.target.value)}
                      placeholder="Manual ID"
                      className="w-28 px-3 py-2 rounded-lg border border-white/[0.08] bg-white/[0.04] text-[var(--color-text-primary)] text-sm placeholder:text-[var(--color-text-tertiary)] focus:ring-2 focus:ring-indigo-500 focus:border-transparent transition-colors"
                    />
                  </div>
                </div>
              ))}

              {/* Create missing topics button */}
              {!allTopicsMapped && (
                <button
                  onClick={handleCreateTopics}
                  disabled={creatingTopics}
                  className="w-full px-4 py-3 bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white rounded-xl text-sm font-medium transition-colors"
                >
                  {creatingTopics ? 'Creating topics...' : `Create ${Object.keys(TOPIC_CONFIG).filter(k => !topicMappings[k]).length} Missing Topic(s)`}
                </button>
              )}
            </div>
          )}

          {/* Step 3: Confirm */}
          {step === 'confirm' && validation && (
            <div className="space-y-4">
              <div className="p-4 bg-white/[0.04] border border-[var(--color-border-default)] rounded-xl space-y-3">
                <h3 className="text-sm font-semibold text-[var(--color-text-primary)]">Summary of Changes</h3>

                <div className="text-sm space-y-2">
                  <div className="flex justify-between">
                    <span className="text-[var(--color-text-secondary)]">Admin Group</span>
                    <span className="text-[var(--color-text-primary)]">
                      {currentAdminGroupId ? (
                        <><code className="text-[var(--color-text-tertiary)]">{currentAdminGroupId}</code> → </>
                      ) : null}
                      <code className="text-blue-400">{chatId}</code>
                      {validation.chatTitle && <span className="text-[var(--color-text-tertiary)] ml-1">({validation.chatTitle})</span>}
                    </span>
                  </div>

                  {validation.isForum && Object.entries(TOPIC_CONFIG).map(([key, cfg]) => (
                    <div key={key} className="flex justify-between">
                      <span className="text-[var(--color-text-secondary)]">{cfg.icon} {cfg.name}</span>
                      <code className="text-[var(--color-text-primary)]">
                        {topicMappings[key] || <span className="text-yellow-400">Not mapped</span>}
                      </code>
                    </div>
                  ))}
                </div>
              </div>

              <div className="p-3 bg-yellow-500/10 border border-yellow-500/30 rounded-xl">
                <p className="text-sm text-yellow-400">
                  A bot restart is required for these changes to take effect.
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="p-6 border-t border-[var(--color-border-default)] bg-[var(--color-surface-secondary)]">
          <div className="flex gap-3">
            {step !== 'validate' && (
              <button
                onClick={() => {
                  if (step === 'confirm' && validation?.isForum) setStep('topics');
                  else setStep('validate');
                }}
                className="px-4 py-2 border border-[var(--color-border-strong)] text-[var(--color-text-primary)] hover:bg-white/[0.02] rounded-xl font-medium transition-colors"
              >
                ← Back
              </button>
            )}
            <button
              onClick={onClose}
              className="px-4 py-2 border border-[var(--color-border-strong)] text-[var(--color-text-primary)] hover:bg-white/[0.02] rounded-xl font-medium transition-colors"
            >
              Cancel
            </button>
            <div className="flex-1" />

            {step === 'validate' && (
              <button
                onClick={handleValidate}
                disabled={validating || !chatId.trim()}
                className="px-6 py-2 bg-blue-500 hover:bg-blue-600 disabled:opacity-50 text-white rounded-xl font-medium transition-colors shadow-[var(--shadow-sm)]"
              >
                {validating ? 'Validating...' : 'Validate →'}
              </button>
            )}

            {step === 'topics' && (
              <button
                onClick={() => setStep('confirm')}
                className="px-6 py-2 bg-blue-500 hover:bg-blue-600 text-white rounded-xl font-medium transition-colors shadow-[var(--shadow-sm)]"
              >
                Continue →
              </button>
            )}

            {step === 'confirm' && (
              <button
                onClick={handleSave}
                disabled={saving}
                className="px-6 py-2 bg-green-600 hover:bg-green-700 disabled:opacity-50 text-white rounded-xl font-medium transition-colors shadow-[var(--shadow-sm)]"
              >
                {saving ? 'Saving...' : 'Save Changes'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Commit**

```bash
git add dashboard/src/components/ChangeAdminGroupModal.tsx
git commit -m "feat: add ChangeAdminGroupModal wizard component"
```

---

## Task 7: Wire the modal into BotEnvironmentPage

**Files:**
- Modify: `dashboard/src/pages/BotEnvironmentPage.tsx`

- [ ] **Step 1: Add import and state**

At the top of `dashboard/src/pages/BotEnvironmentPage.tsx`, add the import (after line 20):

```typescript
import ChangeAdminGroupModal from '../components/ChangeAdminGroupModal';
```

Add state inside the component (after the existing `showMappingReviewModal` state, around line 48):

```typescript
const [showChangeAdminGroupModal, setShowChangeAdminGroupModal] = useState(false);
```

- [ ] **Step 2: Add "Change Admin Group" button in the Group Chat IDs category**

In the variables card section, find the `isAdminGroupField` check (around line 377). After the existing "Validate & Check Topics" button block (lines 390-408), add a "Change Admin Group" button. Replace the block at lines 390-408:

```tsx
{isAdminGroupField && displayValue && (
  <div className="mt-3 space-y-3">
    <div className="flex gap-2">
      <button
        onClick={handleValidateAdminGroup}
        className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-[14px] font-medium rounded-xl transition-colors"
      >
        Validate & Check Topics
      </button>
      <button
        onClick={() => setShowChangeAdminGroupModal(true)}
        className="px-4 py-2 border border-blue-500/30 text-blue-400 hover:bg-blue-500/10 text-[14px] font-medium rounded-xl transition-colors"
      >
        Change Admin Group
      </button>
    </div>

    {/* Validation Result Card */}
    {adminGroupValidation && (
      <AdminGroupValidationCard
        validation={adminGroupValidation}
        onCreateTopics={() => setShowTopicModal(true)}
      />
    )}
  </div>
)}
```

- [ ] **Step 3: Add the modal to the JSX**

Before the closing `</div>` of the return statement (just after the TopicMappingReviewModal, around line 459), add:

```tsx
{/* Change Admin Group Wizard */}
<ChangeAdminGroupModal
  isOpen={showChangeAdminGroupModal}
  botId={currentBot.id}
  currentAdminGroupId={values['ADMIN_GROUP_CHAT_ID'] || ''}
  currentTopicIds={{
    APPROVAL_TOPIC_ID: values['APPROVAL_TOPIC_ID'] || '',
    AUDIT_LOG_TOPIC_ID: values['AUDIT_LOG_TOPIC_ID'] || '',
    BOT_LOG_TOPIC_ID: values['BOT_LOG_TOPIC_ID'] || '',
    FLAG_TOPIC_ID: values['FLAG_TOPIC_ID'] || '',
    PURCHASE_TOPIC_ID: values['PURCHASE_TOPIC_ID'] || '',
  }}
  onClose={() => setShowChangeAdminGroupModal(false)}
  onSaved={() => {
    queryClient.invalidateQueries({ queryKey: ['env-values'] });
    alert('Admin group updated! A bot restart is required for changes to take effect.');
  }}
/>
```

- [ ] **Step 4: Commit**

```bash
git add dashboard/src/pages/BotEnvironmentPage.tsx
git commit -m "feat: wire ChangeAdminGroupModal into env settings page"
```

---

## Task 8: Build verification and version bump

**Files:**
- Modify: `package.json` (version bump)

- [ ] **Step 1: Verify TypeScript compilation**

Run: `cd dashboard && npx tsc --noEmit 2>&1 | head -30`

Expected: No errors.

- [ ] **Step 2: Verify bot TypeScript compilation**

Run: `npx tsc --noEmit 2>&1 | head -30`

Expected: No errors.

- [ ] **Step 3: Verify no remaining MOD_GROUP references**

Run: `grep -r "modGroupChatId\|MOD_GROUP_CHAT_ID\|modSameAsAdmin" --include="*.ts" --include="*.tsx" . | grep -v node_modules | grep -v ".md"`

Expected: No hits.

- [ ] **Step 4: Bump version**

In `package.json`, bump the minor version (this adds a new feature and removes a deprecated one).

- [ ] **Step 5: Final commit**

```bash
git add package.json
git commit -m "chore: bump version for admin group wizard feature"
```
