import { Composer } from "telegraf";
import { BotContext } from "../middleware/auth";
import { logger } from "../../utils/logger";
import {
  completePurchase,
  getPurchaseByInvoicePayload,
  updatePurchaseStatus,
} from "../services/paymentService";
import {
  getArchiveMessagesForPurchase,
  deliverArchiveFiles,
} from "../services/archiveDeliveryService";
import {
  logPurchaseComplete,
  logPurchaseFailure,
} from "../../utils/auditLog";

export const paymentHandlers = new Composer<BotContext>();

/**
 * Handle pre_checkout_query - Verify payment before charging
 *
 * This event fires when user confirms payment but BEFORE they're charged.
 * We validate the invoice payload and approve/reject the payment.
 */
paymentHandlers.on("pre_checkout_query", async (ctx) => {
  const query = ctx.preCheckoutQuery;
  const user = ctx.dbUser!;

  logger.info(`Pre-checkout query received from user ${user.alias}`, {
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
      logger.error("Invalid invoice payload", { payload, userId: user.id });
      await ctx.answerPreCheckoutQuery(false, "Invalid payment data");
      return;
    }

    // Verify user ID matches
    if (payload.userId !== user.id) {
      logger.error("User ID mismatch in invoice payload", {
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
      logger.warn("Invoice expired", {
        userId: user.id,
        invoiceAge,
        timestamp: payload.timestamp,
      });
      await ctx.answerPreCheckoutQuery(
        false,
        "Invoice expired. Please create a new purchase."
      );
      return;
    }

    // CRITICAL: Validate user state before allowing purchase
    if (!user.alias) {
      logger.warn("Payment blocked: user has not completed onboarding", {
        userId: user.id,
        telegramId: user.telegram_id,
      });
      await ctx.answerPreCheckoutQuery(
        false,
        "Please complete onboarding by setting an alias first."
      );
      return;
    }

    if (user.is_banned) {
      logger.warn("Payment blocked: user is banned", {
        userId: user.id,
        telegramId: user.telegram_id,
      });
      await ctx.answerPreCheckoutQuery(
        false,
        "Banned users cannot make purchases."
      );
      return;
    }

    // Approve payment
    await ctx.answerPreCheckoutQuery(true);

    logger.info(`Pre-checkout approved for user ${user.alias}`, {
      userId: user.id,
      queryId: query.id,
    });
  } catch (error) {
    logger.error("Error in pre-checkout handler", {
      error,
      userId: user.id,
      queryId: query.id,
    });
    await ctx.answerPreCheckoutQuery(
      false,
      "Payment verification failed. Please try again."
    );
  }
});

/**
 * Handle successful_payment - Process completed payment and deliver files
 *
 * This event fires after payment is successfully charged.
 * We deliver the archive files to the user.
 */
paymentHandlers.on("message", async (ctx, next) => {
  // Check if message contains successful_payment
  if (!ctx.message || !("successful_payment" in ctx.message)) {
    return next();
  }

  const payment = ctx.message.successful_payment;
  const user = ctx.dbUser!;

  logger.info(`Successful payment received from user ${user.alias}`, {
    userId: user.id,
    currency: payment.currency,
    totalAmount: payment.total_amount,
    chargeId: payment.telegram_payment_charge_id,
  });

  try {
    // Parse invoice payload
    const payload = JSON.parse(payment.invoice_payload);

    // Find purchase record by invoice payload
    const purchase = await getPurchaseByInvoicePayload(payment.invoice_payload);

    if (!purchase) {
      logger.error("Purchase record not found for invoice payload", {
        payload,
        userId: user.id,
      });
      await ctx.reply(
        "❌ Payment received but purchase record not found. Please contact support.",
        { parse_mode: "HTML" }
      );
      return;
    }

    // Mark purchase as delivering
    await updatePurchaseStatus(purchase.id, "delivering");

    // Send confirmation message
    await ctx.reply(
      `✅ <b>Payment Successful!</b>\n\n` +
        `Thank you for your purchase of ${payment.total_amount} ⭐ Telegram Stars.\n\n` +
        `📦 Preparing your archive download...\n` +
        `<i>This may take a few moments.</i>`,
      { parse_mode: "HTML" }
    );

    // Determine timestamp filter for incremental purchases
    let timestampFilter: Date | undefined = undefined;
    let categoryFilter: string | undefined = undefined;

    if (payload.purchaseType === "incremental" && payload.cutoffTimestamp) {
      timestampFilter = new Date(payload.cutoffTimestamp);
    }

    if (payload.purchaseType === "category" && payload.category) {
      categoryFilter = payload.category;
    }

    // Fetch messages
    const messages = await getArchiveMessagesForPurchase(
      timestampFilter,
      categoryFilter
    );

    if (messages.length === 0) {
      await ctx.reply(
        "❌ No files found to deliver. Please contact support.",
        { parse_mode: "HTML" }
      );

      // Mark as failed
      await updatePurchaseStatus(purchase.id, "failed", "No files found");

      // Log failure
      await logPurchaseFailure(
        user.alias || "Unknown",
        user.id,
        payload.purchaseType,
        "No files found to deliver"
      );

      return;
    }

    // Determine purchase type label
    let purchaseTypeLabel = "";
    if (payload.purchaseType === "full") {
      purchaseTypeLabel = "Full Archive";
    } else if (payload.purchaseType === "incremental") {
      purchaseTypeLabel = "Incremental (New Files)";
    } else if (payload.purchaseType === "category") {
      const categoryLabels: Record<string, string> = {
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

    // Send header message
    await ctx.reply(
      `📁 <b>Archive Download</b>\n\n` +
        `📊 Total files: ${messages.length}\n` +
        `🎯 Type: ${purchaseTypeLabel}\n\n` +
        `⬇️ <i>Sending files below...</i>`,
      { parse_mode: "HTML" }
    );

    // Deliver files
    const { successCount, failedCount } = await deliverArchiveFiles(
      ctx,
      messages
    );

    // Send summary
    let summaryMsg = `✅ <b>Archive Download Complete</b>\n\n`;
    summaryMsg += `📊 <b>Results:</b>\n`;
    summaryMsg += `  • Successfully sent: ${successCount} file${successCount !== 1 ? "s" : ""}\n`;

    if (failedCount > 0) {
      summaryMsg += `  • Failed: ${failedCount} file${failedCount !== 1 ? "s" : ""}\n`;
    }

    summaryMsg += `\n<i>💡 Thank you for your purchase!</i>`;

    await ctx.reply(summaryMsg, { parse_mode: "HTML" });

    // Complete purchase
    await completePurchase(purchase.id, payment.telegram_payment_charge_id);

    logger.info(`Archive delivered successfully to user ${user.alias}`, {
      userId: user.id,
      purchaseId: purchase.id,
      totalFiles: messages.length,
      successCount,
      failedCount,
    });

    // Log successful purchase completion
    await logPurchaseComplete(
      user.alias || "Unknown",
      user.id,
      purchaseTypeLabel,
      payment.total_amount,
      payment.telegram_payment_charge_id,
      successCount,
      failedCount
    );
  } catch (error) {
    logger.error("Error processing successful payment", {
      error,
      userId: user.id,
      chargeId: payment.telegram_payment_charge_id,
    });

    await ctx.reply(
      "❌ An error occurred while delivering your files. Your payment was successful. Please contact support.",
      { parse_mode: "HTML" }
    );
  }
});
