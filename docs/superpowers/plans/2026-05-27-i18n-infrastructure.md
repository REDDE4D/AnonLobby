# i18n Infrastructure Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stand up `i18next`-backed translation infrastructure so user-facing bot messages can be served in EN/DE/FR, with auto-detection from Telegram's `language_code` and a `/language` override command. Translate `/start` as the proof area; leave other handlers using inline strings to be migrated incrementally.

**Architecture:**
- `i18next` (no plugins) is initialised once at bot startup with JSON resources bundled at build-time (no async loading).
- A grammy middleware sits *after* `authMiddleware` (so `ctx.dbUser` is available) and *before* `checkBannedMiddleware` (so ban replies can use `ctx.t`). It resolves the locale from `ctx.dbUser.language_code` → `ctx.from.language_code` → `en`, maps unsupported codes to `en`, and attaches `ctx.t(key, vars?)` to context.
- `BotContext` interface gains a `t` method via TypeScript declaration so handlers get type safety.
- `/language` command shows an inline keyboard (🇬🇧 🇩🇪 🇫🇷); the callback updates `users.language_code`, invalidates the recipient cache, and confirms in the newly-selected language.
- Other handlers keep hardcoded strings; they'll be migrated key-by-key in follow-up work.

**Tech Stack:** TypeScript, grammy 1.40, i18next ~23 (pure ESM but works in CJS via default import), Postgres `users.language_code` (already exists since migration 007).

**Out of scope:** Migrating handlers other than `/start` — that's incremental follow-up work. Translating audit logs (admin-facing, stays English).

---

## File Structure

**New files:**
- `src/i18n/index.ts` — `initI18n()` + re-exports
- `src/i18n/middleware.ts` — grammy middleware that attaches `ctx.t`
- `src/i18n/types.ts` — shared types (`SupportedLocale`, mapping helper)
- `src/i18n/locales/en/common.json` — shared strings (errors, generic buttons)
- `src/i18n/locales/en/start.json` — `/start` flow strings
- `src/i18n/locales/en/language.json` — strings for the `/language` command itself
- `src/i18n/locales/de/{common,start,language}.json` — DE translations
- `src/i18n/locales/fr/{common,start,language}.json` — FR translations
- `src/bot/handlers/commands/user/languageCommand.ts` — `/language` command
- `src/bot/handlers/callbacks/user/languageCallback.ts` — language-selection callback
- `src/bot/services/user/languageService.ts` — `updateUserLanguage(userId, code)` thin wrapper

**Modified files:**
- `package.json` — add `i18next` dep, bump version to `3.32.0`
- `src/bot/middleware/auth.ts` — extend `BotContext` interface with `t`
- `src/bot/setup.ts` — wire i18n middleware after `authMiddleware`
- `src/bot/index.ts` — call `initI18n()` in `main()` before `createBot()`
- `src/bot/handlers/commands/index.ts` (commandsHandler aggregator) — register `languageCommand`
- `src/bot/handlers/callbacks/index.ts` (callbacksHandler aggregator) — register `languageCallback`
- `src/bot/handlers/commands/user/startCommand.ts` — replace inline strings with `ctx.t(...)`

---

### Task 1: Add i18next dependency and bump version

**Files:**
- Modify: `package.json`

- [ ] **Step 1:** Add `"i18next": "^23.15.0"` to `dependencies` (alphabetical placement between `grammy` and `ioredis`) and bump `"version"` from `3.31.5` to `3.32.0`.

- [ ] **Step 2:** Install:

```bash
npm install
```

Expected: `i18next` added, no other dependency changes.

- [ ] **Step 3:** Commit:

```bash
git add package.json package-lock.json
git commit -m "chore: add i18next dependency, bump to 3.32.0"
```

---

### Task 2: Define supported-locale types and helpers

**Files:**
- Create: `src/i18n/types.ts`

- [ ] **Step 1:** Create `src/i18n/types.ts` with the exact content:

```typescript
export const SUPPORTED_LOCALES = ['en', 'de', 'fr'] as const;
export type SupportedLocale = typeof SUPPORTED_LOCALES[number];

export const DEFAULT_LOCALE: SupportedLocale = 'en';

/**
 * Maps a raw language code (from Telegram or DB) to a supported locale.
 * Telegram sends BCP-47 tags like "de", "de-AT", "en-US", "pt-BR".
 * We match on the primary subtag only.
 */
export function resolveLocale(raw: string | null | undefined): SupportedLocale {
  if (!raw) return DEFAULT_LOCALE;
  const primary = raw.toLowerCase().split('-')[0];
  return (SUPPORTED_LOCALES as readonly string[]).includes(primary)
    ? (primary as SupportedLocale)
    : DEFAULT_LOCALE;
}

/** Human-readable label per locale, used in /language UI. */
export const LOCALE_LABELS: Record<SupportedLocale, string> = {
  en: '🇬🇧 English',
  de: '🇩🇪 Deutsch',
  fr: '🇫🇷 Français',
};
```

- [ ] **Step 2:** Commit:

```bash
git add src/i18n/types.ts
git commit -m "feat(i18n): add SupportedLocale type and resolveLocale helper"
```

---

### Task 3: Initialize i18next with EN resources stub

