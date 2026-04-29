"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.quotaWarningCallbacks = void 0;
const grammy_1 = require("grammy");
const logger_1 = require("../../../utils/logger");
const quotaService_1 = require("../../services/quotaService");
const recipientFilter_1 = require("../../services/user/recipientFilter");
exports.quotaWarningCallbacks = new grammy_1.Composer();
/**
 * Handle acknowledge quota warning callback
 */
exports.quotaWarningCallbacks.callbackQuery(/^quota_warning_ack:(\d+)$/, async (ctx) => {
    const pendingQuotaWarningId = parseInt(ctx.match[1], 10);
    const user = ctx.dbUser;
    try {
        // Verify pending quota warning belongs to this user
        const pendingQuotaWarning = await (0, quotaService_1.getUserPendingQuotaWarning)(user.id);
        if (!pendingQuotaWarning || pendingQuotaWarning.id !== pendingQuotaWarningId) {
            await ctx.answerCallbackQuery("This warning has already been acknowledged.");
            return;
        }
        if (pendingQuotaWarning.status !== "pending") {
            await ctx.answerCallbackQuery("This warning has already been acknowledged.");
            return;
        }
        // Acknowledge the warning
        await (0, quotaService_1.acknowledgeQuotaWarning)(pendingQuotaWarningId);
        // Invalidate recipient cache so user can receive messages again
        (0, recipientFilter_1.invalidateRecipientCache)();
        await ctx.answerCallbackQuery("Quota warning acknowledged");
        // Show quota progress in the updated message
        const quotaInfo = (0, quotaService_1.getQuotaProgress)(user);
        await ctx.editMessageText(`✅ <b>Quota Warning Acknowledged</b>\n\n` +
            `You can now send and receive messages again.\n\n` +
            `<b>Current progress:</b> ${quotaInfo}\n\n` +
            `⚠️ <b>Important:</b> You must meet your weekly quota requirement ` +
            `before your deadline or you will be removed from the lobby.\n\n` +
            `Send media to the lobby to increase your count!`, { parse_mode: "HTML" });
        logger_1.logger.info(`User ${user.id} (${user.alias}) acknowledged quota warning ${pendingQuotaWarningId}`);
    }
    catch (error) {
        logger_1.logger.error("Error acknowledging quota warning", {
            error,
            userId: user.id,
            pendingQuotaWarningId,
        });
        await ctx.answerCallbackQuery("Error processing response. Please try again.");
    }
});
