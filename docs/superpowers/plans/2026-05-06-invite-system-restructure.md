# Invite System Restructure Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make invite-only mode work without an admin group, add admin-direct invite creation via the dashboard, and surface a `/invites` review queue in the bot.

**Architecture:** No DB schema changes. Bot adds one new command and fixes a silent-failure path. Dashboard adds one route file, one helper service (`botMessenger`) that calls Telegram HTTP API directly using the bot token, one new React page, and a new tab on the user detail page.

**Tech Stack:** TypeScript, grammy (Telegram bot), Express + MongoDB (dashboard backend), React + axios (dashboard frontend), PostgreSQL (bot DB).

**Reference spec:** [docs/superpowers/specs/2026-05-06-invite-system-restructure-design.md](docs/superpowers/specs/2026-05-06-invite-system-restructure-design.md)

**Note on testing:** This codebase has no automated test framework per [CLAUDE.md](CLAUDE.md). Each task ends with a manual verification step where applicable, and the final task runs the full verification matrix from the spec.

---

## File Structure

**Bot (PostgreSQL-backed, grammy):**
- Modify: `src/bot/services/invitationService.ts` — add `revokeInvitation()`
- Modify: `src/bot/handlers/commands/socialCommands.ts:380-390` — fix silent-failure messaging
- Create: `src/bot/handlers/moderation/admin/invitesCommand.ts` — `/invites` paginated command
- Modify: `src/bot/handlers/callbacks/admin/inviteCallbacks.ts` — handle list-context callback edits, add `invites_page` callback
- Modify: `src/bot/handlers/moderation/admin/index.ts` — register the new command composer

**Dashboard backend (Express + MongoDB, single bot scope):**
- Create: `dashboard/server/services/botMessenger.ts` — Telegram HTTP API wrapper
- Create: `dashboard/server/routes/bots/invitationRoutes.ts` — invitation REST endpoints
- Modify: `dashboard/server/routes/bots/index.ts` — mount invitation routes

**Dashboard frontend (React + axios):**
- Modify: `dashboard/src/api/botClient.ts` — add invitation API client methods
- Create: `dashboard/src/pages/InvitationsPage.tsx` — main management page
- Modify: `dashboard/src/pages/UserDetailPage.tsx` — add "Invites" tab section
- Modify: `dashboard/src/App.tsx` — register `/invitations` route
- Modify: `dashboard/src/components/NewSidebar.tsx` — add nav entry under moderation cluster

**Version:**
- Modify: `package.json` — bump to `3.19.0`

---

## Task 1: Add `revokeInvitation()` to invitationService

**Files:**
- Modify: `src/bot/services/invitationService.ts` (append a new exported function near `expireOverdueInvitations`)

> **Note:** The dashboard route in Task 7 reproduces this SQL inline rather than importing the bot service (the dashboard process can't import bot modules). This task adds the service function for parity / future bot-side use (e.g., a future `/revoke <code>` mod command).

- [ ] **Step 1: Add the new function**

In [src/bot/services/invitationService.ts](src/bot/services/invitationService.ts), after the `expireOverdueInvitations` function (around line 268), append:

```ts
/**
 * Revoke an approved-unused invitation. Idempotent.
 * Returns the updated row, or null if it was already used/expired/cancelled.
 */
export async function revokeInvitation(
  invitationId: number,
  reviewerUserId: number
): Promise<Invitation | null> {
  const invitation = await queryOne<Invitation>(
    `UPDATE invitations
     SET status = 'cancelled',
         reviewed_by_user_id = $2,
         updated_at = NOW()
     WHERE id = $1 AND status = 'approved'
     RETURNING *`,
    [invitationId, reviewerUserId]
  );

  if (invitation) {
    logger.info(`Invitation revoked`, {
      invitationId,
      reviewerUserId,
      inviteCode: invitation.invite_code,
    });
  }

  return invitation;
}
```

- [ ] **Step 2: Verify TypeScript compiles**

Run: `cd /Users/sebastiankuprat/GitHub/AnonLobby && npx tsc --noEmit`
Expected: No errors related to `invitationService.ts`.

- [ ] **Step 3: Commit**

```bash
git add src/bot/services/invitationService.ts
git commit -m "feat: add revokeInvitation service function"
```

---

## Task 2: Fix `/invite` silent-failure messaging

**Files:**
- Modify: `src/bot/handlers/commands/socialCommands.ts:335-385`

- [ ] **Step 1: Replace the conditional admin-group block**

In [src/bot/handlers/commands/socialCommands.ts](src/bot/handlers/commands/socialCommands.ts), find the block starting at line 335 with `await ctx.reply(\`✅ <b>Invitation Request Submitted</b>` and the `if (config.adminGroupChatId)` that follows it. Replace the entire block from the `await ctx.reply` confirmation through the closing brace of the `if/else` admin-group branch with:

```ts
  const adminGroupConfigured = !!config.adminGroupChatId;

  // Notify user (message varies by whether admin group is configured)
  await ctx.reply(
    `✅ <b>Invitation Request Submitted</b>\n\n` +
      (adminGroupConfigured
        ? `Your recommendation has been sent to the admin team for review.\n`
        : `Your recommendation has been queued for admin review.\n`) +
      (reason ? `📝 Reason: ${escapeHtml(reason)}\n` : "") +
      `\nYou'll be notified once it's approved or rejected.\n\n` +
      `<i>Pending invitations: ${(canInviteResult.currentCount || 0) + 1}/${canInviteResult.maxAllowed}</i>`,
    { parse_mode: "HTML" }
  );

  // Send notification to admin group only if configured
  if (adminGroupConfigured) {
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
        config.adminGroupChatId!,
        notificationText,
        {
          parse_mode: "HTML",
          reply_markup: keyboard,
        }
      );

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
    logger.info("Invite recommendation queued (no admin group configured; reviewable via /invites or dashboard)", {
      invitationId: invitation.id,
    });
  }
```

The key changes:
1. The user-facing reply now adapts its wording when no admin group is configured.
2. The `else` branch's `logger.warn` becomes `logger.info` with clearer context (reviewable via `/invites` or dashboard).

- [ ] **Step 2: Verify TypeScript compiles**

Run: `cd /Users/sebastiankuprat/GitHub/AnonLobby && npx tsc --noEmit`
Expected: No errors.

- [ ] **Step 3: Commit**

```bash
git add src/bot/handlers/commands/socialCommands.ts
git commit -m "fix: stop logging warning when admin group is unconfigured for invites"
```

---

## Task 3: Add `invites_page` callback type to inviteCallbacks

**Files:**
- Modify: `src/bot/handlers/callbacks/admin/inviteCallbacks.ts`

This task adds list-rendering helpers and a pagination callback. The actual `/invites` command in Task 4 will use these.

- [ ] **Step 1: Add the list-rendering helper at the bottom of inviteCallbacks.ts**

Open [src/bot/handlers/callbacks/admin/inviteCallbacks.ts](src/bot/handlers/callbacks/admin/inviteCallbacks.ts). At the top, expand the imports:

```ts
import { Composer, InlineKeyboard } from "grammy";
import { BotContext } from "../../../middleware/auth";
import {
  safeAnswerCallback,
  safeEditMessageText,
  hasModerationPermission,
} from "../shared/helpers";
import { getUserById } from "../../../services/user";
import { escapeHtml } from "../../../../utils/telegram";
import { getRankEmoji } from "../../../services/rankService";
import { logger } from "../../../../utils/logger";
import {
  approveInvitation,
  rejectInvitation,
  getAllPendingReviewInvitations,
} from "../../../services/invitationService";
```

- [ ] **Step 2: Append helpers and the pagination callback to the same file**

At the bottom of [src/bot/handlers/callbacks/admin/inviteCallbacks.ts](src/bot/handlers/callbacks/admin/inviteCallbacks.ts), after the existing approve/reject handlers, append:

```ts
const PAGE_SIZE = 5;

/**
 * Format the elapsed-time string for an invitation row (e.g. "2h ago", "3d ago").
 */
function formatAge(createdAt: Date | string): string {
  const ms = Date.now() - new Date(createdAt).getTime();
  const min = Math.floor(ms / 60000);
  if (min < 60) return `${min}m ago`;
  const hrs = Math.floor(min / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

/**
 * Build the text + keyboard payload for the /invites paginated list.
 * Exposed so the /invites command and the page-flip callback can reuse it.
 */
export async function buildInvitesListMessage(page: number): Promise<{
  text: string;
  keyboard: InlineKeyboard;
}> {
  const all = await getAllPendingReviewInvitations();
  if (all.length === 0) {
    return {
      text: "✨ <b>Pending Invitations</b>\n\nNo pending invitations.",
      keyboard: new InlineKeyboard(),
    };
  }

  const totalPages = Math.ceil(all.length / PAGE_SIZE);
  const safePage = Math.max(0, Math.min(page, totalPages - 1));
  const slice = all.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

  const lines: string[] = [
    `🎟 <b>Pending Invitations</b> — ${all.length} total (page ${safePage + 1}/${totalPages})\n`,
  ];
  const keyboard = new InlineKeyboard();

  for (const inv of slice) {
    const recommender = await getUserById(inv.recommender_user_id);
    const alias = recommender?.alias || `ID:${inv.recommender_user_id}`;
    const rank = getRankEmoji(recommender?.reputation || 0);
    const reason = inv.reason ? escapeHtml(inv.reason).slice(0, 40) : "—";

    lines.push(
      `\n<b>#${inv.id}</b> ${rank} ${escapeHtml(alias)} · ${formatAge(inv.created_at)}\n<i>${reason}</i>`
    );

    keyboard
      .text(`✅ #${inv.id}`, `invite_approve_list:${inv.id}:${safePage}`)
      .text(`❌ #${inv.id}`, `invite_reject_list:${inv.id}:${safePage}`)
      .row();
  }

  if (totalPages > 1) {
    if (safePage > 0) {
      keyboard.text("⬅ Prev", `invites_page:${safePage - 1}`);
    }
    if (safePage < totalPages - 1) {
      keyboard.text("Next ➡", `invites_page:${safePage + 1}`);
    }
    keyboard.row();
  }

  return { text: lines.join("\n"), keyboard };
}