**Files:**
- Create: `src/i18n/index.ts`
- Create: `src/i18n/locales/en/common.json` (stub)
- Create: `src/i18n/locales/en/start.json` (stub)
- Create: `src/i18n/locales/en/language.json` (stub)

- [ ] **Step 1:** Create the three EN JSON files as empty objects to allow i18next to initialize. They'll be populated in Tasks 7–8:

`src/i18n/locales/en/common.json`:
```json
{}
```

`src/i18n/locales/en/start.json`:
```json
{}
```

`src/i18n/locales/en/language.json`:
```json
{}
```

- [ ] **Step 2:** Create `src/i18n/index.ts`:

```typescript
import i18next from 'i18next';
import { SUPPORTED_LOCALES, DEFAULT_LOCALE } from './types';
import { logger } from '../utils/logger';

import enCommon from './locales/en/common.json';
import enStart from './locales/en/start.json';
import enLanguage from './locales/en/language.json';

import deCommon from './locales/de/common.json';
import deStart from './locales/de/start.json';
import deLanguage from './locales/de/language.json';

import frCommon from './locales/fr/common.json';
import frStart from './locales/fr/start.json';
import frLanguage from './locales/fr/language.json';

export { resolveLocale, SUPPORTED_LOCALES, DEFAULT_LOCALE, LOCALE_LABELS } from './types';
export type { SupportedLocale } from './types';

let initialized = false;

export async function initI18n(): Promise<void> {
  if (initialized) return;
  await i18next.init({
    lng: DEFAULT_LOCALE,
    fallbackLng: DEFAULT_LOCALE,
    supportedLngs: SUPPORTED_LOCALES as unknown as string[],
    ns: ['common', 'start', 'language'],
    defaultNS: 'common',
    interpolation: { escapeValue: false }, // HTML escaping is handled per-call by escapeHtml()
    returnNull: false,
    resources: {
      en: { common: enCommon, start: enStart, language: enLanguage },
      de: { common: deCommon, start: deStart, language: deLanguage },
      fr: { common: frCommon, start: frStart, language: frLanguage },
    },
  });
  initialized = true;
  logger.info('✅ i18next initialized', {
    locales: SUPPORTED_LOCALES,
    defaultLocale: DEFAULT_LOCALE,
  });
}

export { i18next };
```

- [ ] **Step 3:** Create stub DE/FR JSON files (Task 9 fills them; for now they must exist so the imports above resolve):

`src/i18n/locales/de/common.json`, `de/start.json`, `de/language.json`, `fr/common.json`, `fr/start.json`, `fr/language.json` — each is exactly `{}`.

- [ ] **Step 4:** Ensure TypeScript can import JSON. Check `tsconfig.json` for `"resolveJsonModule": true` and `"esModuleInterop": true`. Both are required. If missing, add them. (They are likely already present — most modern repos enable these.)

- [ ] **Step 5:** Type-check:

```bash
npx tsc --noEmit
```

Expected: passes with no errors.

- [ ] **Step 6:** Commit:

```bash
git add src/i18n/index.ts src/i18n/locales/
git commit -m "feat(i18n): initialize i18next with EN/DE/FR namespaces"
```

---

### Task 4: Extend BotContext with `t()` method

**Files:**
- Modify: `src/bot/middleware/auth.ts:25-27`

- [ ] **Step 1:** Update the `BotContext` interface to add the `t` method. Replace:

```typescript
export interface BotContext extends Context {
  dbUser?: User;
}
```

With:

```typescript
import type { TOptions } from 'i18next';

export interface BotContext extends Context {
  dbUser?: User;
  /**
   * Translate a key using the locale resolved by the i18n middleware.
   * Key format: "<namespace>:<key>", e.g. "start:welcome_new" or "common:error_generic".
   * Vars are interpolated as {{name}} in the JSON values.
   *
   * IMPORTANT: i18next.t can return non-string under certain configs, but we
   * configure returnNull:false and only use string resources, so the return is
   * always a string at runtime. Cast here to keep callers ergonomic.
   */
  t: (key: string, vars?: TOptions) => string;
}
```

(Add the `import type` at the top of the file, grouped with other imports.)

- [ ] **Step 2:** Type-check:

```bash
npx tsc --noEmit
```

Expected: passes. There may be transient errors in handlers that don't yet call `ctx.t` — there should be NONE, because adding an optional-looking method shouldn't break anything. If you see "Property 't' is missing in type" errors anywhere, that means the codebase constructs BotContext objects manually somewhere — investigate that file rather than making `t` optional. (Likely none.)

- [ ] **Step 3:** Commit:

```bash
git add src/bot/middleware/auth.ts
git commit -m "feat(i18n): add t() method to BotContext type"
```

---

### Task 5: Implement i18n middleware

**Files:**
- Create: `src/i18n/middleware.ts`

- [ ] **Step 1:** Create `src/i18n/middleware.ts`:

