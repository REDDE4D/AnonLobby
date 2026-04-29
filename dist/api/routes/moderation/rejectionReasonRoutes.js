"use strict";
/**
 * Rejection Reason Routes
 * Handles CRUD for rejection reasons, stats, and custom reason mapping
 */
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const logger_1 = require("../../../utils/logger");
const roleMiddleware_1 = require("../../middleware/roleMiddleware");
const rejectionReasonService_1 = require("../../../bot/services/rejectionReasonService");
const router = (0, express_1.Router)({ mergeParams: true });
/**
 * GET /api/moderation/rejection-reasons
 * Get rejection reasons (all for admin, active only for mods)
 */
router.get("/", async (req, res) => {
    try {
        const includeAll = req.query.all === "true";
        const reasons = includeAll
            ? await (0, rejectionReasonService_1.getAllRejectionReasons)()
            : await (0, rejectionReasonService_1.getActiveRejectionReasons)();
        res.json({
            reasons: reasons.map((r) => ({
                id: r.id,
                text: r.reason_text,
                isActive: r.is_active,
                displayOrder: r.display_order,
                createdAt: r.created_at,
                updatedAt: r.updated_at,
            })),
        });
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting rejection reasons", { error });
        res.status(500).json({ error: "Failed to get rejection reasons" });
    }
});
/**
 * GET /api/moderation/rejection-reasons/stats
 * Get rejection reason usage statistics
 */
router.get("/stats", roleMiddleware_1.requireAdmin, async (_req, res) => {
    try {
        const stats = await (0, rejectionReasonService_1.getRejectionReasonStats)();
        res.json({ stats });
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting rejection reason stats", { error });
        res.status(500).json({ error: "Failed to get stats" });
    }
});
/**
 * GET /api/moderation/rejection-reasons/unmapped-custom
 * Get all unmapped custom rejection reasons with similarity suggestions
 */
router.get("/unmapped-custom", roleMiddleware_1.requireAdmin, async (_req, res) => {
    try {
        const [unmapped, allReasons] = await Promise.all([
            (0, rejectionReasonService_1.getUnmappedCustomReasons)(),
            (0, rejectionReasonService_1.getAllRejectionReasons)(),
        ]);
        const result = unmapped.map((custom) => ({
            reasonText: custom.reason_text,
            usageCount: custom.usage_count,
            firstUsedAt: custom.first_used_at,
            lastUsedAt: custom.last_used_at,
            suggestions: (0, rejectionReasonService_1.computeSimilaritySuggestions)(custom.reason_text, allReasons),
        }));
        res.json({ unmappedReasons: result });
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting unmapped custom reasons", { error });
        res.status(500).json({ error: "Failed to get unmapped custom reasons" });
    }
});
/**
 * POST /api/moderation/rejection-reasons/map-custom
 * Map all usage records of a custom reason text to a preset reason
 */
router.post("/map-custom", roleMiddleware_1.requireAdmin, async (req, res) => {
    try {
        const { customText, presetReasonId } = req.body;
        if (!customText || typeof customText !== "string") {
            res.status(400).json({ error: "customText is required" });
            return;
        }
        if (!presetReasonId || typeof presetReasonId !== "number") {
            res.status(400).json({ error: "presetReasonId is required" });
            return;
        }
        const updatedCount = await (0, rejectionReasonService_1.mapCustomReasonToPreset)(customText, presetReasonId);
        logger_1.logger.info("[API] Mapped custom rejection reason", {
            customText,
            presetReasonId,
            updatedCount,
            mappedBy: req.user?.telegram_id,
        });
        res.json({ success: true, updatedCount });
    }
    catch (error) {
        if (error.message === "Preset reason not found") {
            res.status(404).json({ error: "Preset reason not found" });
            return;
        }
        logger_1.logger.error("[API] Error mapping custom rejection reason", { error });
        res.status(500).json({ error: "Failed to map custom rejection reason" });
    }
});
/**
 * POST /api/moderation/rejection-reasons/map-custom-bulk
 * Map multiple custom reason texts to a single preset reason
 */
