import { Composer } from "telegraf";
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
} from "../../../services/invitationService";

export const inviteCallbacks = new Composer<BotContext>();

/**
 * Handle invite approval callback
 * Format: invite_approve:<invitationId>
 */
inviteCallbacks.action(/^invite_approve:(\d+)$/, async (ctx) => {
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
    const botInfo = await ctx.telegram.getMe();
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
      await ctx.telegram.sendMessage(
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
inviteCallbacks.action(/^invite_reject:(\d+)$/, async (ctx) => {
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
      await ctx.telegram.sendMessage(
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
