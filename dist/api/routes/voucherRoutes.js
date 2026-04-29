"use strict";
/**
 * Voucher Routes
 * Manage archive vouchers (generate, list, revoke, stats)
 */
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const logger_1 = require("../../utils/logger");
const authMiddleware_1 = require("../middleware/authMiddleware");
const roleMiddleware_1 = require("../middleware/roleMiddleware");
const voucherService_1 = require("../../bot/services/voucherService");
const router = (0, express_1.Router)();
// All routes require authentication and admin role
router.use(authMiddleware_1.requireAuthOrApiKey);
router.use(roleMiddleware_1.requireAdmin);
/**
 * GET /api/vouchers
 * List vouchers with optional filters and pagination
 */
router.get("/", async (req, res) => {
    try {
        const { status, page = "1", limit = "20", } = req.query;
        const pageNum = Math.max(1, parseInt(page) || 1);
        const limitNum = Math.min(100, Math.max(1, parseInt(limit) || 20));
        const offset = (pageNum - 1) * limitNum;
        const filters = { limit: limitNum, offset };
        if (status && ["unused", "redeemed", "revoked", "expired"].includes(status)) {
            filters.status = status;
        }
        const [vouchers, total] = await Promise.all([
            (0, voucherService_1.listVouchers)(filters),
            (0, voucherService_1.countVouchers)(filters),
        ]);
        res.json({
            vouchers: vouchers.map(formatVoucher),
            total,
            page: pageNum,
            limit: limitNum,
            hasMore: offset + vouchers.length < total,
        });
    }
    catch (error) {
        logger_1.logger.error("[API] Error listing vouchers", { error });
        res.status(500).json({ error: "Failed to list vouchers" });
    }
});
/**
 * GET /api/vouchers/stats
 * Get voucher counts by status
 */
router.get("/stats", async (_req, res) => {
    try {
        const stats = await (0, voucherService_1.getVoucherStats)();
        res.json({
            unused: stats.unused || 0,
            redeemed: stats.redeemed || 0,
            revoked: stats.revoked || 0,
            expired: stats.expired || 0,
        });
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting voucher stats", { error });
        res.status(500).json({ error: "Failed to get voucher stats" });
    }
});
/**
 * GET /api/vouchers/redemption-history
 * Get recent voucher redemptions
 */
router.get("/redemption-history", async (req, res) => {
    try {
        const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 20));
        const history = await (0, voucherService_1.getVoucherRedemptionHistory)(limit);
        res.json({ history });
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting redemption history", { error });
        res.status(500).json({ error: "Failed to get redemption history" });
    }
});
/**
 * GET /api/vouchers/:id
 * Get a single voucher by ID
 */
router.get("/:id", async (req, res) => {
    try {
        const id = parseInt(req.params.id);
        if (isNaN(id)) {
            return res.status(400).json({ error: "Invalid voucher ID" });
        }
        const voucher = await (0, voucherService_1.getVoucherById)(id);
        if (!voucher) {
            return res.status(404).json({ error: "Voucher not found" });
        }
        return res.json({ voucher: formatVoucher(voucher) });
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting voucher", { error });
        return res.status(500).json({ error: "Failed to get voucher" });
    }
});
/**
 * POST /api/vouchers
 * Generate new vouchers
 */
router.post("/", async (req, res) => {
    try {
        const { count = 1, expiresInDays, notes } = req.body;
        const countNum = Math.min(100, Math.max(1, parseInt(count) || 1));
        if (expiresInDays !== undefined && expiresInDays !== null) {
            const days = parseInt(expiresInDays);
            if (isNaN(days) || days < 1 || days > 365) {
                return res.status(400).json({ error: "Expiry must be between 1 and 365 days" });
            }
        }
        const userId = req.user?.id;
        if (!userId) {
            return res.status(401).json({ error: "User not authenticated" });
        }
        const vouchers = await (0, voucherService_1.createVouchers)({
            createdByUserId: userId,
            count: countNum,
            expiresInDays: expiresInDays ? parseInt(expiresInDays) : undefined,
            notes: notes?.trim() || undefined,
        });
        return res.status(201).json({
            vouchers: vouchers.map(formatVoucher),
            count: vouchers.length,
        });
    }
    catch (error) {
        logger_1.logger.error("[API] Error generating vouchers", { error });
        return res.status(500).json({ error: "Failed to generate vouchers" });
    }
});
/**
 * POST /api/vouchers/:id/revoke
 * Revoke an unused voucher
 */
router.post("/:id/revoke", async (req, res) => {
    try {
        const id = parseInt(req.params.id);
        if (isNaN(id)) {
            return res.status(400).json({ error: "Invalid voucher ID" });
        }
        const success = await (0, voucherService_1.revokeVoucher)(id);
        if (!success) {
            return res.status(400).json({ error: "Voucher cannot be revoked (may already be redeemed or revoked)" });
        }
        return res.json({ success: true });
    }
    catch (error) {
        logger_1.logger.error("[API] Error revoking voucher", { error });
        return res.status(500).json({ error: "Failed to revoke voucher" });
    }
});
/**
 * Format a voucher record for API response
 */
function formatVoucher(v) {
    return {
        id: v.id,
        code: v.code,
        status: v.status,
        createdByUserId: v.created_by_user_id,
        creatorAlias: v.creator_alias || null,
        redeemedByUserId: v.redeemed_by_user_id || null,
        redeemerAlias: v.redeemer_alias || null,
        redeemedAt: v.redeemed_at || null,
        purchaseId: v.purchase_id || null,
        expiresAt: v.expires_at || null,
        notes: v.notes || null,
        createdAt: v.created_at,
    };
}
exports.default = router;