/**
 * Page-flip callback for the /invites list.
 * Format: invites_page:<page>
 */
inviteCallbacks.callbackQuery(/^invites_page:(\d+)$/, async (ctx) => {
  const user = ctx.dbUser!;
  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "Unauthorized");
    return;
  }

  const page = parseInt(ctx.match[1]);
  const { text, keyboard } = await buildInvitesListMessage(page);

  await safeEditMessageText(ctx, text, {
    parse_mode: "HTML",
    reply_markup: keyboard,
  });
  await safeAnswerCallback(ctx);
});

/**
 * List-context approve/reject. Same as the regular handlers, but on success
 * re-renders the list (page taken from the callback data) instead of editing
 * the admin-group notification.
 * Format: invite_approve_list:<id>:<page>
 *         invite_reject_list:<id>:<page>
 */
inviteCallbacks.callbackQuery(/^invite_approve_list:(\d+):(\d+)$/, async (ctx) => {
  const invitationId = parseInt(ctx.match[1]);
  const page = parseInt(ctx.match[2]);
  const user = ctx.dbUser!;

  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "Unauthorized");
    return;
  }

  const invitation = await approveInvitation(invitationId, user.id);
  if (!invitation) {
    await safeAnswerCallback(ctx, "Already processed or not found");
    const { text, keyboard } = await buildInvitesListMessage(page);
    await safeEditMessageText(ctx, text, { parse_mode: "HTML", reply_markup: keyboard });
    return;
  }

  // DM the recommender with the link (same as the regular approve callback).
  const recommender = await getUserById(invitation.recommender_user_id);
  let inviteLink = `(Code: ${invitation.invite_code})`;
  try {
    const botInfo = await ctx.api.getMe();
    inviteLink = `https://t.me/${botInfo.username}?start=invite_${invitation.invite_code}`;
  } catch (error) {
    logger.error("Failed to get bot username for invite link", { error });
  }

  if (recommender) {
    try {
      await ctx.api.sendMessage(
        recommender.telegram_id,
        `🎟 <b>Invite Approved!</b>\n\n` +
          `Your recommendation has been approved.\n\n` +
          `📎 <b>Invite Link:</b>\n${inviteLink}\n\n` +
          `⏳ This link expires on ${new Date(invitation.expires_at).toLocaleString()}\n` +
          `⚠️ This link can only be used once.\n\n` +
          `<i>Share this link with the person you'd like to invite.</i>`,
        { parse_mode: "HTML" }
      );
    } catch (error) {
      logger.error("Failed to notify recommender about approved invite", {
        error,
        recommenderUserId: invitation.recommender_user_id,
      });
    }
  }

  await safeAnswerCallback(ctx, "Approved — link DM'd to recommender");
  const { text, keyboard } = await buildInvitesListMessage(page);
  await safeEditMessageText(ctx, text, { parse_mode: "HTML", reply_markup: keyboard });
});

