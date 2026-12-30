// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Rejection Reason Routes
 * Handles CRUD for rejection reasons, stats, and custom reason mapping
 */

import { Router, Request, Response } from "express";
import { logger } from "../../../utils/logger";
import { requireAdmin } from "../../middleware/roleMiddleware";
import {
  getActiveRejectionReasons,
  getAllRejectionReasons,
  getRejectionReasonStats,
  getUnmappedCustomReasons,
  computeSimilaritySuggestions,
  mapCustomReasonToPreset,
  mapMultipleCustomReasonsToPreset,
  createRejectionReason,
  updateRejectionReason,
  toggleRejectionReasonStatus,
  deleteRejectionReason,
} from "../../../bot/services/rejectionReasonService";

const router = Router({ mergeParams: true });

/**
 * GET /api/moderation/rejection-reasons
 * Get rejection reasons (all for admin, active only for mods)
 */
router.get("/", async (req: Request, res: Response) => {
  try {
    const includeAll = req.query.all === "true";
    const reasons = includeAll
      ? await getAllRejectionReasons()
      : await getActiveRejectionReasons();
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
  } catch (error) {
    logger.error("[API] Error getting rejection reasons", { error });
    res.status(500).json({ error: "Failed to get rejection reasons" });
  }
});

/**
 * GET /api/moderation/rejection-reasons/stats
 * Get rejection reason usage statistics
 */
router.get(
  "/stats",
  requireAdmin,
  async (_req: Request, res: Response) => {
    try {
      const stats = await getRejectionReasonStats();
      res.json({ stats });
    } catch (error) {
      logger.error("[API] Error getting rejection reason stats", { error });
      res.status(500).json({ error: "Failed to get stats" });
    }
  }
);

/**
 * GET /api/moderation/rejection-reasons/unmapped-custom
 * Get all unmapped custom rejection reasons with similarity suggestions
 */
router.get(
  "/unmapped-custom",
  requireAdmin,
  async (_req: Request, res: Response) => {
    try {
      const [unmapped, allReasons] = await Promise.all([
        getUnmappedCustomReasons(),
        getAllRejectionReasons(),
      ]);

      const result = unmapped.map((custom) => ({
        reasonText: custom.reason_text,
        usageCount: custom.usage_count,
        firstUsedAt: custom.first_used_at,
        lastUsedAt: custom.last_used_at,
        suggestions: computeSimilaritySuggestions(custom.reason_text, allReasons),
      }));

      res.json({ unmappedReasons: result });
    } catch (error) {
      logger.error("[API] Error getting unmapped custom reasons", { error });
      res.status(500).json({ error: "Failed to get unmapped custom reasons" });
    }
  }
);

/**
 * POST /api/moderation/rejection-reasons/map-custom
 * Map all usage records of a custom reason text to a preset reason
 */
router.post(
  "/map-custom",
  requireAdmin,
  async (req: Request, res: Response) => {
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

      const updatedCount = await mapCustomReasonToPreset(
        customText,
        presetReasonId
      );

      logger.info("[API] Mapped custom rejection reason", {
        customText,
        presetReasonId,
        updatedCount,
        mappedBy: req.user?.telegram_id,
      });

      res.json({ success: true, updatedCount });
    } catch (error) {
      if ((error as Error).message === "Preset reason not found") {
        res.status(404).json({ error: "Preset reason not found" });
        return;
      }
      logger.error("[API] Error mapping custom rejection reason", { error });
      res.status(500).json({ error: "Failed to map custom rejection reason" });
    }
  }
);

/**
 * POST /api/moderation/rejection-reasons/map-custom-bulk
 * Map multiple custom reason texts to a single preset reason
 */
router.post(
  "/map-custom-bulk",
  requireAdmin,
  async (req: Request, res: Response) => {
    try {
      const { customTexts, presetReasonId } = req.body;

      if (!Array.isArray(customTexts) || customTexts.length === 0 || !customTexts.every((t: any) => typeof t === 'string' && t.length > 0)) {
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

      const updatedCount = await mapMultipleCustomReasonsToPreset(
        customTexts,
        presetReasonId
      );

      logger.info("[API] Bulk mapped custom rejection reasons", {
        customTexts,
        presetReasonId,
        updatedCount,
        mappedBy: req.user?.telegram_id,
      });

      res.json({ success: true, updatedCount });
    } catch (error) {
      if ((error as Error).message === "Preset reason not found") {
        res.status(404).json({ error: "Preset reason not found" });
        return;
      }
      logger.error("[API] Error bulk mapping custom rejection reasons", { error });
      res.status(500).json({ error: "Failed to map custom rejection reasons" });
    }
  }
);

/**
 * POST /api/moderation/rejection-reasons
 * Create a new rejection reason
 */
router.post(
  "/",
  requireAdmin,
  async (req: Request, res: Response) => {
    try {
      const { text } = req.body;
      if (!text) {
        res.status(400).json({ error: "Text is required" });
        return;
      }

      const adminTelegramId = req.user?.telegram_id ?? 0;
      const reason = await createRejectionReason(text, adminTelegramId);

      if (!reason) {
        res
          .status(400)
          .json({
            error:
              "Failed to create reason. Text must be 3-200 chars and max 10 active reasons.",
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
    } catch (error) {
      logger.error("[API] Error creating rejection reason", { error });
      res.status(500).json({ error: "Failed to create rejection reason" });
    }
  }
);

/**
 * PUT /api/moderation/rejection-reasons/:id
 * Update a rejection reason
 */
router.put(
  "/:id",
  requireAdmin,
  async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const { text } = req.body;

      if (!text) {
        res.status(400).json({ error: "Text is required" });
        return;
      }

      const reason = await updateRejectionReason(Number(id), text);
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
    } catch (error) {
      logger.error("[API] Error updating rejection reason", { error });
      res.status(500).json({ error: "Failed to update rejection reason" });
    }
  }
);

/**
 * PATCH /api/moderation/rejection-reasons/:id/toggle
 * Toggle rejection reason active/inactive
 */
router.patch(
  "/:id/toggle",
  requireAdmin,
  async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const reason = await toggleRejectionReasonStatus(Number(id));

      if (!reason) {
        res
          .status(400)
          .json({
            error:
              "Failed to toggle. Reason not found or max 10 active limit reached.",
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
    } catch (error) {
      logger.error("[API] Error toggling rejection reason", { error });
      res.status(500).json({ error: "Failed to toggle rejection reason" });
    }
  }
);

/**
 * DELETE /api/moderation/rejection-reasons/:id
 * Delete a rejection reason (only if unused)
 */
router.delete(
  "/:id",
  requireAdmin,
  async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const deleted = await deleteRejectionReason(Number(id));

      if (!deleted) {
        res
          .status(400)
          .json({
            error:
              "Cannot delete. Reason not found or has been used in rejections.",
          });
        return;
      }

      res.json({ success: true });
    } catch (error) {
      logger.error("[API] Error deleting rejection reason", { error });
      res.status(500).json({ error: "Failed to delete rejection reason" });
    }
  }
);

export default router;
