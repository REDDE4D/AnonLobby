// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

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

export const inviteCallbacks = new Composer<BotContext>();

/**
 * Handle invite approval callback
 * Format: invite_approve:<invitationId>
 */
inviteCallbacks.callbackQuery(/^invite_approve:(\d+)$/, async (ctx) => {
  const invitationId = parseInt(ctx.match[1]);
  const user = ctx.dbUser!;

  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "Unauthorized");
    return;
  }

  const invitation = await approveInvitation(invitationId, user.id);
  if (!invitation) {
    await safeAnswerCallback(ctx, "Already processed or not found");
    return;
  }

  const recommender = await getUserById(invitation.recommender_user_id);
  const recommenderAlias = recommender?.alias || "Unknown";
  const recommenderRank = getRankEmoji(recommender?.reputation || 0);

  // Build invite link
  let inviteLink = "";
  try {
    const botInfo = await ctx.api.getMe();
    inviteLink = `https://t.me/${botInfo.username}?start=invite_${invitation.invite_code}`;
  } catch (error) {
    logger.error("Failed to get bot username for invite link", { error });
    inviteLink = `(Code: ${invitation.invite_code})`;
  }

  const reviewerAlias = user.alias || `ID:${user.telegram_id}`;

  // Update admin message
  await safeEditMessageText(
    ctx,
    `✅ <b>Invite Approved</b>\n\n` +
      `<b>Recommended by:</b> ${recommenderRank} ${escapeHtml(recommenderAlias)}\n` +
      `<b>Approved by:</b> ${escapeHtml(reviewerAlias)}\n` +
      `<b>Code:</b> <code>${invitation.invite_code}</code>\n` +
      `<b>Expires:</b> ${new Date(invitation.expires_at).toLocaleString()}\n\n` +
      `<b>Invitation ID:</b> <code>#${invitation.id}</code>`,
    { parse_mode: "HTML" }
  );

  // Notify the recommender with the invite link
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
        recommenderId: recommender.id,
      });
    }
  }

  await safeAnswerCallback(ctx, "Invite approved");
});

/**
 * Handle invite rejection callback
 * Format: invite_reject:<invitationId>
 */
inviteCallbacks.callbackQuery(/^invite_reject:(\d+)$/, async (ctx) => {
  const invitationId = parseInt(ctx.match[1]);
  const user = ctx.dbUser!;

  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "Unauthorized");
    return;
  }

  const invitation = await rejectInvitation(invitationId, user.id);
  if (!invitation) {
    await safeAnswerCallback(ctx, "Already processed or not found");
    return;
  }

  const recommender = await getUserById(invitation.recommender_user_id);
  const recommenderAlias = recommender?.alias || "Unknown";
  const recommenderRank = getRankEmoji(recommender?.reputation || 0);
  const reviewerAlias = user.alias || `ID:${user.telegram_id}`;

  // Update admin message
  await safeEditMessageText(
    ctx,
    `❌ <b>Invite Rejected</b>\n\n` +
      `<b>Recommended by:</b> ${recommenderRank} ${escapeHtml(recommenderAlias)}\n` +
      `<b>Rejected by:</b> ${escapeHtml(reviewerAlias)}\n\n` +
      `<b>Invitation ID:</b> <code>#${invitation.id}</code>`,
    { parse_mode: "HTML" }
  );

  // Notify the recommender
  if (recommender) {
    try {
      await ctx.api.sendMessage(
        recommender.telegram_id,
        `❌ <b>Invite Rejected</b>\n\n` +
          `Your recommendation was not approved by the admin team.\n\n` +
          `<i>You can submit new recommendations at any time.</i>`,
        { parse_mode: "HTML" }
      );
    } catch (error) {
      logger.error("Failed to notify recommender about rejected invite", {
        error,
        recommenderId: recommender?.id,
      });
    }
  }

  await safeAnswerCallback(ctx, "Invite rejected");
});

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
      keyboard.text("Previous", `invites_page:${safePage - 1}`);
    }
    if (safePage < totalPages - 1) {
      keyboard.text("Next", `invites_page:${safePage + 1}`);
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