inviteCallbacks.callbackQuery(/^invite_reject_list:(\d+):(\d+)$/, async (ctx) => {
  const invitationId = parseInt(ctx.match[1]);
  const page = parseInt(ctx.match[2]);
  const user = ctx.dbUser!;

  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "Unauthorized");
    return;
  }

  const invitation = await rejectInvitation(invitationId, user.id);
  if (!invitation) {
    await safeAnswerCallback(ctx, "Already processed or not found");
  } else {
    // DM the recommender (best-effort).
    const recommender = await getUserById(invitation.recommender_user_id);
    if (recommender) {
      try {
        await ctx.api.sendMessage(
          recommender.telegram_id,
          `❌ <b>Invite Rejected</b>\n\nYour recommendation was reviewed and not approved.`,
          { parse_mode: "HTML" }
        );
      } catch (error) {
        logger.error("Failed to notify recommender about rejected invite", { error });
      }
    }
    await safeAnswerCallback(ctx, "Rejected");
  }

  const { text, keyboard } = await buildInvitesListMessage(page);
  await safeEditMessageText(ctx, text, { parse_mode: "HTML", reply_markup: keyboard });
});
```

- [ ] **Step 3: Verify TypeScript compiles**

Run: `cd /Users/sebastiankuprat/GitHub/AnonLobby && npx tsc --noEmit`
Expected: No errors.

- [ ] **Step 4: Commit**

```bash
git add src/bot/handlers/callbacks/admin/inviteCallbacks.ts
git commit -m "feat: add list-context invite callbacks and pagination helper"
```

---

## Task 4: Build `/invites` command

**Files:**
- Create: `src/bot/handlers/moderation/admin/invitesCommand.ts`

- [ ] **Step 1: Create the command file**

Create [src/bot/handlers/moderation/admin/invitesCommand.ts](src/bot/handlers/moderation/admin/invitesCommand.ts):

```ts
import { Composer } from "grammy";
import { BotContext } from "../../../middleware/auth";
import { hasModerationPermission } from "../../callbacks/shared/helpers";
import { buildInvitesListMessage } from "../../callbacks/admin/inviteCallbacks";

export const invitesCommandHandler = new Composer<BotContext>();

/**
 * /invites — paginated list of pending-review invitations with inline approve/reject.
 * Mods + admins only.
 */
invitesCommandHandler.command("invites", async (ctx) => {
  const user = ctx.dbUser!;
  if (!hasModerationPermission(user)) {
    await ctx.reply("❌ This command is restricted to moderators and admins.");
    return;
  }

  const { text, keyboard } = await buildInvitesListMessage(0);
  await ctx.reply(text, {
    parse_mode: "HTML",
    reply_markup: keyboard,
  });
});
```

- [ ] **Step 2: Verify TypeScript compiles**

Run: `cd /Users/sebastiankuprat/GitHub/AnonLobby && npx tsc --noEmit`
Expected: No errors.

- [ ] **Step 3: Commit**

```bash
git add src/bot/handlers/moderation/admin/invitesCommand.ts
git commit -m "feat: add /invites command for paginated review queue"
```

---

## Task 5: Register `/invites` in admin moderation index

**Files:**
- Modify: `src/bot/handlers/moderation/admin/index.ts`

- [ ] **Step 1: Import and register the new composer**

Open [src/bot/handlers/moderation/admin/index.ts](src/bot/handlers/moderation/admin/index.ts). After line 12 (`import { federationCommandsHandler } from "./federationCommands";`), add:

```ts
import { invitesCommandHandler } from "./invitesCommand";
```

Then after line 27 (`adminCommandsHandler.use(federationCommandsHandler);`), add:

```ts
adminCommandsHandler.use(invitesCommandHandler);
```

The folder is named `admin/` for organization, but the role gate is internal to each handler — `invitesCommand.ts` already checks `hasModerationPermission(user)` so mods reach the handler too.

- [ ] **Step 2: Verify TypeScript compiles and bot boots**

Run: `cd /Users/sebastiankuprat/GitHub/AnonLobby && npx tsc --noEmit`
Expected: No errors.

If `BOT_TOKEN` and `DATABASE_URL` are configured locally, optionally run `npm run dev` and check the log line confirming command registration.

- [ ] **Step 3: Commit**

```bash
git add src/bot/handlers/moderation/admin/index.ts
git commit -m "feat: register /invites command in admin handler index"
```

---

## Task 6: Build `botMessenger` dashboard helper

**Files:**
- Create: `dashboard/server/services/botMessenger.ts`

- [ ] **Step 1: Create the helper**

Look at the existing pattern in [dashboard/server/services/telegramValidationService.ts:75](dashboard/server/services/telegramValidationService.ts#L75) for how the dashboard already calls Telegram's HTTP API directly. Reuse that pattern.

First, find how to load a bot's token. Run:

```bash
grep -n "botTokenEncrypted\|getBotById\|decryptToken\|fetchBot" /Users/sebastiankuprat/GitHub/AnonLobby/dashboard/server/services/*.ts | grep -i "token\|crypt" | head
```

Note the helper used to decrypt bot tokens (likely `encryptionService.ts`). Then create [dashboard/server/services/botMessenger.ts](dashboard/server/services/botMessenger.ts):

```ts
/**
 * Bot Messenger
 * Sends a Telegram message via a bot's HTTP API. Used by dashboard endpoints
 * (e.g., invitation approval) to DM users without a long-lived bot bridge.
 */

import { BotModel } from '../db/models.js';
import { decrypt } from './encryptionService.js';

export interface SendBotMessageResult {
  ok: boolean;
  error?: string;
}

const TELEGRAM_TIMEOUT_MS = 10_000;

/**
 * Send a Telegram message via the bot identified by `botId`.
 * Returns { ok: false, error } on failure rather than throwing.
 */
export async function sendBotMessage(
  botId: string,
  telegramId: number,
  text: string,
  options?: { parse_mode?: 'HTML' | 'Markdown' | 'MarkdownV2' }
): Promise<SendBotMessageResult> {
  const bot = await BotModel.findById(botId).lean();
  if (!bot || !bot.botTokenEncrypted) {
    return { ok: false, error: 'bot_not_found_or_no_token' };
  }

  let token: string;
  try {
    token = decrypt(bot.botTokenEncrypted);
  } catch {
    return { ok: false, error: 'token_decrypt_failed' };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TELEGRAM_TIMEOUT_MS);

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: telegramId,
        text,
        parse_mode: options?.parse_mode,
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      return { ok: false, error: `telegram_${res.status}: ${body.slice(0, 200)}` };
    }

    const json = (await res.json()) as { ok: boolean; description?: string };
    if (!json.ok) {
      return { ok: false, error: json.description || 'telegram_returned_not_ok' };
    }
    return { ok: true };
  } catch (e: any) {
    if (e?.name === 'AbortError') return { ok: false, error: 'timeout' };
    return { ok: false, error: e?.message || 'unknown_fetch_error' };
  } finally {
    clearTimeout(timeout);
  }
}
```

If the field name is not `botTokenEncrypted` or the decrypt helper has a different signature, adapt to match the codebase. The grep in the prep step tells you the exact names.

- [ ] **Step 2: Verify TypeScript compiles**

Run: `cd /Users/sebastiankuprat/GitHub/AnonLobby/dashboard && npx tsc --noEmit -p tsconfig.json` (or whatever the dashboard's typecheck command is — check `dashboard/package.json` for `scripts`).

Expected: No errors.

- [ ] **Step 3: Commit**

```bash
git add dashboard/server/services/botMessenger.ts
git commit -m "feat(dashboard): add botMessenger service for Telegram DMs"
```

---

## Task 7: Build dashboard invitation routes

**Files:**
- Create: `dashboard/server/routes/bots/invitationRoutes.ts`

This route file talks to the **Postgres bot DB** (via the bot's own DB module re-exported in the dashboard, or via direct `pg` queries — match the existing pattern). First check how other per-bot routes query the bot DB:

```bash
grep -rn "pg\.Pool\|require.*pg\|from 'pg'" /Users/sebastiankuprat/GitHub/AnonLobby/dashboard/server --include="*.ts" | head -5
grep -rln "warnings\|moderation_logs" /Users/sebastiankuprat/GitHub/AnonLobby/dashboard/server/routes --include="*.ts" | head
```

Use whichever pattern existing per-bot routes use to query the bot's Postgres database (likely a connection-string read from the bot record + a per-request `Pool`).

- [ ] **Step 1: Create the route file**

Create [dashboard/server/routes/bots/invitationRoutes.ts](dashboard/server/routes/bots/invitationRoutes.ts):

```ts
/**
 * Invitation routes — admin invitation management for a single bot.
 * Mounted under /api/bots/:botId/invitations.
 */

