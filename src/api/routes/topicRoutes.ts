// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Topic API Routes
 *
 * CRUD endpoints for lobby topic management.
 * All routes require authentication; state-changing routes require admin.
 */

import { Router, Request, Response } from "express";
import { logger } from "../../utils/logger";
import { requireAuthOrApiKey } from "../middleware/authMiddleware";
import { requireAdmin } from "../middleware/roleMiddleware";
import * as topicService from "../../bot/services/topicService";
import { settingsManager } from "../../utils/settingsManager";

const router = Router();

// All routes require authentication
router.use(requireAuthOrApiKey);

/**
 * GET / - List all topics with user counts
 */
router.get("/", async (_req: Request, res: Response) => {
  try {
    const topics = await topicService.getAllTopics();
    const topicsWithCounts = await Promise.all(
      topics.map(async (topic) => ({
        ...topic,
        userCount: await topicService.getTopicUserCount(topic.id),
      }))
    );

    res.json({
      topics: topicsWithCounts,
      topicsEnabled: settingsManager.getTopicsEnabled(),
    });
  } catch (error) {
    logger.error("[API] Error listing topics", { error });
    res.status(500).json({ error: "Failed to list topics" });
  }
});

/**
 * GET /:id - Get a single topic
 */
router.get("/:id", async (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) {
      res.status(400).json({ error: "Invalid topic ID" });
      return;
    }

    const topic = await topicService.getTopicById(id);
    if (!topic) {
      res.status(404).json({ error: "Topic not found" });
      return;
    }

    const userCount = await topicService.getTopicUserCount(id);
    res.json({ ...topic, userCount });
  } catch (error) {
    logger.error("[API] Error fetching topic", { error });
    res.status(500).json({ error: "Failed to fetch topic" });
  }
});

/**
 * POST / - Create a new topic
 */
router.post("/", requireAdmin, async (req: Request, res: Response) => {
  try {
    const { name, icon_color, icon_custom_emoji_id, is_admin_only, allow_whitelisted } = req.body;

    if (!name || typeof name !== "string") {
      res.status(400).json({ error: "Topic name is required" });
      return;
    }

    if (name.length < 3 || name.length > 64) {
      res.status(400).json({ error: "Topic name must be 3-64 characters" });
      return;
    }

    // Check for duplicate name
    const existing = await topicService.getAllTopics();
    if (existing.some((t) => t.name.toLowerCase() === name.toLowerCase())) {
      res.status(409).json({ error: `Topic "${name}" already exists` });
      return;
    }

    const topic = await topicService.createTopic(
      name,
      icon_color,
      icon_custom_emoji_id,
      is_admin_only ?? false,
      req.user?.id ?? null,
      allow_whitelisted ?? false
    );

    // Auto-sync to all users if topics are enabled
    if (settingsManager.getTopicsEnabled()) {
      try {
        const { enqueueAdminOpsJob } = await import("../../queue");
        await enqueueAdminOpsJob({
          adminUserId: req.user?.id ?? 0,
          adminChatId: 0,
          adminAlias: req.user?.alias ?? "Dashboard",
          operation: "syncTopics",
          data: { topicIds: [topic.id] },
          createdAt: Date.now(),
        });
        logger.info(`[API] Auto-queued sync for new topic "${name}" (id=${topic.id})`);
      } catch (syncError) {
        logger.error("[API] Failed to auto-queue sync for new topic", { syncError });
      }
    }

    res.status(201).json(topic);
  } catch (error) {
    logger.error("[API] Error creating topic", { error });
    res.status(500).json({ error: "Failed to create topic" });
  }
});

/**
 * PUT /reorder - Reorder topics
 */
router.put("/reorder", requireAdmin, async (req: Request, res: Response) => {
  try {
    const { orderedIds } = req.body;

    if (!Array.isArray(orderedIds) || orderedIds.some((id: any) => typeof id !== "number")) {
      res.status(400).json({ error: "orderedIds must be an array of numbers" });
      return;
    }

    await topicService.reorderTopics(orderedIds);
    res.json({ success: true });
  } catch (error) {
    logger.error("[API] Error reordering topics", { error });
    res.status(500).json({ error: "Failed to reorder topics" });
  }
});

/**
 * PUT /:id - Update a topic
 */
router.put("/:id", requireAdmin, async (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) {
      res.status(400).json({ error: "Invalid topic ID" });
      return;
    }

    const existing = await topicService.getTopicById(id);
    if (!existing) {
      res.status(404).json({ error: "Topic not found" });
      return;
    }

    const { name, is_admin_only, allow_whitelisted, display_order } = req.body;

    // Validate name if provided
    if (name !== undefined) {
      if (typeof name !== "string" || name.length < 3 || name.length > 64) {
        res.status(400).json({ error: "Topic name must be 3-64 characters" });
        return;
      }

      // Check for duplicate name (excluding current)
      const allTopics = await topicService.getAllTopics();
      if (
        allTopics.some(
          (t) => t.id !== id && t.name.toLowerCase() === name.toLowerCase()
        )
      ) {
        res.status(409).json({ error: `Topic "${name}" already exists` });
        return;
      }
    }

    const updates: Record<string, any> = {};
    if (name !== undefined) updates.name = name;
    if (is_admin_only !== undefined) updates.is_admin_only = is_admin_only;
    if (allow_whitelisted !== undefined) updates.allow_whitelisted = allow_whitelisted;
    if (display_order !== undefined) updates.display_order = display_order;

    const topic = await topicService.updateTopic(id, updates);
    res.json(topic);
  } catch (error) {
    logger.error("[API] Error updating topic", { error });
    res.status(500).json({ error: "Failed to update topic" });
  }
});

