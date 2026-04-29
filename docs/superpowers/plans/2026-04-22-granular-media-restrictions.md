# Granular Media Restrictions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Split the single "Media Restricted" toggle into per-type restriction toggles with a master override, configurable via both Telegram bot and dashboard.

**Architecture:** 6 new boolean `bot_settings` rows (one per media type not already covered). `settingsManager` gets getters + a convenience `isMediaTypeRestricted()` method. The relay middleware's restriction block collapses into one call. The bot's restriction panel expands with individual toggle buttons. Dashboard picks them up automatically via settingsMeta.

**Tech Stack:** PostgreSQL migrations, TypeScript, grammY (Telegram bot framework), React dashboard

**Spec:** `docs/superpowers/specs/2026-04-22-granular-media-restrictions-design.md`

---

## File Structure

| Action | File | Responsibility |
|--------|------|----------------|
| Create | `db/migrations/123_add_granular_media_restrictions.sql` | Insert 6 new bot_settings rows |
| Modify | `src/utils/settingsManager.ts:501-511` | Add 6 getters + `isMediaTypeRestricted()` |
| Modify | `src/bot/middleware/relay/index.ts:285-341` | Replace restriction checks with single call |
| Modify | `src/bot/handlers/callbacks/admin/systemControl/restrictionControl.ts` | Expand panel with per-type toggles |
| Modify | `src/utils/settingsMeta.ts:168-171` | Add new keys to bot "Content Restrictions" subgroup |
| Modify | `dashboard/src/utils/settingsMeta.ts:305-316` | Add new entries + rename master label |
| Modify | `package.json` | Bump version 3.12.1 → 3.13.0 |

---

### Task 1: Database Migration

**Files:**
- Create: `db/migrations/123_add_granular_media_restrictions.sql`

- [ ] **Step 1: Create migration file**

```sql
-- Migration: Add granular media restriction settings
-- Description: Adds per-type toggles for photos, videos, audio, voice, video notes, and documents
-- Date: 2026-04-22

INSERT INTO bot_settings (key, value, category, type, description, min_value, max_value) VALUES
  ('photos_restricted', 'false', 'system', 'boolean', 'Block photos except from privileged users', null, null),
  ('videos_restricted', 'false', 'system', 'boolean', 'Block videos except from privileged users', null, null),
  ('audio_restricted', 'false', 'system', 'boolean', 'Block audio/music except from privileged users', null, null),
  ('voice_restricted', 'false', 'system', 'boolean', 'Block voice messages except from privileged users', null, null),
  ('video_notes_restricted', 'false', 'system', 'boolean', 'Block video notes except from privileged users', null, null),
  ('documents_restricted', 'false', 'system', 'boolean', 'Block documents/files except from privileged users', null, null)
ON CONFLICT (key) DO NOTHING;
```

- [ ] **Step 2: Run migration**

Run: `npm run migrate`
Expected: Migration 123 applies successfully, no errors.

- [ ] **Step 3: Commit**

```bash
git add db/migrations/123_add_granular_media_restrictions.sql
git commit -m "feat: add migration for granular media restriction settings"
```

---

### Task 2: Settings Manager — Getters and Convenience Method

**Files:**
- Modify: `src/utils/settingsManager.ts:501-511`

- [ ] **Step 1: Add individual getter methods**

After the existing `getGifsRestricted()` method (line 511), add 6 new getters:

```typescript
  getPhotosRestricted(): boolean {
    return this.getOrDefault("photos_restricted", false);
  }

  getVideosRestricted(): boolean {
    return this.getOrDefault("videos_restricted", false);
  }

  getAudioRestricted(): boolean {
    return this.getOrDefault("audio_restricted", false);
  }

  getVoiceRestricted(): boolean {
    return this.getOrDefault("voice_restricted", false);
  }

  getVideoNotesRestricted(): boolean {
    return this.getOrDefault("video_notes_restricted", false);
  }

  getDocumentsRestricted(): boolean {
    return this.getOrDefault("documents_restricted", false);
  }
```

- [ ] **Step 2: Add convenience method**

After the new getters, add the `isMediaTypeRestricted()` method. This needs to import `MessageType` from `../types/database` at the top of the file.

