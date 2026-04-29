"use strict";
/**
 * Moderation Routes Index
 * Mounts all moderation sub-routers under /api/moderation
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const authMiddleware_1 = require("../../middleware/authMiddleware");
const roleMiddleware_1 = require("../../middleware/roleMiddleware");
const approvalRoutes_1 = __importDefault(require("./approvalRoutes"));
const flagRoutes_1 = __importDefault(require("./flagRoutes"));
const actionRoutes_1 = __importDefault(require("./actionRoutes"));
const casesRoutes_1 = __importDefault(require("./casesRoutes"));
const rejectionReasonRoutes_1 = __importDefault(require("./rejectionReasonRoutes"));
const mediaRoutes_1 = __importDefault(require("./mediaRoutes"));
const autoModRoutes_1 = __importDefault(require("./autoModRoutes"));
const router = (0, express_1.Router)();
// All routes require authentication (session or API key) and moderator role
router.use(authMiddleware_1.requireAuthOrApiKey);
router.use(roleMiddleware_1.requireMod);
// Mount sub-routers
router.use("/approvals", approvalRoutes_1.default);
router.use("/flags", flagRoutes_1.default);
router.use("/rejection-reasons", rejectionReasonRoutes_1.default);
// Action routes: /actions and /moderators are mounted at root level
router.use(actionRoutes_1.default);
// Cases routes: /cases (unified warnings + bans with evidence)
router.use(casesRoutes_1.default);
// Media routes: /approvals/:id/media, /media/:fileId, /blocked-media
router.use(mediaRoutes_1.default);
// Auto-moderation routes: /ban-by-identifier, /preban
router.use(autoModRoutes_1.default);
exports.default = router;