/**
 * DELETE /:id - Delete a topic
 */
router.delete("/:id", requireAdmin, async (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) {
      res.status(400).json({ error: "Invalid topic ID" });
      return;
    }

    const existing = await topicService.getTopicById(id);
    if (!existing) {
      res.status(404).json({ error: "Topic not found" });
      return;
    }

    await topicService.deleteTopic(id);
    res.json({ success: true });
  } catch (error) {
    logger.error("[API] Error deleting topic", { error });
    res.status(500).json({ error: "Failed to delete topic" });
  }
});

/**
 * POST /:id/close - Close a topic
 */
router.post("/:id/close", requireAdmin, async (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) {
      res.status(400).json({ error: "Invalid topic ID" });
      return;
    }

    const existing = await topicService.getTopicById(id);
    if (!existing) {
      res.status(404).json({ error: "Topic not found" });
      return;
    }

    await topicService.closeTopic(id);

    try {
      const { enqueueAdminOpsJob } = await import("../../queue");
      await enqueueAdminOpsJob({
        adminUserId: req.user?.id ?? 0,
        adminChatId: 0,
        adminAlias: req.user?.alias ?? "Dashboard",
        operation: "closeTopicInChats",
        data: { topicId: id },
        createdAt: Date.now(),
      });
    } catch (syncError) {
      logger.error("[API] Failed to queue close topic job", { syncError });
    }

    res.json({ success: true });
  } catch (error) {
    logger.error("[API] Error closing topic", { error });
    res.status(500).json({ error: "Failed to close topic" });
  }
});

/**
 * POST /:id/reopen - Reopen a topic
 */
router.post("/:id/reopen", requireAdmin, async (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) {
      res.status(400).json({ error: "Invalid topic ID" });
      return;
    }

    const existing = await topicService.getTopicById(id);
    if (!existing) {
      res.status(404).json({ error: "Topic not found" });
      return;
    }

    await topicService.reopenTopic(id);

    try {
      const { enqueueAdminOpsJob } = await import("../../queue");
      await enqueueAdminOpsJob({
        adminUserId: req.user?.id ?? 0,
        adminChatId: 0,
        adminAlias: req.user?.alias ?? "Dashboard",
        operation: "reopenTopicInChats",
        data: { topicId: id },
        createdAt: Date.now(),
      });
    } catch (syncError) {
      logger.error("[API] Failed to queue reopen topic job", { syncError });
    }

    res.json({ success: true });
  } catch (error) {
    logger.error("[API] Error reopening topic", { error });
    res.status(500).json({ error: "Failed to reopen topic" });
  }
});

/**
 * POST /:id/pin - Pin a topic
 */
router.post("/:id/pin", requireAdmin, async (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) {
      res.status(400).json({ error: "Invalid topic ID" });
      return;
    }

    const existing = await topicService.getTopicById(id);
    if (!existing) {
      res.status(404).json({ error: "Topic not found" });
      return;
    }

    await topicService.pinTopic(id);
    res.json({ success: true });
  } catch (error) {
    logger.error("[API] Error pinning topic", { error });
    res.status(500).json({ error: "Failed to pin topic" });
  }
});

/**
 * POST /:id/unpin - Unpin a topic
 */
router.post("/:id/unpin", requireAdmin, async (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) {
      res.status(400).json({ error: "Invalid topic ID" });
      return;
    }

    const existing = await topicService.getTopicById(id);
    if (!existing) {
      res.status(404).json({ error: "Topic not found" });
      return;
    }

    await topicService.unpinTopic(id);
    res.json({ success: true });
  } catch (error) {
    logger.error("[API] Error unpinning topic", { error });
    res.status(500).json({ error: "Failed to unpin topic" });
  }
});

/**
 * POST /:id/sync - Trigger sync for a specific topic
 */
router.post("/:id/sync", requireAdmin, async (req: Request, res: Response) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) {
      res.status(400).json({ error: "Invalid topic ID" });
      return;
    }

    const existing = await topicService.getTopicById(id);
    if (!existing) {
      res.status(404).json({ error: "Topic not found" });
      return;
    }

    const { enqueueAdminOpsJob } = await import("../../queue");
    const result = await enqueueAdminOpsJob({
      adminUserId: req.user?.id ?? 0,
      adminChatId: 0,
      adminAlias: req.user?.alias ?? "Dashboard",
      operation: "syncTopics",
      data: { topicIds: [id] },
      createdAt: Date.now(),
    });

    if (result.success) {
      res.json({ success: true, message: `Sync queued for "${existing.name}"` });
    } else {
      res.status(500).json({ error: "Failed to queue sync job" });
    }
  } catch (error) {
    logger.error("[API] Error queuing topic sync", { error });
    res.status(500).json({ error: "Failed to queue sync" });
  }
});

/**
 * POST /sync-all - Trigger full sync for all topics
 */
router.post("/sync-all", requireAdmin, async (_req: Request, res: Response) => {
  try {
    const { enqueueAdminOpsJob } = await import("../../queue");
    const result = await enqueueAdminOpsJob({
      adminUserId: _req.user?.id ?? 0,
      adminChatId: 0,
      adminAlias: _req.user?.alias ?? "Dashboard",
      operation: "syncTopics",
      createdAt: Date.now(),
    });

    if (result.success) {
      res.json({ success: true, message: "Full topic sync queued" });
    } else {
      res.status(500).json({ error: "Failed to queue sync job" });
    }
  } catch (error) {
    logger.error("[API] Error queuing full topic sync", { error });
    res.status(500).json({ error: "Failed to queue sync" });
  }
});

export default router;