import { Router, Request, Response } from 'express';
import { requireAdmin } from '../../middleware/auth.js';
import { BotModel } from '../../db/models.js';
import { Pool } from 'pg';
import crypto from 'crypto';
import { sendBotMessage } from '../../services/botMessenger.js';

const router = Router({ mergeParams: true });

/**
 * Open a connection to a bot's Postgres database. Uses the bot's
 * `databaseUrl` field (the same value the bot process uses).
 * Match this to whatever helper existing per-bot routes use; if there's a
 * shared pool helper, replace this with that helper's import.
 */
async function getBotPool(botId: string): Promise<Pool | null> {
  const bot = await BotModel.findById(botId).lean();
  if (!bot?.databaseUrl) return null;
  return new Pool({ connectionString: bot.databaseUrl, max: 2 });
}

function buildInviteLink(botUsername: string | undefined, code: string): string {
  if (!botUsername) return `(Code: ${code})`;
  return `https://t.me/${botUsername}?start=invite_${code}`;
}

function generateInviteCode(): string {
  return crypto.randomBytes(12).toString('base64url').substring(0, 16);
}

/**
 * GET /api/bots/:botId/invitations
 * Query params: status, recommender_id, page (default 1), limit (default 25)
 */
router.get('/', requireAdmin, async (req: Request, res: Response) => {
  const { botId } = req.params;
  const status = (req.query.status as string) || undefined;
  const recommenderId = req.query.recommender_id ? parseInt(req.query.recommender_id as string) : undefined;
  const page = Math.max(1, parseInt((req.query.page as string) || '1'));
  const limit = Math.max(1, Math.min(100, parseInt((req.query.limit as string) || '25')));
  const offset = (page - 1) * limit;

  const pool = await getBotPool(botId);
  if (!pool) {
    res.status(404).json({ error: 'bot_not_found' });
    return;
  }
  try {
    const where: string[] = [];
    const params: any[] = [];
    if (status) {
      params.push(status);
      where.push(`i.status = $${params.length}`);
    }
    if (recommenderId !== undefined) {
      params.push(recommenderId);
      where.push(`i.recommender_user_id = $${params.length}`);
    }
    const whereClause = where.length ? `WHERE ${where.join(' AND ')}` : '';

    params.push(limit, offset);
    const sql = `
      SELECT i.*,
             ru.alias  AS recommender_alias,
             ru.reputation AS recommender_reputation,
             uu.alias  AS used_by_alias
      FROM invitations i
      LEFT JOIN users ru ON ru.id = i.recommender_user_id
      LEFT JOIN users uu ON uu.id = i.used_by_user_id
      ${whereClause}
      ORDER BY i.created_at DESC
      LIMIT $${params.length - 1} OFFSET $${params.length}
    `;
    const rows = await pool.query(sql, params);

    const countSql = `SELECT COUNT(*)::int AS total FROM invitations i ${whereClause}`;
    const countParams = params.slice(0, params.length - 2);
    const totalRes = await pool.query(countSql, countParams);

    res.json({
      invitations: rows.rows,
      total: totalRes.rows[0].total,
      page,
      limit,
    });
  } catch (e: any) {
    res.status(500).json({ error: 'query_failed', detail: e?.message });
  } finally {
    await pool.end();
  }
});

/**
 * GET /api/bots/:botId/invitations/stats
 */
router.get('/stats', requireAdmin, async (req: Request, res: Response) => {
  const { botId } = req.params;
  const pool = await getBotPool(botId);
  if (!pool) {
    res.status(404).json({ error: 'bot_not_found' });
    return;
  }
  try {
    const counts = await pool.query(
      `SELECT status, COUNT(*)::int AS n FROM invitations GROUP BY status`
    );
    const strikes = await pool.query(
      `SELECT COUNT(*)::int AS total FROM invitation_strikes`
    );
    const topInviters = await pool.query(
      `SELECT u.id, u.alias, COUNT(*)::int AS used_count
       FROM invitations i JOIN users u ON u.id = i.recommender_user_id
       WHERE i.status = 'used'
       GROUP BY u.id, u.alias
       ORDER BY used_count DESC
       LIMIT 5`
    );
    res.json({
      byStatus: Object.fromEntries(counts.rows.map((r) => [r.status, r.n])),
      strikesTotal: strikes.rows[0].total,
      topInviters: topInviters.rows,
    });
  } catch (e: any) {
    res.status(500).json({ error: 'query_failed', detail: e?.message });
  } finally {
    await pool.end();
  }
});

/**
 * POST /api/bots/:botId/invitations
 * Body: { reason?: string, expiry_hours?: number }
 * Admin-direct creation. Sets recommender_user_id = admin's bot-side user id.
 * The admin's bot-side id is resolved by Telegram ID lookup.
 */
