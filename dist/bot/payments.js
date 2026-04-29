"use strict";
/**
 * Payment Handlers
 * Handles Telegram Stars payment pre-checkout validation
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.registerPaymentHandlers = registerPaymentHandlers;
const logger_1 = require("../utils/logger");
/**
 * Register payment handlers on the bot instance
 * This includes the pre_checkout_query handler for payment validation
 *
 * @param bot - The Telegraf bot instance
 */
function registerPaymentHandlers(bot) {
    // CRITICAL FIX: Register pre_checkout_query handler DIRECTLY on bot
    // There appears to be an issue with Telegraf Composer not receiving these updates
    bot.on("pre_checkout_query", async (ctx) => {
        logger_1.logger.info("🔍 DIRECT HANDLER: pre_checkout_query received!", {
            updateId: ctx.update.update_id,
        });
        const query = ctx.preCheckoutQuery;
        const user = ctx.dbUser;
        logger_1.logger.info(`Pre-checkout query received from user ${user?.alias || "unknown"}`, {
            userId: user?.id,
            queryId: query.id,
            currency: query.currency,
            totalAmount: query.total_amount,
        });
        try {
            // Validate user state before processing payment
            if (!user) {
                logger_1.logger.error("User not found for pre-checkout query");
                await ctx.answerPreCheckoutQuery(false, "User not found. Please /start the bot.");
                return;
            }
            if (!user.alias) {
                logger_1.logger.warn("User attempted purchase without alias", { userId: user.id });
                await ctx.answerPreCheckoutQuery(false, "Please complete onboarding by setting an alias first.");
                return;
            }
            if (user.is_banned) {
                logger_1.logger.warn("Banned user attempted purchase", { userId: user.id, alias: user.alias });
                await ctx.answerPreCheckoutQuery(false, "Banned users cannot make purchases.");
                return;
            }
            const payload = JSON.parse(query.invoice_payload);
            if (!payload.userId || !payload.purchaseType || !payload.timestamp) {
                logger_1.logger.error("Invalid invoice payload", { payload, userId: user?.id });
                await ctx.answerPreCheckoutQuery(false, "Invalid payment data");
                return;
            }
            if (payload.userId !== user?.id) {
                logger_1.logger.error("User ID mismatch in invoice payload", {
                    payloadUserId: payload.userId,
                    actualUserId: user?.id,
                });
                await ctx.answerPreCheckoutQuery(false, "Payment verification failed");
                return;
            }
            const invoiceAge = Date.now() - payload.timestamp;
            const MAX_INVOICE_AGE_MS = 60 * 60 * 1000;
            if (invoiceAge > MAX_INVOICE_AGE_MS) {
                logger_1.logger.warn("Invoice expired", {
                    userId: user?.id,
                    invoiceAge,
                    timestamp: payload.timestamp,
                });
                await ctx.answerPreCheckoutQuery(false, "Invoice expired. Please create a new purchase.");
                return;
            }
            await ctx.answerPreCheckoutQuery(true);
            logger_1.logger.info(`Pre-checkout approved for user ${user?.alias}`, {
                userId: user?.id,
                queryId: query.id,
            });
        }
        catch (error) {
            logger_1.logger.error("Error in pre-checkout handler", {
                error,
                userId: user?.id,
                queryId: query.id,
            });
            await ctx.answerPreCheckoutQuery(false, "Payment verification failed. Please try again.");
        }
    });
}
