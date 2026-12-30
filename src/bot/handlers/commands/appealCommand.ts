// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { Composer, InlineKeyboard } from "grammy";
import type { BotContext } from "../../middleware/auth";
import * as dynamicSettings from "../../../utils/dynamicSettings";
import * as appealService from "../../services/appealService";
import { logger } from "../../../utils/logger";
import { escapeHtml } from "../../../utils/telegram";

const MAX_REASON_LENGTH = 500;

/**
 * /appeal command handler — accessible to permanently-banned users only
 * (the bypass lives in checkBannedMiddleware). Validates eligibility via
 * appealService.getEligibility, creates the appeal row, and posts an
 * inline keyboard to the admin group's appeals topic for triage.
 */
export async function handleAppealCommand(ctx: BotContext): Promise<void> {
  if (!ctx.dbUser) return;

  if (!dynamicSettings.getAppealEnabled()) {
    await ctx.reply("Appeals are not available.");
    return;
  }

  const cooldownHours = dynamicSettings.getAppealCooldownHours();
  const text =
    ctx.message && "text" in ctx.message && typeof ctx.message.text === "string"
      ? ctx.message.text
      : "";
  const reasonRaw = text.replace(/^\/appeal(@\w+)?\s*/i, "").trim();

  if (reasonRaw.length === 0) {
    await ctx.reply(
      "Usage: /appeal <reason>\n\nExplain briefly why you should be unbanned (max 500 chars)."
    );
    return;
  }
  if (reasonRaw.length > MAX_REASON_LENGTH) {
    await ctx.reply(
      `Your reason is too long (${reasonRaw.length}/${MAX_REASON_LENGTH} chars).`
    );
    return;
  }

  const eligibility = await appealService.getEligibility(
    ctx.dbUser.id,
    cooldownHours
  );
  if (eligibility.allowed === false) {
    switch (eligibility.reason) {
      case "not_perm_banned":
        await ctx.reply("You don't have an active permanent ban to appeal.");
        return;
      case "already_pending":
        await ctx.reply(
          "You already have a pending appeal. Please wait for a decision."
        );
        return;
      case "cooldown":
        await ctx.reply(
          `Please wait ${eligibility.cooldownRemainingHours} more hour(s) before submitting another appeal.`
        );
        return;
      case "feature_disabled":
        await ctx.reply("Appeals are not available.");
        return;
    }
  }

  const appeal = await appealService.createAppeal(ctx.dbUser.id, reasonRaw);

  // Fan out to admin group
  const adminChatId = dynamicSettings.getAdminGroupChatId();
  const appealsTopicId = dynamicSettings.getAppealsTopicId();
  if (adminChatId) {
    const adminMsg =
      `📢 <b>Appeal #${appeal.id}</b>\n` +
      `User ID: <code>${ctx.dbUser.id}</code>\n` +
      `Telegram: <a href="tg://user?id=${ctx.from?.id}">user</a>\n\n` +
      `<b>Appeal:</b>\n${escapeHtml(reasonRaw)}`;

    const keyboard = new InlineKeyboard()
      .text("✅ Approve", `appeal:approve:${appeal.id}`)
      .text("❌ Reject", `appeal:reject:${appeal.id}`);

    const opts: {
      parse_mode: "HTML";
      reply_markup: InlineKeyboard;
      message_thread_id?: number;
    } = { parse_mode: "HTML", reply_markup: keyboard };

    if (appealsTopicId) {
      const parsed = parseInt(appealsTopicId, 10);
      if (Number.isFinite(parsed)) opts.message_thread_id = parsed;
    }
    try {
      await ctx.api.sendMessage(adminChatId, adminMsg, opts);
    } catch (err) {
      logger.error("[appealCommand] Failed to post to admin group", { error: err });
    }
  } else {
    logger.warn(
      "[appealCommand] admin_group_chat_id is not configured; appeal created but not posted"
    );
  }

  await ctx.reply("Your appeal has been submitted. You'll be notified of the decision.");
}

export const appealCommand = new Composer<BotContext>();
appealCommand.command("appeal", handleAppealCommand);
