"use strict";
/**
 * Registration Routes
 * Provides bot information for multi-bot dashboard registration
 */
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const authMiddleware_1 = require("../middleware/authMiddleware");
const config_1 = require("../../utils/config");
const index_1 = require("../index");
const package_json_1 = require("../../../package.json");
const paymentService_1 = require("../../bot/services/paymentService");
const router = (0, express_1.Router)();
/**
 * GET /api/register/info
 * Returns bot metadata for dashboard registration
 * Protected by Dashboard API key
 */
router.get("/info", authMiddleware_1.verifyDashboardApiKey, async (_req, res) => {
    try {
        const bot = (0, index_1.getDashboardBot)();
        let botInfo = {};
        if (bot) {
            try {
                const me = await bot.api.getMe();
                botInfo = {
                    username: me.username,
                    firstName: me.first_name,
                };
            }
            catch (error) {
                // Bot may not be connected yet
            }
        }
        res.json({
            botUsername: botInfo.username,
            botFirstName: botInfo.firstName,
            lobbyName: config_1.config.lobbyName,
            version: package_json_1.version,
            features: {
                queueEnabled: config_1.config.queueEnabled,
                dashboardEnabled: config_1.config.dashboardEnabled,
                archivePaymentsEnabled: (0, paymentService_1.isArchivePaymentsEnabled)(),
            },
            environment: config_1.config.nodeEnv,
        });
    }
    catch (error) {
        console.error("[Registration] Error getting bot info:", error);
        res.status(500).json({ error: "Failed to get bot info" });
    }
});
exports.default = router;
