"use strict";
/**
 * User Management Routes
 * CRUD operations for user management
 *
 * Mounts all user sub-routers with shared authentication middleware.
 */
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const authMiddleware_1 = require("../../middleware/authMiddleware");
const roleMiddleware_1 = require("../../middleware/roleMiddleware");
const userListRoutes_1 = __importDefault(require("./userListRoutes"));
const archiveRoutes_1 = __importDefault(require("./archiveRoutes"));
const userTransferRoutes_1 = __importDefault(require("./userTransferRoutes"));
const userPermanentDeleteRoutes_1 = __importDefault(require("./userPermanentDeleteRoutes"));
const userDetailRoutes_1 = __importDefault(require("./userDetailRoutes"));
const userModerationRoutes_1 = __importDefault(require("./userModerationRoutes"));
const userRelationsRoutes_1 = __importDefault(require("./userRelationsRoutes"));
const userActionsRoutes_1 = __importDefault(require("./userActionsRoutes"));
const router = (0, express_1.Router)();
// All routes require authentication (session or API key) and moderator role
router.use(authMiddleware_1.requireAuthOrApiKey);
router.use(roleMiddleware_1.requireMod);
// Mount sub-routers
// IMPORTANT: Routes with static path segments (e.g., /search-all, /inactive, /archived)
// MUST be mounted before routes with dynamic parameters (e.g., /:id) to prevent
// Express from matching static segments as parameter values.
// User list routes: GET /, GET /search-all, GET /inactive, POST /inactive/bulk-delete
router.use("/", userListRoutes_1.default);
// Archive routes: GET /archived, GET /archived/:archiveId, cooldown, restore, media-activity
router.use("/archived", archiveRoutes_1.default);
// User transfer routes: GET /by-telegram-id/:telegramId, POST /import-profile
router.use("/", userTransferRoutes_1.default);
// User detail routes: GET /:id, GET /:id/raw, PATCH /:id/raw, GET /:id/media-activity
router.use("/", userDetailRoutes_1.default);
// User moderation routes: role, whitelist, ban/unban, warn, warnings, mute/unmute, history, delete
router.use("/", userModerationRoutes_1.default);
// User permanent delete routes: DELETE /:id/permanent-delete
router.use("/", userPermanentDeleteRoutes_1.default);
// User relations routes: blocks, flags, approval-history, telegram-info, introduction, removals, archives
router.use("/", userRelationsRoutes_1.default);
// User actions routes: send-message, check-status, reset-quota, notes
router.use("/", userActionsRoutes_1.default);
exports.default = router;