router.post("/map-custom-bulk", roleMiddleware_1.requireAdmin, async (req, res) => {
    try {
        const { customTexts, presetReasonId } = req.body;
        if (!Array.isArray(customTexts) || customTexts.length === 0 || !customTexts.every((t) => typeof t === 'string' && t.length > 0)) {
            res.status(400).json({ error: "customTexts must be a non-empty array of strings" });
            return;
        }
        if (customTexts.length > 50) {
            res.status(400).json({ error: "Cannot map more than 50 custom reasons at once" });
            return;
        }
        if (!presetReasonId || typeof presetReasonId !== "number") {
            res.status(400).json({ error: "presetReasonId is required" });
            return;
        }
        const updatedCount = await (0, rejectionReasonService_1.mapMultipleCustomReasonsToPreset)(customTexts, presetReasonId);
        logger_1.logger.info("[API] Bulk mapped custom rejection reasons", {
            customTexts,
            presetReasonId,
            updatedCount,
            mappedBy: req.user?.telegram_id,
        });
        res.json({ success: true, updatedCount });
    }
    catch (error) {
        if (error.message === "Preset reason not found") {
            res.status(404).json({ error: "Preset reason not found" });
            return;
        }
        logger_1.logger.error("[API] Error bulk mapping custom rejection reasons", { error });
        res.status(500).json({ error: "Failed to map custom rejection reasons" });
    }
});
/**
 * POST /api/moderation/rejection-reasons
 * Create a new rejection reason
 */
router.post("/", roleMiddleware_1.requireAdmin, async (req, res) => {
    try {
        const { text } = req.body;
        if (!text) {
            res.status(400).json({ error: "Text is required" });
            return;
        }
        const adminTelegramId = req.user?.telegram_id ?? 0;
        const reason = await (0, rejectionReasonService_1.createRejectionReason)(text, adminTelegramId);
        if (!reason) {
            res
                .status(400)
                .json({
                error: "Failed to create reason. Text must be 3-200 chars and max 10 active reasons.",
            });
            return;
        }
        res.json({
            id: reason.id,
            text: reason.reason_text,
            isActive: reason.is_active,
            displayOrder: reason.display_order,
            createdAt: reason.created_at,
            updatedAt: reason.updated_at,
        });
    }
    catch (error) {
        logger_1.logger.error("[API] Error creating rejection reason", { error });
        res.status(500).json({ error: "Failed to create rejection reason" });
    }
});
/**
 * PUT /api/moderation/rejection-reasons/:id
 * Update a rejection reason
 */
router.put("/:id", roleMiddleware_1.requireAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        const { text } = req.body;
        if (!text) {
            res.status(400).json({ error: "Text is required" });
            return;
        }
        const reason = await (0, rejectionReasonService_1.updateRejectionReason)(Number(id), text);
        if (!reason) {
            res
                .status(400)
                .json({ error: "Failed to update. Text must be 3-200 chars." });
            return;
        }
        res.json({
            id: reason.id,
            text: reason.reason_text,
            isActive: reason.is_active,
            displayOrder: reason.display_order,
            createdAt: reason.created_at,
            updatedAt: reason.updated_at,
        });
    }
    catch (error) {
        logger_1.logger.error("[API] Error updating rejection reason", { error });
        res.status(500).json({ error: "Failed to update rejection reason" });
    }
});
/**
 * PATCH /api/moderation/rejection-reasons/:id/toggle
 * Toggle rejection reason active/inactive
 */
router.patch("/:id/toggle", roleMiddleware_1.requireAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        const reason = await (0, rejectionReasonService_1.toggleRejectionReasonStatus)(Number(id));
        if (!reason) {
            res
                .status(400)
                .json({
                error: "Failed to toggle. Reason not found or max 10 active limit reached.",
            });
            return;
        }
        res.json({
            id: reason.id,
            text: reason.reason_text,
            isActive: reason.is_active,
            displayOrder: reason.display_order,
            createdAt: reason.created_at,
            updatedAt: reason.updated_at,
        });
    }
    catch (error) {
        logger_1.logger.error("[API] Error toggling rejection reason", { error });
        res.status(500).json({ error: "Failed to toggle rejection reason" });
    }
});
/**
 * DELETE /api/moderation/rejection-reasons/:id
 * Delete a rejection reason (only if unused)
 */
router.delete("/:id", roleMiddleware_1.requireAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        const deleted = await (0, rejectionReasonService_1.deleteRejectionReason)(Number(id));
        if (!deleted) {
            res
                .status(400)
                .json({
                error: "Cannot delete. Reason not found or has been used in rejections.",
            });
            return;
        }
        res.json({ success: true });
    }
    catch (error) {
        logger_1.logger.error("[API] Error deleting rejection reason", { error });
        res.status(500).json({ error: "Failed to delete rejection reason" });
    }
});
exports.default = router;