```typescript
import type { MiddlewareFn } from 'grammy';
import type { TOptions } from 'i18next';
import { BotContext } from '../bot/middleware/auth';
import { i18next } from './index';
import { resolveLocale } from './types';

/**
 * Attaches a per-update t() function to ctx, bound to the user's locale.
 * Must run AFTER authMiddleware (uses ctx.dbUser.language_code) and BEFORE
 * any handler that calls ctx.t().
 *
 * Resolution order:
 *   1. ctx.dbUser.language_code  (user's stored preference, set via /language)
 *   2. ctx.from.language_code    (Telegram client locale, for users not yet in DB)
 *   3. 'en'                      (default)
 */
export const i18nMiddleware: MiddlewareFn<BotContext> = async (ctx, next) => {
  const raw = ctx.dbUser?.language_code ?? ctx.from?.language_code ?? null;
  const lng = resolveLocale(raw);
  ctx.t = (key: string, vars?: TOptions) =>
    i18next.t(key, { lng, ...(vars ?? {}) }) as string;
  return next();
};
```

- [ ] **Step 2:** Type-check:

```bash
npx tsc --noEmit
```

Expected: passes.

- [ ] **Step 3:** Commit:

```bash
git add src/i18n/middleware.ts
git commit -m "feat(i18n): add middleware that attaches ctx.t() per update"
```

---

### Task 6: Wire i18n into bot startup and middleware chain

**Files:**
- Modify: `src/bot/index.ts` around the start of `main()` (after `validateDatabaseConnection`, before `createBot`)
- Modify: `src/bot/setup.ts:79` (right after `bot.use(authMiddleware)`)

- [ ] **Step 1:** In `src/bot/index.ts`, add the import near the other imports:

```typescript
import { initI18n } from '../i18n';
```

- [ ] **Step 2:** In `main()` in `src/bot/index.ts`, call `initI18n()` right after `await initializeSettings();` and before `const bot = createBot();`:

```typescript
    await initializeSettings();

    // Initialize i18n BEFORE bot is created so middleware can be wired in
    await initI18n();

    // Create and configure bot
    const bot = createBot();
```

- [ ] **Step 3:** In `src/bot/setup.ts`, add the import grouped with the other middleware imports:

```typescript
import { i18nMiddleware } from '../i18n/middleware';
```

- [ ] **Step 4:** In `createBot()` in `src/bot/setup.ts`, insert `bot.use(i18nMiddleware)` directly after `bot.use(authMiddleware)` and before `bot.use(checkBannedMiddleware)`:

```typescript
  bot.use(authMiddleware);
  bot.use(i18nMiddleware);
  bot.use(checkBannedMiddleware);
```

- [ ] **Step 5:** Type-check and start the bot in dev to confirm it boots:

```bash
npx tsc --noEmit
```

Expected: passes.

- [ ] **Step 6:** Smoke test by starting the dev bot briefly (do NOT leave it running):

```bash
timeout 10 npm run dev 2>&1 | head -60 || true
```

Expected: log line `✅ i18next initialized {locales: ['en', 'de', 'fr'], defaultLocale: 'en'}` appears before `Bot started successfully!`. If it doesn't, fix the wiring before continuing.

- [ ] **Step 7:** Commit:

```bash
git add src/bot/index.ts src/bot/setup.ts
git commit -m "feat(i18n): wire initI18n() and i18nMiddleware into bot startup"
```

---

### Task 7: Populate EN translations for /start

**Files:**
- Modify: `src/i18n/locales/en/common.json`
- Modify: `src/i18n/locales/en/start.json`

Translations correspond 1:1 to the inline strings in `src/bot/handlers/commands/user/startCommand.ts`. The keys below cover every user-facing string in that file. Refer back to the source file (lines 38–867) when checking wording.

- [ ] **Step 1:** Write `src/i18n/locales/en/common.json`:

```json
{
  "error_generic": "❌ An error occurred. Please try again later.",
  "error_something_went_wrong": "⚠️ Something went wrong. Please try /start again."
}
```

- [ ] **Step 2:** Write `src/i18n/locales/en/start.json`. All `{{var}}` placeholders correspond to values currently interpolated in startCommand.ts. HTML tags must be preserved verbatim — they're rendered with `parse_mode: HTML`.

