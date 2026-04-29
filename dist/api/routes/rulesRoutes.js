"use strict";
/**
 * Rules Routes
 * Manage lobby rules
 */
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const logger_1 = require("../../utils/logger");
const authMiddleware_1 = require("../middleware/authMiddleware");
const roleMiddleware_1 = require("../middleware/roleMiddleware");
const rulesService_1 = require("../../bot/services/rulesService");
const router = (0, express_1.Router)();
// All routes require authentication
router.use(authMiddleware_1.requireAuthOrApiKey);
/**
 * GET /api/rules
 * Get all rules (including inactive)
 */
router.get("/", async (_req, res) => {
    try {
        const rules = await (0, rulesService_1.getAllRules)();
        res.json({
            rules: rules.map((r) => ({
                id: r.id,
                ruleNumber: r.rule_number,
                icon: r.icon,
                title: r.title,
                description: r.description,
                isActive: r.is_active,
                createdAt: r.created_at,
                updatedAt: r.updated_at,
            })),
        });
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting rules", { error });
        res.status(500).json({ error: "Failed to get rules" });
    }
});
/**
 * POST /api/rules
 * Create a new rule
 */
router.post("/", roleMiddleware_1.requireAdmin, async (req, res) => {
    try {
        const { ruleNumber, icon, title, description } = req.body;
        if (!title || !description) {
            res.status(400).json({ error: "Title and description are required" });
            return;
        }
        const rule = await (0, rulesService_1.createRule)(ruleNumber || 0, icon || "📌", title, description);
        res.json({
            id: rule.id,
            ruleNumber: rule.rule_number,
            icon: rule.icon,
            title: rule.title,
            description: rule.description,
            isActive: rule.is_active,
            createdAt: rule.created_at,
            updatedAt: rule.updated_at,
        });
    }
    catch (error) {
        logger_1.logger.error("[API] Error creating rule", { error });
        res.status(500).json({ error: "Failed to create rule" });
    }
});
/**
 * PUT /api/rules/:id
 * Update a rule
 */
router.put("/:id", roleMiddleware_1.requireAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        const { icon, title, description } = req.body;
        if (!title || !description) {
            res.status(400).json({ error: "Title and description are required" });
            return;
        }
        const rule = await (0, rulesService_1.updateRule)(Number(id), icon || "📌", title, description);
        res.json({
            id: rule.id,
            ruleNumber: rule.rule_number,
            icon: rule.icon,
            title: rule.title,
            description: rule.description,
            isActive: rule.is_active,
            createdAt: rule.created_at,
            updatedAt: rule.updated_at,
        });
    }
    catch (error) {
        logger_1.logger.error("[API] Error updating rule", { error });
        const msg = error instanceof Error ? error.message : "Failed to update rule";
        res.status(400).json({ error: msg });
    }
});
/**
 * PATCH /api/rules/:id/toggle
 * Toggle a rule's active status
 */
router.patch("/:id/toggle", roleMiddleware_1.requireAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        const rule = await (0, rulesService_1.toggleRuleStatus)(Number(id));
        res.json({
            id: rule.id,
            ruleNumber: rule.rule_number,
            icon: rule.icon,
            title: rule.title,
            description: rule.description,
            isActive: rule.is_active,
            createdAt: rule.created_at,
            updatedAt: rule.updated_at,
        });
    }
    catch (error) {
        logger_1.logger.error("[API] Error toggling rule", { error });
        const msg = error instanceof Error ? error.message : "Failed to toggle rule";
        res.status(400).json({ error: msg });
    }
});
/**
 * DELETE /api/rules/:id
 * Delete a rule
 */
router.delete("/:id", roleMiddleware_1.requireAdmin, async (req, res) => {
    try {
        const { id } = req.params;
        const deleted = await (0, rulesService_1.deleteRule)(Number(id));
        if (!deleted) {
            res.status(404).json({ error: "Rule not found" });
            return;
        }
        res.json({ success: true });
    }
    catch (error) {
        logger_1.logger.error("[API] Error deleting rule", { error });
        res.status(500).json({ error: "Failed to delete rule" });
    }
});
/**
 * POST /api/rules/reorder
 * Reorder rules
 */
router.post("/reorder", roleMiddleware_1.requireAdmin, async (req, res) => {
    try {
        const { orders } = req.body;
        if (!Array.isArray(orders)) {
            res
                .status(400)
                .json({ error: "Orders must be an array of { id, ruleNumber }" });
            return;
        }
        for (const { id, ruleNumber } of orders) {
            await (0, rulesService_1.reorderRule)(id, ruleNumber);
        }
        const rules = await (0, rulesService_1.getAllRules)();
        res.json({
            rules: rules.map((r) => ({
                id: r.id,
                ruleNumber: r.rule_number,
                icon: r.icon,
                title: r.title,
                description: r.description,
                isActive: r.is_active,
                createdAt: r.created_at,
                updatedAt: r.updated_at,
            })),
        });
    }
    catch (error) {
        logger_1.logger.error("[API] Error reordering rules", { error });
        res.status(500).json({ error: "Failed to reorder rules" });
    }
});
exports.default = router;
