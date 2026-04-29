"use strict";
/**
 * Purchase Routes
 * View archive purchases and issue refunds
 */
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const logger_1 = require("../../utils/logger");
const authMiddleware_1 = require("../middleware/authMiddleware");
const roleMiddleware_1 = require("../middleware/roleMiddleware");
const index_1 = require("../index");
const paymentService_1 = require("../../bot/services/paymentService");
const router = (0, express_1.Router)();
// All routes require authentication and admin role
router.use(authMiddleware_1.requireAuthOrApiKey);
router.use(roleMiddleware_1.requireAdmin);
/**
 * GET /api/purchases
 * List purchases with optional filters and pagination
 */
router.get("/", async (req, res) => {
    try {
        const { status, type, page = "1", limit = "20", } = req.query;
        const pageNum = Math.max(1, parseInt(page) || 1);
        const limitNum = Math.min(100, Math.max(1, parseInt(limit) || 20));
        const offset = (pageNum - 1) * limitNum;
        const filters = { limit: limitNum, offset };
        if (status && ["pending", "delivering", "completed", "failed", "refunded", "cancelled"].includes(status)) {
            filters.status = status;
        }
        if (type && ["full", "incremental", "category"].includes(type)) {
            filters.type = type;
        }
        const [purchases, total] = await Promise.all([
            (0, paymentService_1.listPurchases)(filters),
            (0, paymentService_1.countPurchases)(filters),
        ]);
        res.json({
            purchases: purchases.map(formatPurchase),
            total,
            page: pageNum,
            limit: limitNum,
            hasMore: offset + limitNum < total,
        });
    }
    catch (error) {
        logger_1.logger.error("Error listing purchases", { error });
        res.status(500).json({ error: "Failed to list purchases" });
    }
});
/**
 * GET /api/purchases/stats
 * Get purchase statistics
 */
router.get("/stats", async (_req, res) => {
    try {
        const stats = await (0, paymentService_1.getPurchaseStats)();
        res.json(stats);
    }
    catch (error) {
        logger_1.logger.error("Error getting purchase stats", { error });
        res.status(500).json({ error: "Failed to get purchase stats" });
    }
});
/**
 * POST /api/purchases/:id/refund
 * Refund a completed purchase via Telegram Stars API
 */
router.post("/:id/refund", async (req, res) => {
    try {
        const purchaseId = parseInt(req.params.id);
        if (isNaN(purchaseId)) {
            return res.status(400).json({ error: "Invalid purchase ID" });
        }
        const { reason } = req.body;
        // Fetch the purchase with user data
        const purchase = await (0, paymentService_1.getPurchaseById)(purchaseId);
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
        const bot = (0, index_1.getDashboardBot)();
        if (!bot) {
            return res.status(503).json({ error: "Bot instance not available" });
        }
        try {
            await bot.api.refundStarPayment(purchase.buyer_telegram_id, purchase.telegram_payment_charge_id);
        }
        catch (telegramError) {
            const description = telegramError?.description || telegramError?.message || "Unknown Telegram error";
            logger_1.logger.error("Telegram refund API failed", {
                purchaseId,
                telegramError: description,
            });
            return res.status(502).json({
                error: `Telegram rejected the refund: ${description}`,
            });
        }
        // Mark as refunded in database
        const adminId = req.user?.id;
        const updated = await (0, paymentService_1.markPurchaseRefunded)(purchaseId, adminId, reason);
        logger_1.logger.info("Purchase refunded successfully", {
            purchaseId,
            adminId,
            totalStars: purchase.total_stars,
            buyerAlias: purchase.buyer_alias,
        });
        return res.json({
            success: true,
            purchase: formatPurchase(updated),
        });
    }
    catch (error) {
        logger_1.logger.error("Error refunding purchase", { error, purchaseId: req.params.id });
        return res.status(500).json({ error: "Failed to refund purchase" });
    }
});
/**
 * POST /api/purchases/:id/cancel
 * Cancel a pending purchase (no payment was made)
 */
router.post("/:id/cancel", async (req, res) => {
    try {
        const purchaseId = parseInt(req.params.id);
        if (isNaN(purchaseId)) {
            return res.status(400).json({ error: "Invalid purchase ID" });
        }
        const purchase = await (0, paymentService_1.getPurchaseById)(purchaseId);
        if (!purchase) {
            return res.status(404).json({ error: "Purchase not found" });
        }
        if (purchase.delivery_status !== "pending") {
            return res.status(400).json({
                error: `Cannot cancel purchase with status '${purchase.delivery_status}'. Only pending purchases can be cancelled.`,
            });
        }
        const updated = await (0, paymentService_1.cancelPurchase)(purchaseId);
        if (!updated) {
            return res.status(409).json({ error: "Purchase status changed before cancellation" });
        }
        logger_1.logger.info("Purchase cancelled", { purchaseId, adminId: req.user?.id });
        return res.json({
            success: true,
            purchase: formatPurchase(updated),
        });
    }
    catch (error) {
        logger_1.logger.error("Error cancelling purchase", { error, purchaseId: req.params.id });
        return res.status(500).json({ error: "Failed to cancel purchase" });
    }
});
/**
 * Format a purchase record from snake_case DB columns to camelCase
 */
function formatPurchase(p) {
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
exports.default = router;