Add to imports at top of file:

```typescript
import { MessageType } from "../types/database";
```

Add method to the class:

```typescript
  /**
   * Check if a specific media type is restricted.
   * Master switch (media_restricted) overrides all individual toggles.
   * Text messages are handled separately (messages_restricted) and not covered here.
   */
  isMediaTypeRestricted(messageType: MessageType): boolean {
    // Text is handled by messages_restricted, not here
    if (messageType === "text") return false;

    // Master switch overrides everything
    if (this.getMediaRestricted()) return true;

    // Check individual type toggles
    switch (messageType) {
      case "photo": return this.getPhotosRestricted();
      case "video": return this.getVideosRestricted();
      case "audio": return this.getAudioRestricted();
      case "voice": return this.getVoiceRestricted();
      case "video_note": return this.getVideoNotesRestricted();
      case "document": return this.getDocumentsRestricted();
      case "sticker": return this.getStickersRestricted();
      case "animation": return this.getGifsRestricted();
      default: return false;
    }
  }
```

- [ ] **Step 3: Verify build**

Run: `npx tsc --noEmit`
Expected: No type errors.

- [ ] **Step 4: Commit**

```bash
git add src/utils/settingsManager.ts
git commit -m "feat: add granular media restriction getters and isMediaTypeRestricted()"
```

---

### Task 3: Relay Middleware — Simplify Restriction Checks

**Files:**
- Modify: `src/bot/middleware/relay/index.ts:285-341`

- [ ] **Step 1: Add human-readable type labels map**

At the top of the file (after imports, before the middleware export), add a constant mapping message types to user-facing labels:

```typescript
/** Human-readable labels for restriction error messages */
const MEDIA_TYPE_LABELS: Record<string, string> = {
  photo: "Photos",
  video: "Videos",
  audio: "Audio/Music",
  voice: "Voice messages",
  video_note: "Video notes",
  document: "Documents/Files",
  sticker: "Stickers",
  animation: "GIFs",
};
```

- [ ] **Step 2: Replace the restriction check block**

Replace the entire block from line 290 (`if (!canBypass) {`) through line 341 (the closing `}`) with:

```typescript
  if (!canBypass) {
    if (settingsManager.getMessagesRestricted() && messageType === "text") {
      await sendMessageRateLimited(
        ctx.api,
        chatId,
        "🔒 <b>Messages Restricted</b>\n\n" +
          "Text messages are currently restricted by administrators. " +
          "Only whitelisted users can send messages at this time.",
        { parse_mode: "HTML" }
      );
      return;
    }

    if (messageType !== "text" && settingsManager.isMediaTypeRestricted(messageType)) {
      const label = MEDIA_TYPE_LABELS[messageType] || "This media type";
      await sendMessageRateLimited(
        ctx.api,
        chatId,
        `🔒 <b>${label} Restricted</b>\n\n` +
          `${label} ${label === "This media type" ? "is" : "are"} currently restricted by administrators. ` +
          "Only whitelisted users can send this type of content at this time.",
        { parse_mode: "HTML" }
      );
      return;
    }
  }
```

This replaces 4 separate if-blocks (media_restricted, stickers_restricted, gifs_restricted, and the new types) with 2 clean checks: one for text, one for everything else.

- [ ] **Step 3: Verify build**

Run: `npx tsc --noEmit`
Expected: No type errors.

- [ ] **Step 4: Commit**

```bash
git add src/bot/middleware/relay/index.ts
git commit -m "feat: simplify relay restriction checks using isMediaTypeRestricted()"
```

---

### Task 4: Bot UI — Expand Restriction Control Panel

**Files:**
- Modify: `src/bot/handlers/callbacks/admin/systemControl/restrictionControl.ts`

This is the largest task. The file currently has 3 callback handlers: the panel display, toggle_messages, and toggle_media. We need to:
1. Refactor the panel display to show all types
2. Add 6 new toggle callbacks
3. Extract a shared helper to avoid repeating the panel refresh logic

- [ ] **Step 1: Rewrite the file**

Replace the entire contents of `restrictionControl.ts` with:

