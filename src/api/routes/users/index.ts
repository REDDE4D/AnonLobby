// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * User Management Routes
 * CRUD operations for user management
 *
 * Mounts all user sub-routers with shared authentication middleware.
 */

import { Router } from "express";
import { requireAuthOrApiKey } from "../../middleware/authMiddleware";
import { requireMod } from "../../middleware/roleMiddleware";

import userListRoutes from "./userListRoutes";
import archiveRoutes from "./archiveRoutes";
import userTransferRoutes from "./userTransferRoutes";
import userPermanentDeleteRoutes from "./userPermanentDeleteRoutes";
import userDetailRoutes from "./userDetailRoutes";
import userModerationRoutes from "./userModerationRoutes";
import userRelationsRoutes from "./userRelationsRoutes";
import userActionsRoutes from "./userActionsRoutes";

const router = Router();

// All routes require authentication (session or API key) and moderator role
router.use(requireAuthOrApiKey);
router.use(requireMod);

// Mount sub-routers
// IMPORTANT: Routes with static path segments (e.g., /search-all, /inactive, /archived)
// MUST be mounted before routes with dynamic parameters (e.g., /:id) to prevent
// Express from matching static segments as parameter values.

// User list routes: GET /, GET /search-all, GET /inactive, POST /inactive/bulk-delete
router.use("/", userListRoutes);

// Archive routes: GET /archived, GET /archived/:archiveId, cooldown, restore, media-activity
router.use("/archived", archiveRoutes);

// User transfer routes: GET /by-telegram-id/:telegramId, POST /import-profile
router.use("/", userTransferRoutes);

// User detail routes: GET /:id, GET /:id/raw, PATCH /:id/raw, GET /:id/media-activity
router.use("/", userDetailRoutes);

// User moderation routes: role, whitelist, ban/unban, warn, warnings, mute/unmute, history, delete
router.use("/", userModerationRoutes);

// User permanent delete routes: DELETE /:id/permanent-delete
router.use("/", userPermanentDeleteRoutes);

// User relations routes: blocks, flags, approval-history, telegram-info, introduction, removals, archives
router.use("/", userRelationsRoutes);

// User actions routes: send-message, check-status, reset-quota, notes
router.use("/", userActionsRoutes);

export default router;
