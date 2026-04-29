"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.paymentHandlers = void 0;
const grammy_1 = require("grammy");
const logger_1 = require("../../utils/logger");
const db_1 = require("../../db");
const paymentService_1 = require("../services/paymentService");
const queue_1 = require("../../queue");
const auditLog_1 = require("../../utils/auditLog");
exports.paymentHandlers = new grammy_1.Composer();
/**
 * Handle pre_checkout_query - Verify payment before charging
 *
 * This event fires when user confirms payment but BEFORE they're charged.
 * We validate the invoice payload and approve/reject the payment.
 */
exports.paymentHandlers.on("pre_checkout_query", async (ctx) => {
    const query = ctx.preCheckoutQuery;
    const user = ctx.dbUser;
    logger_1.logger.info(`Pre-checkout query received from user ${user.alias}`, {
        userId: user.id,
        queryId: query.id,
        currency: query.currency,
        totalAmount: query.total_amount,
    });
    try {
        // Parse invoice payload
        const payload = JSON.parse(query.invoice_payload);
        // Validate payload
        if (!payload.userId || !payload.purchaseType || !payload.timestamp) {
            logger_1.logger.error("Invalid invoice payload", { payload, userId: user.id });
            await ctx.answerPreCheckoutQuery(false, "Invalid payment data");
            return;
        }
        // Verify user ID matches
        if (payload.userId !== user.id) {
            logger_1.logger.error("User ID mismatch in invoice payload", {
                payloadUserId: payload.userId,
                actualUserId: user.id,
            });
            await ctx.answerPreCheckoutQuery(false, "Payment verification failed");
            return;
        }
        // Verify invoice not too old (e.g., 1 hour)
        const invoiceAge = Date.now() - payload.timestamp;
        const MAX_INVOICE_AGE_MS = 60 * 60 * 1000; // 1 hour
        if (invoiceAge > MAX_INVOICE_AGE_MS) {
            logger_1.logger.warn("Invoice expired", {
                userId: user.id,
                invoiceAge,
                timestamp: payload.timestamp,
            });
            await ctx.answerPreCheckoutQuery(false, "Invoice expired. Please create a new purchase.");
            return;
        }
        // CRITICAL: Validate user state before allowing purchase
        if (!user.alias) {
            logger_1.logger.warn("Payment blocked: user has not completed onboarding", {
                userId: user.id,
                telegramId: user.telegram_id,
            });
            await ctx.answerPreCheckoutQuery(false, "Please complete onboarding by setting an alias first.");
            return;
        }
        if (user.is_banned) {
            logger_1.logger.warn("Payment blocked: user is banned", {
                userId: user.id,
                telegramId: user.telegram_id,
            });
            await ctx.answerPreCheckoutQuery(false, "Banned users cannot make purchases.");
            return;
        }
        // Approve payment
        await ctx.answerPreCheckoutQuery(true);
        logger_1.logger.info(`Pre-checkout approved for user ${user.alias}`, {
            userId: user.id,
            queryId: query.id,
        });
    }
    catch (error) {
        logger_1.logger.error("Error in pre-checkout handler", {
            error,
            userId: user.id,
            queryId: query.id,
        });
        await ctx.answerPreCheckoutQuery(false, "Payment verification failed. Please try again.");
    }
});
/**
 * Handle successful_payment - Process completed payment and deliver files
 *
 * This event fires after payment is successfully charged.
 * We deliver the archive files to the user.
 */
exports.paymentHandlers.on("message", async (ctx, next) => {
    // Check if message contains successful_payment
    if (!ctx.message || !("successful_payment" in ctx.message)) {
        return next();
    }
    const payment = ctx.message.successful_payment;
    const user = ctx.dbUser;
    logger_1.logger.info(`Successful payment received from user ${user.alias}`, {
        userId: user.id,
        currency: payment.currency,
        totalAmount: payment.total_amount,
        chargeId: payment.telegram_payment_charge_id,
    });
    try {
        // Parse invoice payload
        const payload = JSON.parse(payment.invoice_payload);
        // Find purchase record by invoice payload
        const purchase = await (0, paymentService_1.getPurchaseByInvoicePayload)(payment.invoice_payload);
        if (!purchase) {
            logger_1.logger.error("Purchase record not found for invoice payload", {
                payload,
                userId: user.id,
            });
            await ctx.reply("❌ Payment received but purchase record not found. Please contact support.", { parse_mode: "HTML" });
            return;
        }
        // Send confirmation message
        await ctx.reply(`✅ <b>Payment Successful!</b>\n\n` +
            `Thank you for your purchase of ${payment.total_amount} ⭐ Telegram Stars.\n\n` +
            `📦 Preparing your archive download...\n` +
            `<i>This will be delivered as a ZIP file shortly.</i>`, { parse_mode: "HTML" });
        // Determine purchase type label
        let purchaseTypeLabel = "";
        if (payload.purchaseType === "full") {
            purchaseTypeLabel = "Full Archive";
        }
        else if (payload.purchaseType === "incremental") {
            purchaseTypeLabel = "Incremental (New Files)";
        }
        else if (payload.purchaseType === "category") {
            const categoryLabels = {
                photo: "Photos",
                video: "Videos",
                document: "Documents",
                audio: "Audio",
                voice: "Voice Messages",
                animation: "GIFs",
                video_note: "Video Notes",
                sticker: "Stickers",
            };
            const categoryLabel = categoryLabels[payload.category] || payload.category;
            purchaseTypeLabel = `${categoryLabel} Only`;
        }
        // Persist the Telegram charge ID immediately so it's available for refunds
        // even while delivery is still in progress (completePurchase is called again
        // at the end of delivery, which is a no-op for the charge ID column)
        await (0, db_1.query)(`UPDATE archive_purchases SET telegram_payment_charge_id = $2 WHERE id = $1`, [purchase.id, payment.telegram_payment_charge_id]);
        // Enqueue archive delivery job (processed by background worker)
        const enqueueResult = await (0, queue_1.enqueueArchiveDeliveryJob)({
            purchaseId: purchase.id,
            userId: user.id,
            userTelegramId: ctx.chat.id,
            userAlias: user.alias || "Unknown",
            purchaseType: payload.purchaseType,
            purchaseTypeLabel,
            timestampFilter: payload.cutoffTimestamp || undefined,
            categoryFilter: payload.category || undefined,
            telegramChargeId: payment.telegram_payment_charge_id,
            createdAt: Date.now(),
        });
        if (!enqueueResult.success) {
            logger_1.logger.error("Failed to enqueue archive delivery job", {
                purchaseId: purchase.id,
                userId: user.id,
                error: enqueueResult.error,
            });
            await (0, paymentService_1.updatePurchaseStatus)(purchase.id, "failed", "Failed to enqueue delivery job");
            await ctx.reply("❌ Failed to start archive delivery. Please contact support.", { parse_mode: "HTML" });
            await (0, auditLog_1.logPurchaseFailure)(user.alias || "Unknown", user.id, purchaseTypeLabel, "Failed to enqueue delivery job");
            return;
        }
        logger_1.logger.info(`Archive delivery job enqueued for user ${user.alias}`, {
            userId: user.id,
            purchaseId: purchase.id,
            jobId: enqueueResult.jobId,
        });
    }
    catch (error) {
        logger_1.logger.error("Error processing successful payment", {
            error,
            userId: user.id,
            chargeId: payment.telegram_payment_charge_id,
        });
        await ctx.reply("❌ An error occurred while delivering your files. Your payment was successful. Please contact support.", { parse_mode: "HTML" });
    }
});