```typescript
/**
 * Restriction Control Callbacks
 * Handles: Content restriction toggles (messages, media master, and per-type)
 * Callback prefixes: control:restrictions*, control:toggle_*
 */

import { Composer, InlineKeyboard } from "grammy";
import { BotContext } from "../../../../middleware/auth";
import { logger } from "../../../../../utils/logger";
import { settingsManager } from "../../../../../utils/settingsManager";
import { updateSetting, getSetting } from "../../../../services/settingsService";
import { auditAdminAction } from "../../../../../utils/auditLog";
import { safeAnswerCallback, safeEditMessageText, hasAdminPermission } from "../../shared/helpers";

export const restrictionControlCallbacks = new Composer<BotContext>();

/** Individual media type toggle definitions */
const MEDIA_TYPE_TOGGLES = [
  { key: "photos_restricted", label: "Photos", emoji: "📷", callback: "control:toggle_photos" },
  { key: "videos_restricted", label: "Videos", emoji: "🎬", callback: "control:toggle_videos" },
  { key: "audio_restricted", label: "Audio", emoji: "🎵", callback: "control:toggle_audio" },
  { key: "voice_restricted", label: "Voice", emoji: "🎤", callback: "control:toggle_voice" },
  { key: "video_notes_restricted", label: "V.Notes", emoji: "📹", callback: "control:toggle_vnotes" },
  { key: "documents_restricted", label: "Docs", emoji: "📎", callback: "control:toggle_docs" },
  { key: "stickers_restricted", label: "Stickers", emoji: "🎭", callback: "control:toggle_stickers" },
  { key: "gifs_restricted", label: "GIFs", emoji: "🎞️", callback: "control:toggle_gifs" },
] as const;

/**
 * Build the restrictions panel message and keyboard
 */
async function buildRestrictionsPanel(): Promise<{ message: string; keyboard: InlineKeyboard }> {
  const messagesRestricted = (await getSetting("messages_restricted"))?.value === true;
  const mediaRestricted = (await getSetting("media_restricted"))?.value === true;

  // Load all individual toggle states
  const toggleStates: Record<string, boolean> = {};
  for (const toggle of MEDIA_TYPE_TOGGLES) {
    toggleStates[toggle.key] = (await getSetting(toggle.key))?.value === true;
  }

  // Build status text
  let statusLines = "";
  for (const toggle of MEDIA_TYPE_TOGGLES) {
    const isRestricted = toggleStates[toggle.key];
    let status: string;
    if (mediaRestricted) {
      status = "🔒 (master)";
    } else {
      status = isRestricted ? "🔒" : "✅";
    }
    statusLines += `${toggle.emoji} ${toggle.label}: ${status}  `;
    // Line break every 2 items
    const idx = MEDIA_TYPE_TOGGLES.indexOf(toggle);
    if (idx % 2 === 1) statusLines += "\n";
  }

  const message =
    `🚫 <b>Content Restrictions</b>\n\n` +
    `<b>💬 Messages:</b> ${messagesRestricted ? "🔒 Restricted" : "✅ Open"}\n` +
    `<b>📦 Media (Master):</b> ${mediaRestricted ? "🔒 Restricted — overrides all below" : "✅ Off — individual toggles active"}\n\n` +
    `<b>── Individual Media Types ──</b>\n` +
    `${statusLines}\n` +
    `<i>Mods, admins, and whitelisted users are always exempt.\n` +
    `Use for temporary lockdowns or special events.</i>`;

  // Build keyboard
  const keyboard = new InlineKeyboard();

  // Row 1: Messages + Media master
  keyboard
    .text(`${messagesRestricted ? "✅ Enable" : "🔒 Disable"} Messages`, "control:toggle_messages")
    .row()
    .text(`${mediaRestricted ? "✅ Enable" : "🔒 Disable"} Media (Master)`, "control:toggle_media")
    .row();

  // Individual toggles in pairs
  for (let i = 0; i < MEDIA_TYPE_TOGGLES.length; i += 2) {
    const left = MEDIA_TYPE_TOGGLES[i];
    const right = MEDIA_TYPE_TOGGLES[i + 1];
    const leftRestricted = toggleStates[left.key];
    const rightRestricted = right ? toggleStates[right.key] : false;

    keyboard.text(
      `${leftRestricted ? "✅" : "🔒"} ${left.emoji} ${left.label}`,
      left.callback
    );
    if (right) {
      keyboard.text(
        `${rightRestricted ? "✅" : "🔒"} ${right.emoji} ${right.label}`,
        right.callback
      );
    }
    keyboard.row();
  }

  keyboard.text("⬅️ Back", "settings_menu:control").text("❌ Close", "settings_menu:close");

  return { message, keyboard };
}

/**
 * Generic toggle handler for any restriction setting
 */
async function handleToggle(
  ctx: BotContext,
  settingKey: string,
  displayName: string
): Promise<void> {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  try {
    const setting = await getSetting(settingKey);

    if (!setting) {
      await safeAnswerCallback(ctx, "❌ Setting not found", true);
      return;
    }

    const currentValue = setting.value === true;
    const newValue = !currentValue;

    await updateSetting(settingKey, newValue, user.telegram_id);
    await settingsManager.refresh();

    await auditAdminAction(
      user.alias!,
      `${displayName} Restriction: ${newValue ? "Enabled" : "Disabled"}`,
      newValue
        ? `Only privileged users can send ${displayName.toLowerCase()}`
        : `All users can send ${displayName.toLowerCase()}`
    );

    await safeAnswerCallback(
      ctx,
      `${newValue ? "🔒" : "✅"} ${displayName} ${newValue ? "restricted" : "unrestricted"}`,
      false
    );

    // Refresh the panel
    const { message, keyboard } = await buildRestrictionsPanel();
    await safeEditMessageText(ctx, message, {
      parse_mode: "HTML",
      reply_markup: keyboard,
    });
  } catch (error) {
    logger.error(`Failed to toggle ${settingKey}`, { error });
    await safeAnswerCallback(
      ctx,
      `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`,
      true
    );
  }
}

/**
 * Content Restrictions Panel
 */
restrictionControlCallbacks.callbackQuery("control:restrictions", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  try {
    const { message, keyboard } = await buildRestrictionsPanel();
    await safeEditMessageText(ctx, message, {
      parse_mode: "HTML",
      reply_markup: keyboard,
    });
    await safeAnswerCallback(ctx);
  } catch (error) {
    logger.error("Failed to load content restrictions", { error });
    await safeAnswerCallback(
      ctx,
      `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`,
      true
    );
  }
});

// Register toggle handlers
restrictionControlCallbacks.callbackQuery("control:toggle_messages", async (ctx) => {
  await handleToggle(ctx, "messages_restricted", "Messages");
});

restrictionControlCallbacks.callbackQuery("control:toggle_media", async (ctx) => {
  await handleToggle(ctx, "media_restricted", "Media (Master)");
});

restrictionControlCallbacks.callbackQuery("control:toggle_photos", async (ctx) => {
  await handleToggle(ctx, "photos_restricted", "Photos");
});

restrictionControlCallbacks.callbackQuery("control:toggle_videos", async (ctx) => {
  await handleToggle(ctx, "videos_restricted", "Videos");
});

restrictionControlCallbacks.callbackQuery("control:toggle_audio", async (ctx) => {
  await handleToggle(ctx, "audio_restricted", "Audio/Music");
});

restrictionControlCallbacks.callbackQuery("control:toggle_voice", async (ctx) => {
  await handleToggle(ctx, "voice_restricted", "Voice Messages");
});

restrictionControlCallbacks.callbackQuery("control:toggle_vnotes", async (ctx) => {
  await handleToggle(ctx, "video_notes_restricted", "Video Notes");
});

restrictionControlCallbacks.callbackQuery("control:toggle_docs", async (ctx) => {
  await handleToggle(ctx, "documents_restricted", "Documents");
});

restrictionControlCallbacks.callbackQuery("control:toggle_stickers", async (ctx) => {
  await handleToggle(ctx, "stickers_restricted", "Stickers");
});

restrictionControlCallbacks.callbackQuery("control:toggle_gifs", async (ctx) => {
  await handleToggle(ctx, "gifs_restricted", "GIFs");
});
```