router.post('/', requireAdmin, async (req: Request, res: Response) => {
  const { botId } = req.params;
  const reason = typeof req.body?.reason === 'string' ? req.body.reason : null;
  const expiryHours = Math.max(1, Math.min(8760, Number(req.body?.expiry_hours) || 168));

  const adminTelegramId = req.dashboardUser?.telegramId;
  if (!adminTelegramId) {
    res.status(401).json({ error: 'no_admin_identity' });
    return;
  }

  const pool = await getBotPool(botId);
  if (!pool) {
    res.status(404).json({ error: 'bot_not_found' });
    return;
  }
  try {
    const userRow = await pool.query(
      `SELECT id FROM users WHERE telegram_id = $1`,
      [adminTelegramId]
    );
    if (userRow.rows.length === 0) {
      res.status(400).json({ error: 'admin_not_in_bot_users' });
      return;
    }
    const adminUserId = userRow.rows[0].id;

    const code = generateInviteCode();
    const inserted = await pool.query(
      `INSERT INTO invitations (recommender_user_id, reason, invite_code, status, expires_at, reviewed_by_user_id, reviewed_at)
       VALUES ($1, $2, $3, 'approved', NOW() + INTERVAL '1 hour' * $4, $1, NOW())
       RETURNING *`,
      [adminUserId, reason, code, expiryHours]
    );
    const invitation = inserted.rows[0];

    const bot = await BotModel.findById(botId).lean();
    const link = buildInviteLink(bot?.telegramBotUsername, invitation.invite_code);

    res.status(201).json({ invitation, link });
  } catch (e: any) {
    res.status(500).json({ error: 'insert_failed', detail: e?.message });
  } finally {
    await pool.end();
  }
});

/**
 * POST /api/bots/:botId/invitations/:id/approve
 */
router.post('/:id/approve', requireAdmin, async (req: Request, res: Response) => {
  const { botId, id } = req.params;
  const invitationId = parseInt(id);
  const adminTelegramId = req.dashboardUser?.telegramId;

  const pool = await getBotPool(botId);
  if (!pool) {
    res.status(404).json({ error: 'bot_not_found' });
    return;
  }

  try {
    const adminRow = await pool.query(`SELECT id FROM users WHERE telegram_id = $1`, [adminTelegramId]);
    const adminUserId = adminRow.rows[0]?.id ?? null;

    const result = await pool.query(
      `UPDATE invitations
       SET status = 'approved',
           reviewed_by_user_id = $2,
           reviewed_at = NOW(),
           updated_at = NOW()
       WHERE id = $1 AND status = 'pending_review'
       RETURNING *`,
      [invitationId, adminUserId]
    );
    if (result.rows.length === 0) {
      res.status(409).json({ error: 'already_processed_or_not_found' });
      return;
    }
    const invitation = result.rows[0];

    const bot = await BotModel.findById(botId).lean();
    const link = buildInviteLink(bot?.telegramBotUsername, invitation.invite_code);

    // DM the recommender with the link.
    const recommenderRow = await pool.query(
      `SELECT telegram_id FROM users WHERE id = $1`,
      [invitation.recommender_user_id]
    );
    const recommenderTelegramId = recommenderRow.rows[0]?.telegram_id;

    let notified = false;
    let notifyError: string | undefined;
    if (recommenderTelegramId) {
      const text =
        `🎟 <b>Invite Approved!</b>\n\n` +
        `Your recommendation has been approved.\n\n` +
        `📎 <b>Invite Link:</b>\n${link}\n\n` +
        `⏳ This link expires on ${new Date(invitation.expires_at).toLocaleString()}\n` +
        `⚠️ This link can only be used once.`;
      const send = await sendBotMessage(botId, recommenderTelegramId, text, { parse_mode: 'HTML' });
      notified = send.ok;
      notifyError = send.ok ? undefined : send.error;
    }

    res.json({ approved: true, invitation, link, recommenderNotified: notified, notifyError });
  } catch (e: any) {
    res.status(500).json({ error: 'approve_failed', detail: e?.message });
  } finally {
    await pool.end();
  }
});

/**
 * POST /api/bots/:botId/invitations/:id/reject
 */
router.post('/:id/reject', requireAdmin, async (req: Request, res: Response) => {
  const { botId, id } = req.params;
  const invitationId = parseInt(id);
  const adminTelegramId = req.dashboardUser?.telegramId;

  const pool = await getBotPool(botId);
  if (!pool) {
    res.status(404).json({ error: 'bot_not_found' });
    return;
  }
  try {
    const adminRow = await pool.query(`SELECT id FROM users WHERE telegram_id = $1`, [adminTelegramId]);
    const adminUserId = adminRow.rows[0]?.id ?? null;

    const result = await pool.query(
      `UPDATE invitations
       SET status = 'rejected', reviewed_by_user_id = $2, reviewed_at = NOW(), updated_at = NOW()
       WHERE id = $1 AND status = 'pending_review'
       RETURNING *`,
      [invitationId, adminUserId]
    );
    if (result.rows.length === 0) {
      res.status(409).json({ error: 'already_processed_or_not_found' });
      return;
    }
    res.json({ rejected: true, invitation: result.rows[0] });
  } catch (e: any) {
    res.status(500).json({ error: 'reject_failed', detail: e?.message });
  } finally {
    await pool.end();
  }
});

/**
 * POST /api/bots/:botId/invitations/:id/revoke
 */
router.post('/:id/revoke', requireAdmin, async (req: Request, res: Response) => {
  const { botId, id } = req.params;
  const invitationId = parseInt(id);
  const adminTelegramId = req.dashboardUser?.telegramId;

  const pool = await getBotPool(botId);
  if (!pool) {
    res.status(404).json({ error: 'bot_not_found' });
    return;
  }
  try {
    const adminRow = await pool.query(`SELECT id FROM users WHERE telegram_id = $1`, [adminTelegramId]);
    const adminUserId = adminRow.rows[0]?.id ?? null;

    const result = await pool.query(
      `UPDATE invitations
       SET status = 'cancelled', reviewed_by_user_id = $2, updated_at = NOW()
       WHERE id = $1 AND status = 'approved'
       RETURNING *`,
      [invitationId, adminUserId]
    );
    if (result.rows.length === 0) {
      res.status(409).json({ error: 'not_approved_or_not_found' });
      return;
    }
    res.json({ revoked: true, invitation: result.rows[0] });
  } catch (e: any) {
    res.status(500).json({ error: 'revoke_failed', detail: e?.message });
  } finally {
    await pool.end();
  }
});

/**
 * GET /api/bots/:botId/invitations/strikes/:userId
 */
router.get('/strikes/:userId', requireAdmin, async (req: Request, res: Response) => {
  const { botId, userId } = req.params;
  const pool = await getBotPool(botId);
  if (!pool) {
    res.status(404).json({ error: 'bot_not_found' });
    return;
  }
  try {
    const strikes = await pool.query(
      `SELECT s.*, w.reason AS warning_reason
       FROM invitation_strikes s
       LEFT JOIN warnings w ON w.id = s.warning_id
       WHERE s.inviter_user_id = $1
       ORDER BY s.created_at DESC`,
      [parseInt(userId)]
    );
    res.json({ strikes: strikes.rows });
  } catch (e: any) {
    res.status(500).json({ error: 'query_failed', detail: e?.message });
  } finally {
    await pool.end();
  }
});

