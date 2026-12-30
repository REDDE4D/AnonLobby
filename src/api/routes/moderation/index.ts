// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Moderation Routes Index
 * Mounts all moderation sub-routers under /api/moderation
 */

import { Router } from "express";
import { requireAuthOrApiKey } from "../../middleware/authMiddleware";
import { requireMod } from "../../middleware/roleMiddleware";

import approvalRoutes from "./approvalRoutes";
import flagRoutes from "./flagRoutes";
import actionRoutes from "./actionRoutes";
import casesRoutes from "./casesRoutes";
import rejectionReasonRoutes from "./rejectionReasonRoutes";
import mediaRoutes from "./mediaRoutes";
import autoModRoutes from "./autoModRoutes";
import disputeRoutes from "./disputeRoutes";
import dedupeRoutes from "./dedupeRoutes";
import approvalHistoryRoutes from "./approvalHistoryRoutes";

const router = Router();

// All routes require authentication (session or API key) and moderator role
router.use(requireAuthOrApiKey);
router.use(requireMod);

// Mount sub-routers
router.use("/approvals", approvalRoutes);
router.use("/flags", flagRoutes);
router.use("/rejection-reasons", rejectionReasonRoutes);

// Action routes: /actions and /moderators are mounted at root level
router.use(actionRoutes);

// Cases routes: /cases (unified warnings + bans with evidence)
router.use(casesRoutes);

// Media routes: /approvals/:id/media, /media/:fileId, /blocked-media
router.use(mediaRoutes);

// Auto-moderation routes: /ban-by-identifier, /preban
router.use(autoModRoutes);

// Dispute routes: /disputes, /disputes/count, /disputes/:id/{confirm|whitelist|dismiss}
router.use("/disputes", disputeRoutes);

// Dedupe admin routes: /dedupe/clear (admin-only clean slate)
router.use("/dedupe", dedupeRoutes);

// Approval history routes: /approval-history (read) + Phase 2 actions
router.use(approvalHistoryRoutes);

export default router;
