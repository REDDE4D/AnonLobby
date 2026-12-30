// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { Composer } from "grammy";
import { BotContext } from "../../../middleware/auth";
import { createAdminInvitation } from "../../../services/invitationService";
import { logger } from "../../../../utils/logger";

export const createInviteCommandHandler = new Composer<BotContext>();

/**
 * /createinvite [count] [reason...]
 *
 * Admin-only. Creates an already-approved invite link with a configurable
 * usage cap. Defaults: count=1, reason=null. Bypasses the recommender
 * review queue and the per-user pending-invite quota.
 */
createInviteCommandHandler.command("createinvite", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await ctx.reply("❌ This command is only available to administrators.");
    return;
  }

  const tail = (ctx.message?.text ?? "").split(/\s+/).slice(1);
  let count = 1;
  let reasonParts = tail;

  if (tail.length > 0) {
    const maybe = parseInt(tail[0], 10);
    if (!Number.isNaN(maybe) && String(maybe) === tail[0]) {
      count = maybe;
      reasonParts = tail.slice(1);
    }
  }

  if (!Number.isInteger(count) || count < 1) {
    await ctx.reply(
      "❌ <b>Invalid count</b>\n\n" +
        "<b>Usage:</b> <code>/createinvite [count] [reason]</code>\n" +
        "<b>Examples:</b>\n" +
        "<code>/createinvite</code> — single-use\n" +
        "<code>/createinvite 5</code> — five uses\n" +
        "<code>/createinvite 3 Discord raid night</code>",
      { parse_mode: "HTML" }
    );
    return;
  }

  const reason = reasonParts.join(" ").trim() || null;

  const result = await createAdminInvitation(user.id, reason, count);
  if (!result.success || !result.invitation) {
    await ctx.reply(`❌ ${result.error ?? "Failed to create invitation."}`);
    return;
  }

  let link = `(Code: ${result.invitation.invite_code})`;
  try {
    const me = await ctx.api.getMe();
    link = `https://t.me/${me.username}?start=invite_${result.invitation.invite_code}`;
  } catch (error) {
    logger.error("Failed to get bot username for invite link", { error });
  }

  const expires = new Date(result.invitation.expires_at).toLocaleString();
  const usesCopy =
    count === 1
      ? "⚠️ This link can only be used once."
      : `⚠️ This link can be used by up to ${count} people.`;

  await ctx.reply(
    `🎟 <b>Invite link created</b>\n\n` +
      `📎 <b>Link:</b>\n${link}\n\n` +
      `⏳ Expires: ${expires}\n` +
      `${usesCopy}`,
    { parse_mode: "HTML" }
  );
});
