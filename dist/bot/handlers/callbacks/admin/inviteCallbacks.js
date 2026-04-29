"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.inviteCallbacks = void 0;
const grammy_1 = require("grammy");
const helpers_1 = require("../shared/helpers");
const user_1 = require("../../../services/user");
const telegram_1 = require("../../../../utils/telegram");
const rankService_1 = require("../../../services/rankService");
const logger_1 = require("../../../../utils/logger");
const invitationService_1 = require("../../../services/invitationService");
exports.inviteCallbacks = new grammy_1.Composer();
/**
 * Handle invite approval callback
 * Format: invite_approve:<invitationId>
 */
exports.inviteCallbacks.callbackQuery(/^invite_approve:(\d+)$/, async (ctx) => {
    const invitationId = parseInt(ctx.match[1]);
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasModerationPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "Unauthorized");
        return;
    }
    const invitation = await (0, invitationService_1.approveInvitation)(invitationId, user.id);
    if (!invitation) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "Already processed or not found");
        return;
    }
    const recommender = await (0, user_1.getUserById)(invitation.recommender_user_id);
    const recommenderAlias = recommender?.alias || "Unknown";
    const recommenderRank = (0, rankService_1.getRankEmoji)(recommender?.reputation || 0);
    // Build invite link
    let inviteLink = "";
    try {
        const botInfo = await ctx.api.getMe();
        inviteLink = `https://t.me/${botInfo.username}?start=invite_${invitation.invite_code}`;
    }
    catch (error) {
        logger_1.logger.error("Failed to get bot username for invite link", { error });
        inviteLink = `(Code: ${invitation.invite_code})`;
    }
    const reviewerAlias = user.alias || `ID:${user.telegram_id}`;
    // Update admin message
    await (0, helpers_1.safeEditMessageText)(ctx, `✅ <b>Invite Approved</b>\n\n` +
        `<b>Recommended by:</b> ${recommenderRank} ${(0, telegram_1.escapeHtml)(recommenderAlias)}\n` +
        `<b>Approved by:</b> ${(0, telegram_1.escapeHtml)(reviewerAlias)}\n` +
        `<b>Code:</b> <code>${invitation.invite_code}</code>\n` +
        `<b>Expires:</b> ${new Date(invitation.expires_at).toLocaleString()}\n\n` +
        `<b>Invitation ID:</b> <code>#${invitation.id}</code>`, { parse_mode: "HTML" });
    // Notify the recommender with the invite link
    if (recommender) {
        try {
            await ctx.api.sendMessage(recommender.telegram_id, `🎟 <b>Invite Approved!</b>\n\n` +
                `Your recommendation has been approved.\n\n` +
                `📎 <b>Invite Link:</b>\n${inviteLink}\n\n` +
                `⏳ This link expires on ${new Date(invitation.expires_at).toLocaleString()}\n` +
                `⚠️ This link can only be used once.\n\n` +
                `<i>Share this link with the person you'd like to invite.</i>`, { parse_mode: "HTML" });
        }
        catch (error) {
            logger_1.logger.error("Failed to notify recommender about approved invite", {
                error,
                recommenderId: recommender.id,
            });
        }
    }
    await (0, helpers_1.safeAnswerCallback)(ctx, "Invite approved");
});
/**
 * Handle invite rejection callback
 * Format: invite_reject:<invitationId>
 */
exports.inviteCallbacks.callbackQuery(/^invite_reject:(\d+)$/, async (ctx) => {
    const invitationId = parseInt(ctx.match[1]);
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasModerationPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "Unauthorized");
        return;
    }
    const invitation = await (0, invitationService_1.rejectInvitation)(invitationId, user.id);
    if (!invitation) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "Already processed or not found");
        return;
    }
    const recommender = await (0, user_1.getUserById)(invitation.recommender_user_id);
    const recommenderAlias = recommender?.alias || "Unknown";
    const recommenderRank = (0, rankService_1.getRankEmoji)(recommender?.reputation || 0);
    const reviewerAlias = user.alias || `ID:${user.telegram_id}`;
    // Update admin message
    await (0, helpers_1.safeEditMessageText)(ctx, `❌ <b>Invite Rejected</b>\n\n` +
        `<b>Recommended by:</b> ${recommenderRank} ${(0, telegram_1.escapeHtml)(recommenderAlias)}\n` +
        `<b>Rejected by:</b> ${(0, telegram_1.escapeHtml)(reviewerAlias)}\n\n` +
        `<b>Invitation ID:</b> <code>#${invitation.id}</code>`, { parse_mode: "HTML" });
    // Notify the recommender
    if (recommender) {
        try {
            await ctx.api.sendMessage(recommender.telegram_id, `❌ <b>Invite Rejected</b>\n\n` +
                `Your recommendation was not approved by the admin team.\n\n` +
                `<i>You can submit new recommendations at any time.</i>`, { parse_mode: "HTML" });
        }
        catch (error) {
            logger_1.logger.error("Failed to notify recommender about rejected invite", {
                error,
                recommenderId: recommender?.id,
            });
        }
    }
    await (0, helpers_1.safeAnswerCallback)(ctx, "Invite rejected");
});