Key changes from the original:
- Extracted `buildRestrictionsPanel()` to avoid duplicating the panel rendering in every toggle handler
- Extracted `handleToggle()` as a generic toggle handler — all 10 toggles use it
- `getSetting` is now imported directly at the top instead of lazy-imported inside each handler
- Sticker and GIF toggles are now part of the unified panel instead of being handled elsewhere

- [ ] **Step 2: Verify build**

Run: `npx tsc --noEmit`
Expected: No type errors.

- [ ] **Step 3: Commit**

```bash
git add src/bot/handlers/callbacks/admin/systemControl/restrictionControl.ts
git commit -m "feat: expand bot restriction panel with per-type media toggles"
```

---

### Task 5: Bot-side Settings Meta

**Files:**
- Modify: `src/utils/settingsMeta.ts:168-171`

- [ ] **Step 1: Add new setting keys to the restrictions subgroup**

In the `system` category's `restrictions` subgroup, replace the current `keys` array:

```typescript
// Old:
keys: ["messages_restricted", "media_restricted", "deleted_message_image_file_id"],

// New:
keys: [
  "messages_restricted",
  "media_restricted",
  "photos_restricted",
  "videos_restricted",
  "audio_restricted",
  "voice_restricted",
  "video_notes_restricted",
  "documents_restricted",
  "stickers_restricted",
  "gifs_restricted",
  "deleted_message_image_file_id",
],
```

