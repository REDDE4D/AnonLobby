// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Purchase Routes
 * View archive purchases and issue refunds
 */

import { Router, Request, Response } from "express";
import { logger } from "../../utils/logger";
import { requireAuthOrApiKey } from "../middleware/authMiddleware";
import { requireAdmin } from "../middleware/roleMiddleware";
import { getDashboardBot } from "../index";
import {
  listPurchases,
  countPurchases,
  getPurchaseStats,
  getPurchaseById,
  markPurchaseRefunded,
  cancelPurchase,
} from "../../bot/services/paymentService";

const router = Router();

// All routes require authentication and admin role
router.use(requireAuthOrApiKey);
router.use(requireAdmin);

/**
 * GET /api/purchases
 * List purchases with optional filters and pagination
 */
router.get("/", async (req: Request, res: Response) => {
  try {
    const {
      status,
      type,
      page = "1",
      limit = "20",
    } = req.query as Record<string, string>;

    const pageNum = Math.max(1, parseInt(page) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit) || 20));
    const offset = (pageNum - 1) * limitNum;

    const filters: any = { limit: limitNum, offset };

    if (status && ["pending", "delivering", "completed", "failed", "refunded", "cancelled"].includes(status)) {
      filters.status = status;
    }

    if (type && ["full", "incremental", "category"].includes(type)) {
      filters.type = type;
    }

    const [purchases, total] = await Promise.all([
      listPurchases(filters),
      countPurchases(filters),
    ]);

    res.json({
      purchases: purchases.map(formatPurchase),
      total,
      page: pageNum,
      limit: limitNum,
      hasMore: offset + limitNum < total,
    });
  } catch (error) {
    logger.error("Error listing purchases", { error });
    res.status(500).json({ error: "Failed to list purchases" });
  }
});

/**
 * GET /api/purchases/stats
 * Get purchase statistics
 */
router.get("/stats", async (_req: Request, res: Response) => {
  try {
    const stats = await getPurchaseStats();
    res.json(stats);
  } catch (error) {
    logger.error("Error getting purchase stats", { error });
    res.status(500).json({ error: "Failed to get purchase stats" });
  }
});

/**
 * POST /api/purchases/:id/refund
 * Refund a completed purchase via Telegram Stars API
 */
router.post("/:id/refund", async (req: Request, res: Response) => {
  try {
    const purchaseId = parseInt(req.params.id);
    if (isNaN(purchaseId)) {
      return res.status(400).json({ error: "Invalid purchase ID" });
    }

    const { reason } = req.body as { reason?: string };

    // Fetch the purchase with user data
    const purchase = await getPurchaseById(purchaseId);
    if (!purchase) {
      return res.status(404).json({ error: "Purchase not found" });
    }

    // Validate refund eligibility — both 'completed' and 'delivering' mean stars were charged
    const refundableStatuses = ["completed", "delivering"];
    if (!refundableStatuses.includes(purchase.delivery_status)) {
      return res.status(400).json({
        error: `Cannot refund purchase with status '${purchase.delivery_status}'. Only completed or delivering purchases can be refunded.`,
      });
    }

    if (purchase.voucher_id) {
      return res.status(400).json({
        error: "Cannot refund a voucher-based purchase (it was free).",
      });
    }

    if (!purchase.telegram_payment_charge_id) {
      return res.status(400).json({
        error: "Cannot refund: no Telegram payment charge ID on record.",
      });
    }

    if (!purchase.buyer_telegram_id) {
      return res.status(400).json({
        error: "Cannot refund: user record not found (may have been deleted).",
      });
    }

    // Call Telegram API to refund the stars
    const bot = getDashboardBot();
    if (!bot) {
      return res.status(503).json({ error: "Bot instance not available" });
    }

    try {
      await bot.api.refundStarPayment(
        purchase.buyer_telegram_id,
        purchase.telegram_payment_charge_id
      );
    } catch (telegramError: any) {
      const description = telegramError?.description || telegramError?.message || "Unknown Telegram error";
      logger.error("Telegram refund API failed", {
        purchaseId,
        telegramError: description,
      });
      return res.status(502).json({
        error: `Telegram rejected the refund: ${description}`,
      });
    }

    // Mark as refunded in database
    const adminId = (req as any).user?.id;
    const updated = await markPurchaseRefunded(purchaseId, adminId, reason);

    logger.info("Purchase refunded successfully", {
      purchaseId,
      adminId,
      totalStars: purchase.total_stars,
      buyerAlias: purchase.buyer_alias,
    });

    return res.json({
      success: true,
      purchase: formatPurchase(updated),
    });
  } catch (error) {
    logger.error("Error refunding purchase", { error, purchaseId: req.params.id });
    return res.status(500).json({ error: "Failed to refund purchase" });
  }
});

/**
 * POST /api/purchases/:id/cancel
 * Cancel a pending purchase (no payment was made)
 */
router.post("/:id/cancel", async (req: Request, res: Response) => {
  try {
    const purchaseId = parseInt(req.params.id);
    if (isNaN(purchaseId)) {
      return res.status(400).json({ error: "Invalid purchase ID" });
    }

    const purchase = await getPurchaseById(purchaseId);
    if (!purchase) {
      return res.status(404).json({ error: "Purchase not found" });
    }

    if (purchase.delivery_status !== "pending") {
      return res.status(400).json({
        error: `Cannot cancel purchase with status '${purchase.delivery_status}'. Only pending purchases can be cancelled.`,
      });
    }

    const updated = await cancelPurchase(purchaseId);
    if (!updated) {
      return res.status(409).json({ error: "Purchase status changed before cancellation" });
    }

    logger.info("Purchase cancelled", { purchaseId, adminId: (req as any).user?.id });

    return res.json({
      success: true,
      purchase: formatPurchase(updated),
    });
  } catch (error) {
    logger.error("Error cancelling purchase", { error, purchaseId: req.params.id });
    return res.status(500).json({ error: "Failed to cancel purchase" });
  }
});

/**
 * Format a purchase record from snake_case DB columns to camelCase
 */
function formatPurchase(p: any) {
  return {
    id: p.id,
    userId: p.user_id,
    buyerAlias: p.buyer_alias || null,
    buyerTelegramId: p.buyer_telegram_id || null,
    purchaseType: p.purchase_type,
    totalStars: p.total_stars,
    priceBreakdown: p.price_breakdown,
    fileCounts: p.file_counts,
    telegramPaymentChargeId: p.telegram_payment_charge_id || null,
    voucherId: p.voucher_id || null,
    deliveryStatus: p.delivery_status,
    deliveryError: p.delivery_error || null,
    purchasedCategory: p.purchased_category || null,
    cutoffTimestamp: p.cutoff_timestamp || null,
    refundedAt: p.refunded_at || null,
    refundedByAdminId: p.refunded_by_admin_id || null,
    refundReason: p.refund_reason || null,
    createdAt: p.created_at,
    deliveredAt: p.delivered_at || null,
  };
}

export default router;