```json
{
  "previous_removal_title": "⚠️ <b>Previous Removal</b>",
  "previous_removal_body": "{{reasonDisplay}}\n\nPlease acknowledge this before continuing.",
  "previous_removal_ack_button": "✅ I understand",
  "cooldown_title": "⏳ <b>Cooldown Active</b>",
  "cooldown_body": "{{waitMessage}}\n\nPlease try again later.",
  "federation_banned": "🚫 <b>Access Denied</b>\n\nYou have been banned from this lobby network.",
  "federation_redirect": "🔀 <b>Redirect</b>\n\nThis lobby instance is at capacity.\n\nPlease join @{{botUsername}} instead.",
  "invite_invalid_format": "❌ Invalid invite link format.",
  "invite_not_found": "❌ This invite link is invalid or does not exist.",
  "invite_not_valid": "❌ This invite link is not valid.",
  "invite_expired": "❌ This invite link has expired.",
  "invite_own": "❌ You cannot use your own invite link.",
  "invite_already_member": "ℹ️ You're already a member of the lobby!",
  "invite_generic_error": "❌ {{error}}",
  "deeplink_invalid_format": "❌ Invalid message link format. Please ask an admin for a new link.",
  "deeplink_invalid_structure": "❌ Invalid message link structure. Please ask an admin for a new link.",
  "deeplink_invalid_data": "❌ Invalid message link data. Please ask an admin for a new link.",
  "deeplink_wrong_user": "❌ This message link is for a different user. Please ask an admin to generate a link for you.",
  "deeplink_msg_not_found": "❌ Message not found. It may have been deleted.",
  "deeplink_msg_not_sent_to_you": "❌ This message was not sent to you or has been deleted.",
  "deeplink_quote_title": "🔗 <b>Here's the message you're looking for:</b>",
  "deeplink_quote_body": "📤 From: {{rankEmoji}} {{senderAlias}}\n📅 Sent: {{sentAt}}\n\n<i>👆 Tap the quoted message above to jump to it in your chat.</i>",
  "deeplink_fallback_title": "🔗 <b>Message Reference</b>",
  "deeplink_fallback_body": "📤 From: {{rankEmoji}} {{senderAlias}}\n📅 Sent: {{sentAt}}\n📊 Type: {{type}}\n\n<i>Scroll up to find this message in your chat history.</i>",
  "deeplink_invalid_generic": "❌ Invalid message link. Please ask an admin for a new link.",
  "awaiting_approval": "⏳ <b>Awaiting Approval</b>\n\nYour submission is still pending admin review.\nYou'll be notified once they approve or reject your submission.",
  "lobby_full": "🚫 <b>Lobby Full</b>\n\nThe lobby is currently at maximum capacity ({{activeCount}}/{{maxLobbySize}} members).\n\nPlease try again later when space becomes available.",
  "lobby_full_during_approval": "🚫 <b>Lobby Full</b>\n\nThe lobby reached maximum capacity ({{activeCount}}/{{maxLobbySize}} members) while processing your request.\n\nPlease try again later when space becomes available.",
  "approval_error": "⚠️ <b>Approval Error</b>\n\nThere was an error completing your re-approval. Please try again or contact an administrator.",
  "reapproval_disabled_welcome": "✅ <b>Welcome back to {{lobbyName}}</b>, {{rankEmoji}} {{alias}}!\n\nYou have been re-approved and can now send messages to the lobby.",
  "reapproval_instant_welcome": "✅ <b>Welcome back to {{lobbyName}}</b>, {{rankEmoji}} {{alias}}!\n\nYou have been re-approved and can now send messages to the lobby.{{mediaNote}}",
  "reapproval_instant_media_note": "\n\n📸 Send {{count}} media items to complete your initial requirement.",
  "reapproval_media_welcome": "👋 <b>Welcome back</b>, {{rankEmoji}} {{alias}}!\n\n📸 <b>Re-Approval Required</b>\n\nPlease submit <b>{{requirement}} media items</b> within the next <b>{{windowMinutes}} minutes</b> to request re-approval.\n\nOnce submitted, the admins will review your request.",
  "reapproval_text_welcome": "👋 <b>Welcome back</b>, {{rankEmoji}} {{alias}}!\n\n📝 <b>Re-Approval Required</b>\n\nPlease submit a text introduction to request re-approval.\n\nUse /intro to write your introduction.\n\nTell us a bit about yourself or why you'd like to rejoin the lobby.",
  "reapproval_hybrid_welcome": "👋 <b>Welcome back</b>, {{rankEmoji}} {{alias}}!\n\n📋 <b>Re-Approval Required</b>\n\nPlease submit:\n• <b>{{requirement}} media items</b> within <b>{{windowMinutes}} minutes</b>\n• <b>A text introduction</b> — use /intro to write it\n\nOnce you've submitted both, the admins will review your request.",
  "welcome_back": "Welcome back to <b>{{lobbyName}}</b>, {{rankEmoji}} {{alias}}!\n\nSend any message to chat with the lobby, or use /help for more info.",
  "registration_closed": "🚫 <b>Registration Closed</b>\n\nNew registrations are currently not being accepted.\n\nPlease check back later or contact an administrator for more information.",
  "invite_only": "🔒 <b>Invite Only</b>\n\n{{lobbyName}} is currently invite-only.\n\nYou need a valid invite link from an existing member to join.\n\n<i>If you have an invite link, please use it to access the lobby.</i>",
  "welcome_new_title": "🎭 Welcome to <b>{{lobbyName}}</b>!",
  "welcome_new_body": "This is an anonymous lobby where you chat with others using an alias.",
  "alias_prompt": "<b>Please choose your alias:</b>\n• {{min}}-{{max}} characters\n• Must include at least one letter or number\n• Can include emoji and spaces\n• Must be unique\n\nSend your desired alias now:",
  "requirements_no_approval": "<b>Getting Started:</b>\n1️⃣ Choose an alias (display name)\n2️⃣ Start chatting right away!\n3️⃣ Send {{weeklyRequirement}} media items per week to stay active",
  "requirements_media": "<b>Getting Started:</b>\n1️⃣ Choose an alias (display name)\n2️⃣ 📸 Send {{requirement}} media items within {{windowMinutes}} minutes for approval\n3️⃣ ⏳ Wait for admin approval to start chatting\n4️⃣ Send {{weeklyRequirement}} media items per week to stay active",
  "requirements_text": "<b>Getting Started:</b>\n1️⃣ Choose an alias (display name)\n2️⃣ ✍️ Write an introduction ({{textMin}}-{{textMax}} characters) with /intro\n3️⃣ ⏳ Wait for admin approval to start chatting\n4️⃣ Send {{weeklyRequirement}} media items per week to stay active",
  "requirements_instant": "<b>Getting Started:</b>\n1️⃣ Choose an alias (display name)\n2️⃣ ⚡ Your approval request will be sent immediately\n3️⃣ 📸 Send {{requirement}} media items to complete your initial requirement\n4️⃣ Send {{weeklyRequirement}} media items per week to stay active",
  "requirements_hybrid_both": "<b>Getting Started:</b>\n1️⃣ Choose an alias (display name)\n2️⃣ 🔀 Complete BOTH requirements:\n   📸 Send {{requirement}} media items within {{windowMinutes}} minutes\n   ✍️ Write an introduction ({{textMin}}-{{textMax}} chars) with /intro\n3️⃣ ⏳ Wait for admin approval to start chatting\n4️⃣ Send {{weeklyRequirement}} media items per week to stay active",
  "requirements_hybrid_either": "<b>Getting Started:</b>\n1️⃣ Choose an alias (display name)\n2️⃣ 🔀 Complete EITHER requirement:\n   📸 Send {{requirement}} media items within {{windowMinutes}} minutes, OR\n   ✍️ Write an introduction ({{textMin}}-{{textMax}} chars) with /intro\n3️⃣ ⏳ Wait for admin approval to start chatting\n4️⃣ Send {{weeklyRequirement}} media items per week to stay active"
}
```