/**
 * POST /api/bots/:botId/invitations/strikes/:userId/reset
 */
router.post('/strikes/:userId/reset', requireAdmin, async (req: Request, res: Response) => {
  const { botId, userId } = req.params;
  const pool = await getBotPool(botId);
  if (!pool) {
    res.status(404).json({ error: 'bot_not_found' });
    return;
  }
  try {
    const del = await pool.query(
      `DELETE FROM invitation_strikes WHERE inviter_user_id = $1`,
      [parseInt(userId)]
    );
    await pool.query(`UPDATE users SET invite_banned = FALSE WHERE id = $1`, [parseInt(userId)]);
    res.json({ deleted: del.rowCount });
  } catch (e: any) {
    res.status(500).json({ error: 'reset_failed', detail: e?.message });
  } finally {
    await pool.end();
  }
});

export default router;
```

If `BotModel`'s field names differ from `botTokenEncrypted`, `databaseUrl`, or `telegramBotUsername`, adjust to match. Confirm with:

```bash
grep -n "databaseUrl\|telegramBotUsername\|botTokenEncrypted" /Users/sebastiankuprat/GitHub/AnonLobby/dashboard/server/db/models.ts | head
```

- [ ] **Step 2: Verify TypeScript compiles**

Run: `cd /Users/sebastiankuprat/GitHub/AnonLobby/dashboard && npx tsc --noEmit`
Expected: No errors.

- [ ] **Step 3: Commit**

```bash
git add dashboard/server/routes/bots/invitationRoutes.ts
git commit -m "feat(dashboard): add invitation management routes"
```

---

## Task 8: Mount invitation routes

**Files:**
- Modify: `dashboard/server/routes/bots/index.ts`

- [ ] **Step 1: Add the import and mount**

Open [dashboard/server/routes/bots/index.ts](dashboard/server/routes/bots/index.ts). After the existing `import migrationRoutes from ...` line, add:

```ts
import invitationRoutes from './invitationRoutes.js';
```

Then after line 41 (`router.use('/', migrationRoutes);`), add:

```ts
router.use('/:botId/invitations', invitationRoutes);
```

- [ ] **Step 2: Verify TypeScript compiles and the route is mounted**

Run: `cd /Users/sebastiankuprat/GitHub/AnonLobby/dashboard && npx tsc --noEmit`
Expected: No errors.

If a dev server is running, hit `GET /api/bots/<a-bot-id>/invitations` with admin auth and verify a 200 with `{ invitations: [], total: 0, ... }` (or matching data).

- [ ] **Step 3: Commit**

```bash
git add dashboard/server/routes/bots/index.ts
git commit -m "feat(dashboard): mount invitation routes under bots router"
```

---

## Task 9: Add invitation API client methods

**Files:**
- Modify: `dashboard/src/api/botClient.ts`

- [ ] **Step 1: Append API methods**

At the bottom of [dashboard/src/api/botClient.ts](dashboard/src/api/botClient.ts), add (matching the file's existing style — `api.get`, `api.post`, etc., with `data` destructuring):

```ts
// === Invitations ===

export interface DashboardInvitation {
  id: number;
  recommender_user_id: number;
  recommender_alias: string | null;
  recommender_reputation: number | null;
  reason: string | null;
  invite_code: string;
  status: 'pending_review' | 'approved' | 'rejected' | 'used' | 'expired' | 'cancelled';
  used_by_user_id: number | null;
  used_by_alias: string | null;
  used_at: string | null;
  expires_at: string;
  created_at: string;
  reviewed_by_user_id: number | null;
  reviewed_at: string | null;
}

export interface InvitationsListResponse {
  invitations: DashboardInvitation[];
  total: number;
  page: number;
  limit: number;
}

export interface InvitationStats {
  byStatus: Record<string, number>;
  strikesTotal: number;
  topInviters: Array<{ id: number; alias: string; used_count: number }>;
}

export async function listInvitations(
  botId: string,
  params: { status?: string; recommender_id?: number; page?: number; limit?: number } = {}
): Promise<InvitationsListResponse> {
  const { data } = await api.get(`/bots/${botId}/invitations`, { params });
  return data;
}

export async function getInvitationStats(botId: string): Promise<InvitationStats> {
  const { data } = await api.get(`/bots/${botId}/invitations/stats`);
  return data;
}

export async function createDirectInvitation(
  botId: string,
  body: { reason?: string; expiry_hours?: number }
): Promise<{ invitation: DashboardInvitation; link: string }> {
  const { data } = await api.post(`/bots/${botId}/invitations`, body);
  return data;
}

export async function approveInvitation(
  botId: string,
  invitationId: number
): Promise<{ approved: boolean; invitation: DashboardInvitation; link: string; recommenderNotified: boolean; notifyError?: string }> {
  const { data } = await api.post(`/bots/${botId}/invitations/${invitationId}/approve`);
  return data;
}

export async function rejectInvitation(
  botId: string,
  invitationId: number
): Promise<{ rejected: boolean; invitation: DashboardInvitation }> {
  const { data } = await api.post(`/bots/${botId}/invitations/${invitationId}/reject`);
  return data;
}

export async function revokeInvitation(
  botId: string,
  invitationId: number
): Promise<{ revoked: boolean; invitation: DashboardInvitation }> {
  const { data } = await api.post(`/bots/${botId}/invitations/${invitationId}/revoke`);
  return data;
}

export async function getUserStrikes(
  botId: string,
  userId: number
): Promise<{ strikes: any[] }> {
  const { data } = await api.get(`/bots/${botId}/invitations/strikes/${userId}`);
  return data;
}

export async function resetUserStrikes(
  botId: string,
  userId: number
): Promise<{ deleted: number }> {
  const { data } = await api.post(`/bots/${botId}/invitations/strikes/${userId}/reset`);
  return data;
}
```

- [ ] **Step 2: Verify TypeScript compiles**

Run: `cd /Users/sebastiankuprat/GitHub/AnonLobby/dashboard && npx tsc --noEmit`
Expected: No errors.

- [ ] **Step 3: Commit**

```bash
git add dashboard/src/api/botClient.ts
git commit -m "feat(dashboard): add invitation API client methods"
```

---

## Task 10: Build `InvitationsPage`

**Files:**
- Create: `dashboard/src/pages/InvitationsPage.tsx`

This page targets a single bot identified by the URL param `botId` (consistent with the rest of the per-bot pages — confirm by checking [UsersPage.tsx](dashboard/src/pages/UsersPage.tsx) for how it reads the bot id from context/router).

- [ ] **Step 1: Create the page**

Create [dashboard/src/pages/InvitationsPage.tsx](dashboard/src/pages/InvitationsPage.tsx):

```tsx
import { useState, useEffect, useCallback } from 'react';
import { useParams } from 'react-router-dom';
import {
  listInvitations,
  getInvitationStats,
  createDirectInvitation,
  approveInvitation,
  rejectInvitation,
  revokeInvitation,
  DashboardInvitation,
  InvitationStats,
} from '../api/botClient';
import { StatCard } from '../components/StatCard';

