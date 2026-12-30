// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Rules Routes
 * Manage lobby rules
 */

import { Router, Request, Response } from "express";
import { logger } from "../../utils/logger";
import { requireAuthOrApiKey } from "../middleware/authMiddleware";
import { requireAdmin } from "../middleware/roleMiddleware";
import {
  getAllRules,
  createRule,
  updateRule,
  toggleRuleStatus,
  deleteRule,
  reorderRule,
} from "../../bot/services/rulesService";

const router = Router();

// All routes require authentication
router.use(requireAuthOrApiKey);

/**
 * GET /api/rules
 * Get all rules (including inactive)
 */
router.get("/", async (_req: Request, res: Response) => {
  try {
    const rules = await getAllRules();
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
  } catch (error) {
    logger.error("[API] Error getting rules", { error });
    res.status(500).json({ error: "Failed to get rules" });
  }
});

/**
 * POST /api/rules
 * Create a new rule
 */
router.post("/", requireAdmin, async (req: Request, res: Response) => {
  try {
    const { ruleNumber, icon, title, description } = req.body;

    if (!title || !description) {
      res.status(400).json({ error: "Title and description are required" });
      return;
    }

    const rule = await createRule(
      ruleNumber || 0,
      icon || "📌",
      title,
      description
    );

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
  } catch (error) {
    logger.error("[API] Error creating rule", { error });
    res.status(500).json({ error: "Failed to create rule" });
  }
});

/**
 * PUT /api/rules/:id
 * Update a rule
 */
router.put("/:id", requireAdmin, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { icon, title, description } = req.body;

    if (!title || !description) {
      res.status(400).json({ error: "Title and description are required" });
      return;
    }

    const rule = await updateRule(Number(id), icon || "📌", title, description);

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
  } catch (error) {
    logger.error("[API] Error updating rule", { error });
    const msg =
      error instanceof Error ? error.message : "Failed to update rule";
    res.status(400).json({ error: msg });
  }
});

/**
 * PATCH /api/rules/:id/toggle
 * Toggle a rule's active status
 */
router.patch(
  "/:id/toggle",
  requireAdmin,
  async (req: Request, res: Response) => {
    try {
      const { id } = req.params;
      const rule = await toggleRuleStatus(Number(id));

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
    } catch (error) {
      logger.error("[API] Error toggling rule", { error });
      const msg =
        error instanceof Error ? error.message : "Failed to toggle rule";
      res.status(400).json({ error: msg });
    }
  }
);

/**
 * DELETE /api/rules/:id
 * Delete a rule
 */
router.delete("/:id", requireAdmin, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const deleted = await deleteRule(Number(id));

    if (!deleted) {
      res.status(404).json({ error: "Rule not found" });
      return;
    }

    res.json({ success: true });
  } catch (error) {
    logger.error("[API] Error deleting rule", { error });
    res.status(500).json({ error: "Failed to delete rule" });
  }
});

/**
 * POST /api/rules/reorder
 * Reorder rules
 */
router.post("/reorder", requireAdmin, async (req: Request, res: Response) => {
  try {
    const { orders } = req.body;

    if (!Array.isArray(orders)) {
      res
        .status(400)
        .json({ error: "Orders must be an array of { id, ruleNumber }" });
      return;
    }

    for (const { id, ruleNumber } of orders) {
      await reorderRule(id, ruleNumber);
    }

    const rules = await getAllRules();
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
  } catch (error) {
    logger.error("[API] Error reordering rules", { error });
    res.status(500).json({ error: "Failed to reorder rules" });
  }
});

export default router;
