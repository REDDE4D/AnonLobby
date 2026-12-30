// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import type { BotContext } from "../../middleware/auth";
import * as appealService from "../../services/appealService";
import { queryOne } from "../../../db";
import { logger } from "../../../utils/logger";
import { getDashboardBot } from "../../../api/index";

interface PendingReject {
  appealId: number;
  startedAt: number;
}

const sessions: Map<number, PendingReject> = new Map();
const SESSION_TTL_MS = 5 * 60 * 1000;

export function startAppealRejectSession(
  adminTelegramId: number,
  appealId: number
): void {
  sessions.set(adminTelegramId, { appealId, startedAt: Date.now() });
}

export function hasPendingAppealRejectSession(
  adminTelegramId: number
): boolean {
  const s = sessions.get(adminTelegramId);
  if (!s) return false;
  if (Date.now() - s.startedAt > SESSION_TTL_MS) {
    sessions.delete(adminTelegramId);
    return false;
  }
  return true;
}

/**
 * Capture the admin's free-text rejection reason.
 * Returns true if the message was consumed (handled or rejected with feedback);
 * false if there was no active session for this admin.
 */
export async function handleAppealRejectInput(
  ctx: BotContext
): Promise<boolean> {
  const adminTelegramId = ctx.from?.id;
  if (!adminTelegramId) return false;
  const session = sessions.get(adminTelegramId);
  if (!session) return false;

  if (Date.now() - session.startedAt > SESSION_TTL_MS) {
    sessions.delete(adminTelegramId);
    await ctx.reply("Rejection input timed out. Click Reject again to retry.");
    return true;
  }

  const text =
    ctx.message && "text" in ctx.message && typeof ctx.message.text === "string"
      ? ctx.message.text.trim()
      : "";
  if (text.length === 0) {
    await ctx.reply("Reason cannot be empty. Try again.");
    return true;
  }
  if (text.length > 500) {
    await ctx.reply(`Reason too long (${text.length}/500 chars). Try again.`);
    return true;
  }

  sessions.delete(adminTelegramId);

  try {
    const row = await appealService.reject(
      session.appealId,
      adminTelegramId,
      text
    );
    await ctx.reply(`Appeal #${session.appealId} rejected.`);

    // DM the appellant. We use the dashboard-bot singleton because ctx.api
    // is the same Bot instance, but going through getDashboardBot keeps the
    // single accessor pattern (matches unbanUser).
    const userRow = await queryOne<{ telegram_id: number }>(
      "SELECT telegram_id FROM users WHERE id = $1",
      [row.user_id]
    );
    if (userRow) {
      try {
        const bot = getDashboardBot();
        if (bot) {
          await bot.api.sendMessage(
            userRow.telegram_id,
            `Your appeal was rejected: ${text}`
          );
        } else {
          await ctx.api.sendMessage(
            userRow.telegram_id,
            `Your appeal was rejected: ${text}`
          );
        }
      } catch (err) {
        logger.warn(`[appealReject] Could not DM user ${userRow.telegram_id}`, {
          error: err,
        });
      }
    }
  } catch (err: any) {
    logger.error("[appealReject] Failed", {
      error: err?.message ?? err,
      appealId: session.appealId,
    });
    await ctx.reply(err?.message ?? "Rejection failed.");
  }
  return true;
}