type StatusFilter = '' | DashboardInvitation['status'];

export default function InvitationsPage() {
  const { botId = '' } = useParams<{ botId: string }>();
  const [stats, setStats] = useState<InvitationStats | null>(null);
  const [rows, setRows] = useState<DashboardInvitation[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('');
  const [loading, setLoading] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);
  const [createReason, setCreateReason] = useState('');
  const [createExpiryHours, setCreateExpiryHours] = useState<number>(168);
  const [createdLink, setCreatedLink] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!botId) return;
    setLoading(true);
    try {
      const [statsRes, listRes] = await Promise.all([
        getInvitationStats(botId),
        listInvitations(botId, { status: statusFilter || undefined, page, limit: 25 }),
      ]);
      setStats(statsRes);
      setRows(listRes.invitations);
      setTotal(listRes.total);
    } finally {
      setLoading(false);
    }
  }, [botId, statusFilter, page]);

  useEffect(() => {
    load();
  }, [load]);

  function showToast(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(null), 4000);
  }

  async function onApprove(id: number) {
    const res = await approveInvitation(botId, id);
    if (res.recommenderNotified) {
      showToast(`#${id} approved — link DM'd to recommender`);
    } else {
      showToast(`#${id} approved, but couldn't reach recommender (${res.notifyError ?? 'unknown'}). Link: ${res.link}`);
    }
    load();
  }

  async function onReject(id: number) {
    await rejectInvitation(botId, id);
    showToast(`#${id} rejected`);
    load();
  }

  async function onRevoke(id: number) {
    if (!confirm(`Revoke invitation #${id}? The link will stop working.`)) return;
    await revokeInvitation(botId, id);
    showToast(`#${id} revoked`);
    load();
  }

  async function onCreate() {
    const res = await createDirectInvitation(botId, {
      reason: createReason.trim() || undefined,
      expiry_hours: createExpiryHours,
    });
    setCreatedLink(res.link);
    showToast('Direct invite created');
    load();
  }

  return (
    <div className="invitations-page">
      <h1>Invitations</h1>

      {stats && (
        <div className="stats-row">
          <StatCard label="Pending Review" value={stats.byStatus.pending_review || 0} onClick={() => { setStatusFilter('pending_review'); setPage(1); }} />
          <StatCard label="Active Links" value={stats.byStatus.approved || 0} onClick={() => { setStatusFilter('approved'); setPage(1); }} />
          <StatCard label="Used" value={stats.byStatus.used || 0} onClick={() => { setStatusFilter('used'); setPage(1); }} />
          <StatCard label="Expired" value={stats.byStatus.expired || 0} onClick={() => { setStatusFilter('expired'); setPage(1); }} />
          <StatCard label="Strikes Issued" value={stats.strikesTotal} />
        </div>
      )}

      <div className="action-bar">
        <button onClick={() => setCreateOpen(true)}>+ Create Direct Invite</button>
        <select value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value as StatusFilter); setPage(1); }}>
          <option value="">All statuses</option>
          <option value="pending_review">Pending review</option>
          <option value="approved">Approved (active)</option>
          <option value="used">Used</option>
          <option value="rejected">Rejected</option>
          <option value="expired">Expired</option>
          <option value="cancelled">Cancelled</option>
        </select>
      </div>

      {loading ? (
        <p>Loading…</p>
      ) : (
        <table className="invitations-table">
          <thead>
            <tr>
              <th>#</th>
              <th>Recommender</th>
              <th>Reason</th>
              <th>Status</th>
              <th>Code</th>
              <th>Expires</th>
              <th>Used by</th>
              <th>Created</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>{r.id}</td>
                <td>{r.recommender_alias ?? `ID:${r.recommender_user_id}`}</td>
                <td>{r.reason ?? '—'}</td>
                <td><span className={`status status-${r.status}`}>{r.status}</span></td>
                <td><code>{r.invite_code}</code></td>
                <td>{new Date(r.expires_at).toLocaleString()}</td>
                <td>{r.used_by_alias ?? (r.used_by_user_id ? `ID:${r.used_by_user_id}` : '—')}</td>
                <td>{new Date(r.created_at).toLocaleString()}</td>
                <td>
                  {r.status === 'pending_review' && (
                    <>
                      <button onClick={() => onApprove(r.id)}>Approve</button>
                      <button onClick={() => onReject(r.id)}>Reject</button>
                    </>
                  )}
                  {r.status === 'approved' && (
                    <button onClick={() => onRevoke(r.id)}>Revoke</button>
                  )}
                </td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr><td colSpan={9}>No invitations match the current filter.</td></tr>
            )}
          </tbody>
        </table>
      )}

      <div className="pagination">
        <button disabled={page === 1} onClick={() => setPage(page - 1)}>Prev</button>
        <span>Page {page} of {Math.max(1, Math.ceil(total / 25))}</span>
        <button disabled={page >= Math.ceil(total / 25)} onClick={() => setPage(page + 1)}>Next</button>
      </div>

      {createOpen && (
        <div className="modal-backdrop" onClick={() => { setCreateOpen(false); setCreatedLink(null); }}>
          <div className="modal" onClick={(e) => e.stopPropagation()}>
            <h2>Create Direct Invite</h2>
            {!createdLink ? (
              <>
                <label>Reason (optional)
                  <input type="text" value={createReason} onChange={(e) => setCreateReason(e.target.value)} maxLength={500} />
                </label>
                <label>Expiry (hours)
                  <input type="number" min={1} max={8760} value={createExpiryHours} onChange={(e) => setCreateExpiryHours(parseInt(e.target.value) || 168)} />
                </label>
                <button onClick={onCreate}>Create Link</button>
              </>
            ) : (
              <>
                <p>Invite link:</p>
                <code style={{ wordBreak: 'break-all' }}>{createdLink}</code>
                <button onClick={() => { navigator.clipboard.writeText(createdLink); showToast('Copied to clipboard'); }}>Copy</button>
                <button onClick={() => { setCreateOpen(false); setCreatedLink(null); setCreateReason(''); }}>Done</button>
              </>
            )}
          </div>
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
```

If `StatCard`'s prop API is different (it's at [dashboard/src/components/StatCard.tsx](dashboard/src/components/StatCard.tsx)), adapt the prop names. If `useParams` does not provide `botId` and there's a `useBotContext` hook instead (check [BotsPage.tsx](dashboard/src/pages/BotsPage.tsx)), use that.

- [ ] **Step 2: Verify TypeScript compiles**

Run: `cd /Users/sebastiankuprat/GitHub/AnonLobby/dashboard && npx tsc --noEmit`
Expected: No errors.

- [ ] **Step 3: Commit**

```bash
git add dashboard/src/pages/InvitationsPage.tsx
git commit -m "feat(dashboard): add InvitationsPage"
```

---

## Task 11: Add Invites tab to UserDetailPage

**Files:**
- Modify: `dashboard/src/pages/UserDetailPage.tsx`

This task adds a section listing the user's strikes with a reset button. Open [UserDetailPage.tsx](dashboard/src/pages/UserDetailPage.tsx) and look at how existing sections (e.g., Warnings, Mutes) are laid out.

- [ ] **Step 1: Import the new API methods**

At the top of the file, alongside other `botClient` imports:

```ts
import { getUserStrikes, resetUserStrikes } from '../api/botClient';
```

- [ ] **Step 2: Add a state hook + load effect**

Inside the component, alongside other `useState` calls, add:

```ts
const [strikes, setStrikes] = useState<any[]>([]);
```

And inside whichever effect loads other per-user data, add a call to `getUserStrikes(botId, userId)` and `setStrikes(res.strikes)`. If existing code uses one effect per data type, follow that pattern with a new dedicated effect:

```ts
useEffect(() => {
  if (!botId || !userId) return;
  getUserStrikes(botId, Number(userId)).then((res) => setStrikes(res.strikes));
}, [botId, userId]);
```

- [ ] **Step 3: Add the section to the JSX**

Near the bottom of the component's render output (inside the existing card/tab structure), add:

```tsx
<section className="user-strikes">
  <h3>Invite Strikes</h3>
  {strikes.length === 0 ? (
    <p>No strikes.</p>
  ) : (
    <>
      <ul>
        {strikes.map((s) => (
          <li key={s.id}>
            Warning #{s.warning_id}: {s.warning_reason ?? '—'} — {new Date(s.created_at).toLocaleString()}
          </li>
        ))}
      </ul>
      <button
        onClick={async () => {
          if (!confirm('Reset all invite strikes for this user?')) return;
          await resetUserStrikes(botId, Number(userId));
          setStrikes([]);
        }}
      >
        Reset Strikes
      </button>
    </>
  )}
</section>
```

- [ ] **Step 4: Verify TypeScript compiles**

Run: `cd /Users/sebastiankuprat/GitHub/AnonLobby/dashboard && npx tsc --noEmit`
Expected: No errors.

- [ ] **Step 5: Commit**

```bash
git add dashboard/src/pages/UserDetailPage.tsx
git commit -m "feat(dashboard): add Invite Strikes section to user detail page"
```

---

## Task 12: Register page in router and sidebar

**Files:**
- Modify: `dashboard/src/App.tsx`
- Modify: `dashboard/src/components/NewSidebar.tsx`

- [ ] **Step 1: Register the lazy import**

In [dashboard/src/App.tsx](dashboard/src/App.tsx), alongside the other `lazy` imports (around line 28), add:

```ts
const InvitationsPage = lazy(() => import('./pages/InvitationsPage'));
```

- [ ] **Step 2: Register the route**

Find the `<Route path="/rules" ... />` line (around line 99) in [dashboard/src/App.tsx](dashboard/src/App.tsx). Below it, add a matching route. The path should match the per-bot pattern of the other routes — most existing pages use top-level paths because the `botId` is held in context, so this matches that pattern:

```tsx
<Route path="/invitations" element={<PermissionGuard permission="moderation.view"><InvitationsPage /></PermissionGuard>} />
```

If routes in this app are namespaced under a bot (e.g., `/bot/:botId/...`), match that pattern instead — verify by inspecting the surrounding routes.

- [ ] **Step 3: Add sidebar entry**

In [dashboard/src/components/NewSidebar.tsx](dashboard/src/components/NewSidebar.tsx), find the `moderation` section (around line 58 — the section with Queue, Cases, Blocked Media, etc.). Add a new entry:

```ts
{ to: '/invitations', label: 'Invitations', permission: 'moderation.view' },
```

Then in `deriveSection` (around line 116), add `pathname === '/invitations'` to the `moderation` arm:

```ts
if (pathname === '/moderation' || pathname === '/cases' || pathname === '/blocked-media' || pathname === '/crosspost-protection' || pathname === '/invitations') return 'moderation';
```

- [ ] **Step 4: Verify TypeScript compiles**

Run: `cd /Users/sebastiankuprat/GitHub/AnonLobby/dashboard && npx tsc --noEmit`
Expected: No errors.

- [ ] **Step 5: Commit**

```bash
git add dashboard/src/App.tsx dashboard/src/components/NewSidebar.tsx
git commit -m "feat(dashboard): register InvitationsPage route and sidebar entry"
```

---

## Task 13: Bump version and run manual verification

**Files:**
- Modify: `package.json`

- [ ] **Step 1: Bump version**

Open [package.json](package.json) and change the `version` field to `3.19.0` (minor bump per [CLAUDE.md](CLAUDE.md) versioning policy — new feature, backwards compatible).

- [ ] **Step 2: Run the full manual verification matrix**

This is the verification list from the spec — run each scenario against a local dev environment (PostgreSQL + bot + dashboard).

1. **Member `/invite` with `ADMIN_GROUP_CHAT_ID` set** → Group notification posts. Click ✅ in the group → recommender receives DM with link. _(Regression check.)_
2. **Member `/invite` with `ADMIN_GROUP_CHAT_ID` unset** → User sees `"queued for admin review"` message. Logs show INFO not WARN.
3. **Mod runs `/invites`** → list renders with pending rows. Approve removes the row from the list and DMs the recommender. Pagination works for >5 pending items.
4. **Dashboard "+ Create Direct Invite"** → modal opens, returns link with copy button. New row visible in list with status `approved`. No DM fires.
5. **Dashboard approves a pending row** → recommender receives DM with the link. Row updates to `approved`.
6. **Dashboard approves while bot is unreachable** (kill the bot process or break the token temporarily) → row updates to `approved`, frontend toast says "couldn't reach recommender" with link visible.
7. **Race test:** with `ADMIN_GROUP_CHAT_ID` set, get a pending invite. Click Approve in admin group _and_ in dashboard near-simultaneously. One succeeds; the other gets HTTP 409 / "Already processed."
8. **Revoke**: approve an invite, then revoke it from the dashboard. Try `/start invite_<code>` as a fresh Telegram user → bot replies "no longer valid."
9. **Strike reset**: with a user that has strikes, click Reset Strikes on their user detail page → strike list empties and `users.invite_banned` is set to `FALSE` (verify via DB or by checking the user can `/invite` again).

- [ ] **Step 3: Commit version bump**

```bash
git add package.json
git commit -m "chore: bump version to 3.19.0 for invite system restructure"
```

- [ ] **Step 4: Done**

Plan complete. Cross-bot federation of invitations is intentionally out of scope (deferred per spec).