This ensures all restriction settings appear together in the bot's `/settings` menu under System → Content Restrictions.

- [ ] **Step 2: Verify build**

Run: `npx tsc --noEmit`
Expected: No type errors.

- [ ] **Step 3: Commit**

```bash
git add src/utils/settingsMeta.ts
git commit -m "feat: add granular restriction keys to bot settings meta"
```

---

### Task 6: Dashboard Settings Meta

**Files:**
- Modify: `dashboard/src/utils/settingsMeta.ts:305-316`

- [ ] **Step 1: Update media_restricted label and add new entries**

Change the `media_restricted` label and add the 6 new entries after `gifs_restricted`:

```typescript
  media_restricted: {
    label: 'Media Restricted (Master)',
    subGroup: 'Content Restrictions',
  },
  stickers_restricted: {
    label: 'Stickers Restricted',
    subGroup: 'Content Restrictions',
  },
  gifs_restricted: {
    label: 'GIFs Restricted',
    subGroup: 'Content Restrictions',
  },
  photos_restricted: {
    label: 'Photos Restricted',
    subGroup: 'Content Restrictions',
  },
  videos_restricted: {
    label: 'Videos Restricted',
    subGroup: 'Content Restrictions',
  },
  audio_restricted: {
    label: 'Audio/Music Restricted',
    subGroup: 'Content Restrictions',
  },
  voice_restricted: {
    label: 'Voice Messages Restricted',
    subGroup: 'Content Restrictions',
  },
  video_notes_restricted: {
    label: 'Video Notes Restricted',
    subGroup: 'Content Restrictions',
  },
  documents_restricted: {
    label: 'Documents Restricted',
    subGroup: 'Content Restrictions',
  },
```

- [ ] **Step 2: Verify dashboard build**

Run: `cd dashboard && npx tsc --noEmit`
Expected: No type errors.

- [ ] **Step 3: Commit**

```bash
git add dashboard/src/utils/settingsMeta.ts
git commit -m "feat: add granular restriction entries to dashboard settings meta"
```

---

### Task 7: Version Bump

**Files:**
- Modify: `package.json`

- [ ] **Step 1: Bump version**

Change version from `"3.12.1"` to `"3.13.0"` (minor bump — new feature, backward compatible).

- [ ] **Step 2: Commit**

```bash
git add package.json
git commit -m "chore: bump version to 3.13.0 for granular media restrictions"
```

---

### Task 8: Full Build Verification

- [ ] **Step 1: Run full TypeScript check**

Run: `npx tsc --noEmit`
Expected: No errors.

- [ ] **Step 2: Run dashboard build**

Run: `cd dashboard && npm run build`
Expected: Build succeeds.

- [ ] **Step 3: Run bot build**

Run: `npm run build`
Expected: Build succeeds, `dist/` populated.

- [ ] **Step 4: Run lint**

Run: `npm run lint`
Expected: No new lint errors.