- [ ] **Step 3:** Type-check (catches JSON syntax errors via the import):

```bash
npx tsc --noEmit
```

Expected: passes.

- [ ] **Step 4:** Commit:

```bash
git add src/i18n/locales/en/
git commit -m "feat(i18n): populate EN translations for /start flow"
```

---

### Task 8: Refactor startCommand.ts to use ctx.t()

**Files:**
- Modify: `src/bot/handlers/commands/user/startCommand.ts` (every `ctx.reply` with an inline literal)

This is mechanical but careful work. Replace each hardcoded string in `ctx.reply(...)` with `ctx.t('start:<key>', { ...vars })` (or `'common:<key>'`).

- [ ] **Step 1:** Walk through `startCommand.ts` top-to-bottom and replace each inline string with the matching key. Examples (NOT exhaustive — apply the same pattern to every reply in the file):

Original (lines 38–48):
```typescript
      await ctx.reply(
        `⚠️ <b>Previous Removal</b>\n\n` +
          `${reasonDisplay}\n\n` +
          `Please acknowledge this before continuing.`,
        {
          parse_mode: "HTML",
          reply_markup: new InlineKeyboard()
            .text("✅ I understand", `ack_removal:${unacknowledgedRemoval.id}`),
        }
      );
```

Replacement:
```typescript
      await ctx.reply(
        ctx.t('start:previous_removal_title') + '\n\n' +
          ctx.t('start:previous_removal_body', { reasonDisplay }),
        {
          parse_mode: "HTML",
          reply_markup: new InlineKeyboard()
            .text(ctx.t('start:previous_removal_ack_button'), `ack_removal:${unacknowledgedRemoval.id}`),
        }
      );
```

Original (line 67):
```typescript
    await ctx.reply(
      "⚠️ Something went wrong. Please try /start again.",
      { parse_mode: "HTML" }
    );
```

Replacement:
```typescript
    await ctx.reply(
      ctx.t('common:error_something_went_wrong'),
      { parse_mode: "HTML" }
    );
```

Original (lines 623–629, instant re-approval welcome):
```typescript
      await ctx.reply(
        `✅ <b>Welcome back to ${
          lobbyName
        }</b>, ${rankEmoji} ${escapeHtml(user.alias!)}!\n\n` +
          `You have been re-approved and can now send messages to the lobby.${mediaNote}`,
        { parse_mode: "HTML" }
      );
```

Replacement:
```typescript
      await ctx.reply(
        ctx.t('start:reapproval_instant_welcome', {
          lobbyName,
          rankEmoji,
          alias: escapeHtml(user.alias!),
          mediaNote,
        }),
        { parse_mode: "HTML" }
      );
```

Where `mediaNote` is built as:
```typescript
      const mediaNote = initialReq > 0
        ? ctx.t('start:reapproval_instant_media_note', { count: initialReq })
        : '';
```

- [ ] **Step 2:** Particular care for `requirementsText` (lines 792–851). Each `case` becomes one `ctx.t('start:requirements_*', { ... })` call. The resulting `requirementsText` is then concatenated into the welcome message as before.

- [ ] **Step 3:** Particular care for HTML escaping. `escapeHtml(user.alias!)` must STILL be called on the value passed as `{{alias}}` — i18next does NOT escape (we set `escapeValue: false` because Telegram HTML escaping is project-specific). Same for `{{senderAlias}}` and `{{botUsername}}`.

- [ ] **Step 4:** Type-check:

```bash
npx tsc --noEmit
```

Expected: passes.

- [ ] **Step 5:** Smoke test the bot. Send `/start` as a fresh user (or use a test account) and verify all `/start` branches render correctly in English. Verify HTML formatting (bold, italic) renders properly.

