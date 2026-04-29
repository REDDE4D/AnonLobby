"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.handleVoucherCodeEntry = handleVoucherCodeEntry;
const logger_1 = require("../../../utils/logger");
const grammy_1 = require("grammy");
const voucherService_1 = require("../../services/voucherService");
const voucherCallbacks_1 = require("../callbacks/voucherCallbacks");
/**
 * Handle voucher code entry via text input
 *
 * @param ctx - Telegraf context
 * @param user - Database user record
 * @param userId - Telegram user ID
 */
async function handleVoucherCodeEntry(ctx, user, userId) {
    try {
        // Get the text message
        const text = ("text" in ctx.message ? ctx.message.text : "")?.trim();
        if (!text) {
            await ctx.reply("❌ Please enter a valid voucher code.\n\n" +
                "Format: <code>XXXX-XXXX-XXXX</code>", { parse_mode: "HTML" });
            return;
        }
        // Normalize code (uppercase)
        const code = text.toUpperCase();
        // Delete user's message for privacy
        try {
            await ctx.deleteMessage();
        }
        catch (error) {
            // Ignore deletion errors (message might be too old)
            logger_1.logger.debug("Could not delete voucher code message", {
                error,
                userId: user.id,
            });
        }
        // Validate voucher
        const validation = await (0, voucherService_1.validateVoucher)(code);
        if (!validation.valid || !validation.voucher) {
            // Show error with retry option
            await ctx.reply(`❌ <b>Invalid Voucher Code</b>\n\n` +
                `${validation.error || "Voucher code not recognized."}\n\n` +
                `<i>💡 Please check your code and try again.</i>`, {
                parse_mode: "HTML",
                reply_markup: new grammy_1.InlineKeyboard()
                    .text("🔄 Try Again", "voucher:enter")
                    .row()
                    .text("❌ Cancel", "voucher:cancel"),
            });
            logger_1.logger.info(`User ${user.alias} entered invalid voucher code`, {
                userId: user.id,
                code,
                error: validation.error,
            });
            // Keep session active for retry
            return;
        }
        // Valid voucher - clear session and show purchase type selection
        voucherCallbacks_1.voucherEntrySessionsMap.delete(userId);
        const expiryInfo = validation.voucher.expires_at
            ? `⏰ Expires: ${new Date(validation.voucher.expires_at).toLocaleDateString()}`
            : "⏰ Expires: Never";
        await ctx.reply(`✅ <b>Voucher Validated!</b>\n\n` +
            `🎟️ <b>Code:</b> <code>${validation.voucher.code}</code>\n` +
            `${expiryInfo}\n` +
            `━━━━━━━━━━━━━━━━━━━━\n\n` +
            `<b>Ready to redeem?</b>\n` +
            `Click the button below to continue.`, {
            parse_mode: "HTML",
            reply_markup: new grammy_1.InlineKeyboard()
                .text("📦 Continue to Download Options", `voucher:select:${validation.voucher.id}`)
                .row()
                .text("❌ Cancel", "voucher:cancel"),
        });
        logger_1.logger.info(`User ${user.alias} validated voucher successfully`, {
            userId: user.id,
            voucherId: validation.voucher.id,
            code: validation.voucher.code,
        });
    }
    catch (error) {
        logger_1.logger.error("Error handling voucher code entry", {
            error,
            userId: user.id,
        });
        await ctx.reply("❌ An error occurred while processing your voucher code. Please try again.", {
            parse_mode: "HTML",
            reply_markup: new grammy_1.InlineKeyboard()
                .text("🔄 Try Again", "voucher:enter")
                .row()
                .text("❌ Cancel", "voucher:cancel"),
        });
        // Clear session on error
        voucherCallbacks_1.voucherEntrySessionsMap.delete(userId);
    }
}
