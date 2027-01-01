// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { Composer } from "grammy";
import { BotContext } from "../../../middleware/auth";
import { hasModerationPermission } from "../../callbacks/shared/helpers";
import { buildInvitesListMessage } from "../../callbacks/admin/inviteCallbacks";

export const invitesCommandHandler = new Composer<BotContext>();

/**
 * /invites — paginated list of pending-review invitations with inline approve/reject.
 * Mods + admins only.
 */
invitesCommandHandler.command("invites", showInvites);
invitesCommandHandler.callbackQuery("admin_menu:invites", async (ctx) => {
  await ctx.answerCallbackQuery();
  await showInvites(ctx);
});

async function showInvites(ctx: BotContext) {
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
}