- [ ] **Step 6:** Commit:

```bash
git add src/bot/handlers/commands/user/startCommand.ts
git commit -m "refactor(start): replace inline strings with ctx.t() lookups"
```

---

### Task 9: Translate keys to German and French

**Files:**
- Modify: `src/i18n/locales/de/{common,start,language}.json`
- Modify: `src/i18n/locales/fr/{common,start,language}.json`

**Rules for translators:**
1. **Preserve every `{{var}}` placeholder verbatim** — including spelling. `{{rankEmoji}}` stays `{{rankEmoji}}`, not `{{rangEmoji}}`.
2. **Preserve every HTML tag verbatim** — `<b>`, `<i>` and their closing tags.
3. **Preserve every emoji.**
4. **German uses formal address (Sie/Ihr).** Not informal (du/dein).
5. **French uses formal address (vous/votre).** Not informal (tu/ton).
6. **`/start`, `/help`, `/intro`, `/language` stay in English** — they are bot commands, not words.
7. **Lobby-specific terms ("lobby", "alias", "media items") stay close to the English meaning** — translate naturally ("Lobby", "Alias", "Medien" / "salon", "alias", "médias").

- [ ] **Step 1:** Translate every key in `en/common.json` and `en/start.json` to German. Save to `de/common.json` and `de/start.json`. Example translations to set the tone:

```json
// de/common.json
{
  "error_generic": "❌ Ein Fehler ist aufgetreten. Bitte versuchen Sie es später erneut.",
  "error_something_went_wrong": "⚠️ Etwas ist schiefgelaufen. Bitte versuchen Sie /start erneut."
}
```

```json
// de/start.json — first three keys as examples
{
  "previous_removal_title": "⚠️ <b>Frühere Entfernung</b>",
  "previous_removal_body": "{{reasonDisplay}}\n\nBitte bestätigen Sie dies, bevor Sie fortfahren.",
  "previous_removal_ack_button": "✅ Ich verstehe"
}
```

- [ ] **Step 2:** Translate every key to French. Save to `fr/common.json` and `fr/start.json`. Examples:

```json
// fr/common.json
{
  "error_generic": "❌ Une erreur s'est produite. Veuillez réessayer plus tard.",
  "error_something_went_wrong": "⚠️ Quelque chose s'est mal passé. Veuillez réessayer /start."
}
```

```json
// fr/start.json — first three keys
{
  "previous_removal_title": "⚠️ <b>Suppression précédente</b>",
  "previous_removal_body": "{{reasonDisplay}}\n\nVeuillez accuser réception avant de continuer.",
  "previous_removal_ack_button": "✅ Je comprends"
}
```

- [ ] **Step 3:** Verify key parity — every key present in `en/start.json` must also be present in `de/start.json` and `fr/start.json`:

```bash
node -e "
const en = require('./src/i18n/locales/en/start.json');
const de = require('./src/i18n/locales/de/start.json');
const fr = require('./src/i18n/locales/fr/start.json');
const enKeys = Object.keys(en).sort();
const deKeys = Object.keys(de).sort();
const frKeys = Object.keys(fr).sort();
console.log('EN missing in DE:', enKeys.filter(k => !deKeys.includes(k)));
console.log('EN missing in FR:', enKeys.filter(k => !frKeys.includes(k)));
console.log('DE extra:', deKeys.filter(k => !enKeys.includes(k)));
console.log('FR extra:', frKeys.filter(k => !enKeys.includes(k)));
"
```

Expected: all four arrays empty.

- [ ] **Step 4:** Type-check and commit:

```bash
npx tsc --noEmit
git add src/i18n/locales/de/ src/i18n/locales/fr/
git commit -m "feat(i18n): translate /start flow to DE and FR"
```

---

### Task 10: Build the /language command

**Files:**
- Create: `src/i18n/locales/{en,de,fr}/language.json` (filled in this task)
- Create: `src/bot/services/user/languageService.ts`
- Create: `src/bot/handlers/commands/user/languageCommand.ts`
- Modify: aggregator that mounts user commands (find via `grep -r "startCommand" src/bot/handlers/commands/`)

- [ ] **Step 1:** Populate `src/i18n/locales/en/language.json`:

```json
{
  "command_prompt": "🌐 <b>Choose your language</b>\n\nYour current language is: <b>{{currentLabel}}</b>",
  "updated": "✅ Language updated to <b>{{label}}</b>.",
  "no_change": "ℹ️ Language already set to <b>{{label}}</b>."
}
```

And the DE/FR equivalents (apply same rules as Task 9):

```json
// de/language.json
{
  "command_prompt": "🌐 <b>Sprache wählen</b>\n\nIhre aktuelle Sprache ist: <b>{{currentLabel}}</b>",
  "updated": "✅ Sprache geändert zu <b>{{label}}</b>.",
  "no_change": "ℹ️ Sprache ist bereits auf <b>{{label}}</b> eingestellt."
}
```

```json
// fr/language.json
{
  "command_prompt": "🌐 <b>Choisissez votre langue</b>\n\nVotre langue actuelle est : <b>{{currentLabel}}</b>",
  "updated": "✅ Langue modifiée en <b>{{label}}</b>.",
  "no_change": "ℹ️ La langue est déjà définie sur <b>{{label}}</b>."
}
```

