// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { Composer } from "grammy";
import { BotContext } from "../middleware/auth";
import { logger } from "../../utils/logger";
import { query } from "../../db";
import {
  getPurchaseByInvoicePayload,
  updatePurchaseStatus,
} from "../services/paymentService";
import { enqueueArchiveDeliveryJob } from "../../queue";
import {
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

  const payment = ctx.message.successful_payment!;
  const user = ctx.dbUser!;

  logger.info(`Successful payment received from user ${user.alias}`, {
    userId: user.id,
    currency: payment.currency,
    totalAmount: payment.total_amount,
    chargeId: payment.telegram_payment_charge_id,
  });

  // Hoisted so the catch block can mark the purchase failed for refund triage.
  let purchaseRef: { id: number } | null = null;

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
    purchaseRef = purchase;

    // Persist the Telegram charge ID FIRST — before any Telegram send that
    // could throw — so a refund handle is always recorded once we know the
    // purchase row. completePurchase later re-writes this column as a no-op.
    await query(
      `UPDATE archive_purchases SET telegram_payment_charge_id = $2 WHERE id = $1`,
      [purchase.id, payment.telegram_payment_charge_id]
    );

    // Send confirmation message
    await ctx.reply(
      `✅ <b>Payment Successful!</b>\n\n` +
        `Thank you for your purchase of ${payment.total_amount} ⭐ Telegram Stars.\n\n` +
        `📦 Preparing your archive download...\n` +
        `<i>This will be delivered as a ZIP file shortly.</i>`,
      { parse_mode: "HTML" }
    );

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

    // Enqueue archive delivery job (processed by background worker)
    const enqueueResult = await enqueueArchiveDeliveryJob({
      purchaseId: purchase.id,
      userId: user.id,
      userTelegramId: ctx.chat!.id,
      userAlias: user.alias || "Unknown",
      purchaseType: payload.purchaseType,
      purchaseTypeLabel,
      timestampFilter: payload.cutoffTimestamp || undefined,
      categoryFilter: payload.category || undefined,
      telegramChargeId: payment.telegram_payment_charge_id,
      createdAt: Date.now(),
    });

    if (!enqueueResult.success) {
      logger.error("Failed to enqueue archive delivery job", {
        purchaseId: purchase.id,
        userId: user.id,
        error: enqueueResult.error,
      });
      await updatePurchaseStatus(purchase.id, "failed", "Failed to enqueue delivery job");
      await ctx.reply(
        "❌ Failed to start archive delivery. Please contact support.",
        { parse_mode: "HTML" }
      );
      await logPurchaseFailure(
        user.alias || "Unknown",
        user.id,
        purchaseTypeLabel,
        "Failed to enqueue delivery job"
      );
      return;
    }

    logger.info(`Archive delivery job enqueued for user ${user.alias}`, {
      userId: user.id,
      purchaseId: purchase.id,
      jobId: enqueueResult.jobId,
    });
  } catch (error) {
    logger.error("Error processing successful payment", {
      error,
      userId: user.id,
      chargeId: payment.telegram_payment_charge_id,
    });

    // Mark the purchase failed so it surfaces in refund triage. The charge ID
    // was already persisted above (and is in the success log), so support has a
    // refund handle. Best-effort — never let this throw over the user reply.
    if (purchaseRef) {
      await updatePurchaseStatus(
        purchaseRef.id,
        "failed",
        error instanceof Error ? error.message : "Payment processing error"
      ).catch((e) =>
        logger.error("Failed to mark purchase failed after payment error", {
          purchaseId: purchaseRef?.id,
          error: e,
        })
      );
      await logPurchaseFailure(
        user.alias || "Unknown",
        user.id,
        "Unknown",
        error instanceof Error ? error.message : "Payment processing error"
      ).catch(() => {});
    }

    await ctx.reply(
      "❌ An error occurred while delivering your files. Your payment was successful. Please contact support.",
      { parse_mode: "HTML" }
    );
  }
});
