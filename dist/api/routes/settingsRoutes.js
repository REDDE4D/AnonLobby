"use strict";
/**
 * Settings Routes
 * Manage bot settings
 */
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const logger_1 = require("../../utils/logger");
const authMiddleware_1 = require("../middleware/authMiddleware");
const roleMiddleware_1 = require("../middleware/roleMiddleware");
const settingsService_1 = require("../../bot/services/settingsService");
const settingsManager_1 = require("../../utils/settingsManager");
const router = (0, express_1.Router)();
// All routes require authentication (session or API key)
router.use(authMiddleware_1.requireAuthOrApiKey);
/**
 * GET /api/settings
 * Get all settings grouped by category
 */
router.get("/", roleMiddleware_1.requireAdmin, async (_req, res) => {
    try {
        const grouped = await (0, settingsService_1.getSettingsGroupedByCategory)();
        // Transform to a cleaner format
        const result = {};
        for (const [category, settings] of Object.entries(grouped)) {
            result[category] = settings.map((s) => ({
                key: s.key,
                value: (0, settingsService_1.parseSettingValue)(s),
                type: s.type,
                description: s.description,
                minValue: s.min_value,
                maxValue: s.max_value,
                updatedAt: s.updated_at,
            }));
        }
        res.json({ settings: result });
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting settings", { error });
        res.status(500).json({ error: "Failed to get settings" });
    }
});
/**
 * GET /api/settings/:key
 * Get a single setting
 */
router.get("/:key", roleMiddleware_1.requireAdmin, async (req, res) => {
    try {
        const { key } = req.params;
        const setting = await (0, settingsService_1.getSetting)(key);
        if (!setting) {
            res.status(404).json({ error: "Setting not found" });
            return;
        }
        res.json({
            key: setting.key,
            value: (0, settingsService_1.parseSettingValue)(setting),
            type: setting.type,
            description: setting.description,
            category: setting.category,
            minValue: setting.min_value,
            maxValue: setting.max_value,
            updatedAt: setting.updated_at,
        });
    }
    catch (error) {
        logger_1.logger.error("[API] Error getting setting", { error });
        res.status(500).json({ error: "Failed to get setting" });
    }
});
/**
 * PUT /api/settings/:key
 * Update a single setting
 */
router.put("/:key", roleMiddleware_1.requireAdmin, async (req, res) => {
    try {
        const { key } = req.params;
        const { value } = req.body;
        if (value === undefined) {
            res.status(400).json({ error: "Value is required" });
            return;
        }
        // Get admin's telegram ID for audit
        // When using dashboard API key auth, req.user might be undefined if user lookup failed
        // In that case, use 0 as a fallback (indicates dashboard API key auth without user context)
        const adminTelegramId = req.user?.telegram_id ?? 0;
        const updated = await (0, settingsService_1.updateSetting)(key, value, adminTelegramId);
        // Refresh settings manager cache
        await settingsManager_1.settingsManager.refresh();
        logger_1.logger.info("[API] Setting updated", {
            key,
            value,
            updatedBy: adminTelegramId || "dashboard-api-key",
        });
        res.json({
            success: true,
            key: updated.key,
            value: (0, settingsService_1.parseSettingValue)(updated),
        });
    }
    catch (error) {
        logger_1.logger.error("[API] Error updating setting", { error });
        const errorMessage = error instanceof Error ? error.message : "Failed to update setting";
        res.status(400).json({ error: errorMessage });
    }
});
/**
 * POST /api/settings/refresh
 * Force refresh the settings cache
 */
router.post("/refresh", roleMiddleware_1.requireAdmin, async (_req, res) => {
    try {
        await settingsManager_1.settingsManager.refresh();
        res.json({ success: true });
    }
    catch (error) {
        logger_1.logger.error("[API] Error refreshing settings", { error });
        res.status(500).json({ error: "Failed to refresh settings" });
    }
});
exports.default = router;