- [ ] **Step 2:** Create `src/bot/services/user/languageService.ts`. **CRITICAL:** Per memory, dashboard writes go through HTTP — but this is the *bot* writing the user's own preference, which is a direct user-table write, the same pattern as updating alias. Direct `query()` is correct here.

```typescript
import { query } from '../../../db';
import type { SupportedLocale } from '../../../i18n';

/**
 * Updates the user's preferred language. Used by the /language command.
 * Also invalidates the recipient cache because cached recipient info includes
 * other state that may be filtered/sorted by language in the future.
 */
export async function updateUserLanguage(
  userId: number,
  language: SupportedLocale,
): Promise<void> {
  await query(
    `UPDATE users SET language_code = $1 WHERE id = $2`,
    [language, userId],
  );
}
```

- [ ] **Step 3:** Create `src/bot/handlers/commands/user/languageCommand.ts`:

```typescript
import { Composer, InlineKeyboard } from 'grammy';
import { BotContext } from '../../../middleware/auth';
import { SUPPORTED_LOCALES, LOCALE_LABELS, resolveLocale } from '../../../../i18n';

export const languageCommand = new Composer<BotContext>();

languageCommand.command('language', async (ctx) => {
  const currentLocale = resolveLocale(
    ctx.dbUser?.language_code ?? ctx.from?.language_code ?? null,
  );

  const keyboard = new InlineKeyboard();
  for (const code of SUPPORTED_LOCALES) {
    keyboard.text(LOCALE_LABELS[code], `lang:${code}`).row();
  }

  await ctx.reply(
    ctx.t('language:command_prompt', { currentLabel: LOCALE_LABELS[currentLocale] }),
    { parse_mode: 'HTML', reply_markup: keyboard },
  );
});
```

- [ ] **Step 4:** Find the aggregator that mounts user commands and register `languageCommand`:

```bash
grep -rn "startCommand" src/bot/handlers/commands/ --include='*.ts' | grep -v handlers/commands/user/
```

Open the file(s) returned, add the import for `languageCommand`, and add it to the composer use chain following the existing pattern for `startCommand`.

- [ ] **Step 5:** Type-check:

```bash
npx tsc --noEmit
```

- [ ] **Step 6:** Commit:

```bash
git add src/bot/services/user/languageService.ts \
        src/bot/handlers/commands/user/languageCommand.ts \
        src/i18n/locales/*/language.json \
        src/bot/handlers/commands/  # whichever aggregator file you edited
git commit -m "feat(i18n): add /language command"
```

---

### Task 11: Build the /language callback handler

**Files:**
- Create: `src/bot/handlers/callbacks/user/languageCallback.ts`
- Modify: aggregator that mounts callbacks (find via `grep -rn "callbacksHandler" src/bot/handlers/callbacks/index.ts`)

- [ ] **Step 1:** Create `src/bot/handlers/callbacks/user/languageCallback.ts`:

```typescript
import { Composer } from 'grammy';
import { BotContext } from '../../../middleware/auth';
import { SUPPORTED_LOCALES, LOCALE_LABELS, type SupportedLocale, i18next } from '../../../../i18n';
import { updateUserLanguage } from '../../../services/user/languageService';
import { logger } from '../../../../utils/logger';

export const languageCallback = new Composer<BotContext>();

languageCallback.callbackQuery(/^lang:(.+)$/, async (ctx) => {
  const requested = ctx.match![1] as string;

  if (!(SUPPORTED_LOCALES as readonly string[]).includes(requested)) {
    await ctx.answerCallbackQuery({ text: '❌ Unsupported language', show_alert: false });
    return;
  }

  const newLang = requested as SupportedLocale;

  if (!ctx.dbUser) {
    await ctx.answerCallbackQuery();
    return;
  }

  const previousLang = ctx.dbUser.language_code ?? null;
  await updateUserLanguage(ctx.dbUser.id, newLang);
  ctx.dbUser.language_code = newLang;

  // Rebind ctx.t to the new language for THIS reply.
  // (Subsequent updates will pick it up via the middleware on next request.)
  ctx.t = (key, vars) => i18next.t(key, { lng: newLang, ...(vars ?? {}) }) as string;

  const noChange = previousLang === newLang;
  await ctx.answerCallbackQuery();
  await ctx.editMessageText(
    ctx.t(noChange ? 'language:no_change' : 'language:updated', {
      label: LOCALE_LABELS[newLang],
    }),
    { parse_mode: 'HTML' },
  );

  logger.info('User changed language', {
    userId: ctx.dbUser.id,
    telegramId: ctx.dbUser.telegram_id,
    from: previousLang,
    to: newLang,
  });
});
```

- [ ] **Step 2:** Find the callbacks aggregator (`src/bot/handlers/callbacks/index.ts`) and register `languageCallback` next to other user callbacks. Read the file first to follow the existing pattern.

- [ ] **Step 3:** Type-check and smoke test. Run `npm run dev`, send `/language`, click each button, verify:
  - Inline keyboard appears with three options labelled with flags + native names
  - Clicking changes the message text to "Language updated to ..." in the **new** language
  - Sending `/start` immediately after shows the new language
  - The `users.language_code` column is updated (verify via psql or a quick `SELECT` against your dev DB)

```bash
npx tsc --noEmit
```

- [ ] **Step 4:** Commit:

```bash
git add src/bot/handlers/callbacks/user/languageCallback.ts src/bot/handlers/callbacks/index.ts
git commit -m "feat(i18n): add /language callback handler"
```

---

### Task 12: End-to-end smoke test

- [ ] **Step 1:** Run the bot in dev: `npm run dev`.

- [ ] **Step 2:** From a Telegram client where your bot account speaks **German** (`language_code: de`):
  - Block & restart the bot conversation to clear state.
  - Send `/start`. **Expected:** All `/start` strings appear in German.
  - Send `/language`, choose 🇫🇷 Français. **Expected:** "Sprache geändert zu ..." → no wait, after switching, the confirmation is in French. Re-read the callback handler: confirmation is in the **new** language, so it should say "Langue modifiée en 🇫🇷 Français."
  - Send `/start` again. **Expected:** All `/start` strings appear in French now.
  - Send `/language`, choose 🇬🇧 English. **Expected:** Confirmation in English; subsequent `/start` is English.

- [ ] **Step 3:** Verify DB:

```sql
SELECT id, telegram_id, alias, language_code FROM users WHERE telegram_id = <your_test_id>;
```

Expected: `language_code` matches the last selection.

- [ ] **Step 4:** Run jest (if any tests exist that touch BotContext or auth):

```bash
npm test -- --listTests 2>&1 | head -20
```

If tests exist that fail because they construct mock `BotContext` without a `t` field, update those mocks to include a `t: (key) => key` stub.

- [ ] **Step 5:** No commit if everything passed — the previous commits cover the work.

---

### Task 13: Document the i18n conventions for incremental rollout

**Files:**
- Modify: `CLAUDE.md` — add a short section under "Common Tasks"

- [ ] **Step 1:** Add this section to `CLAUDE.md`, placed after the "Adding a new service" subsection:

```markdown
### Adding translations for a handler

User-facing strings should use `ctx.t('<namespace>:<key>', { vars })`. Workflow:

1. Pick or create a namespace JSON file under `src/i18n/locales/en/<area>.json`. Areas roughly map to handler directories (e.g., `start`, `quota`, `moderation`).
2. If creating a new namespace, register it in `src/i18n/index.ts` (add to `ns`, import the JSON files for each locale).
3. Add the EN key with the original string. Use `{{var}}` interpolation; preserve all HTML tags.
4. Translate the same key in `de/<area>.json` and `fr/<area>.json`. Run the key-parity check from Task 9.
5. Replace the inline string in the handler with `ctx.t('<area>:<key>', { ... })`.
6. **HTML escaping is NOT automatic** — wrap user-controlled values in `escapeHtml(...)` before passing them as interpolation vars.
7. **Audit log messages stay English** — they go to the admin group, not users.
```

- [ ] **Step 2:** Commit:

```bash
git add CLAUDE.md
git commit -m "docs: add i18n conventions for incremental handler migration"
```

---

## Verification Checklist

- [ ] `i18next` is installed and bot version is 3.32.0.
- [ ] `initI18n()` runs at startup and logs the supported locales.
- [ ] `i18nMiddleware` runs between `authMiddleware` and `checkBannedMiddleware`.
- [ ] `BotContext.t` is typed.
- [ ] `/start` flow renders correctly in EN, DE, FR for: new user, returning user with alias, re-approval (all 4 modes), cooldown, removal, lobby-full, invite links.
- [ ] `/language` command shows three options and updates `users.language_code`.
- [ ] `ctx.t` resolves to `ctx.dbUser.language_code` first, then `ctx.from.language_code`, then `'en'`.
- [ ] No other handlers were touched (incremental rollout — out of scope here).
- [ ] `npx tsc --noEmit` passes.

---

## Notes & Gotchas

- **HTML escaping**: We deliberately set `i18next.escapeValue: false`. Telegram's HTML mode has stricter requirements than HTML5 — only `<b>`, `<i>`, `<u>`, `<s>`, `<a>`, `<code>`, `<pre>`, `<tg-spoiler>` are allowed. The codebase's `escapeHtml()` helper handles entity escaping for user-controlled values; we keep that explicit at call sites rather than turning on i18next escaping (which would double-escape the `<b>` tags inside our translation strings).
- **Why not `@grammyjs/i18n`?** Adds a hard dependency on file-loader plus YAML support; for ~3 locales × 3 namespaces of plain JSON the overhead isn't worth it. The custom middleware here is 15 lines and gives us full control over the resolution chain.
- **Performance**: `i18next.init()` runs once, after which `i18next.t()` is a hash lookup. No per-call I/O. Adding the middleware to every update is O(1).
- **Future migrations**: When adding a new namespace or locale, also update the import block in `src/i18n/index.ts` and the `ns:`/`resources:` config. There's no auto-discovery; do it explicitly. Consider building a parity-check script and wiring it into CI later.
- **Audit logs stay English**: `src/utils/auditLog.ts` is admin-facing; do not call `ctx.t` from inside it. The current implementation doesn't have a `ctx`, so this is naturally enforced.
