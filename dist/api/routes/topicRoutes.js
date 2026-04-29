"use strict";
/**
 * Topic API Routes
 *
 * CRUD endpoints for lobby topic management.
 * All routes require authentication; state-changing routes require admin.
 */
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
const express_1 = require("express");
const logger_1 = require("../../utils/logger");
const authMiddleware_1 = require("../middleware/authMiddleware");
const roleMiddleware_1 = require("../middleware/roleMiddleware");
const topicService = __importStar(require("../../bot/services/topicService"));
const settingsManager_1 = require("../../utils/settingsManager");
const router = (0, express_1.Router)();
// All routes require authentication
router.use(authMiddleware_1.requireAuthOrApiKey);
/**
 * GET / - List all topics with user counts
 */
router.get("/", async (_req, res) => {
    try {
        const topics = await topicService.getAllTopics();
        const topicsWithCounts = await Promise.all(topics.map(async (topic) => ({
            ...topic,
            userCount: await topicService.getTopicUserCount(topic.id),
        })));
        res.json({
            topics: topicsWithCounts,
            topicsEnabled: settingsManager_1.settingsManager.getTopicsEnabled(),
        });
    }
    catch (error) {
        logger_1.logger.error("[API] Error listing topics", { error });
        res.status(500).json({ error: "Failed to list topics" });
    }
});
/**
 * GET /:id - Get a single topic
 */
router.get("/:id", async (req, res) => {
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
    }
    catch (error) {
        logger_1.logger.error("[API] Error fetching topic", { error });
        res.status(500).json({ error: "Failed to fetch topic" });
    }
});
/**
 * POST / - Create a new topic
 */
router.post("/", roleMiddleware_1.requireAdmin, async (req, res) => {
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
        const topic = await topicService.createTopic(name, icon_color, icon_custom_emoji_id, is_admin_only ?? false, req.user?.id ?? null, allow_whitelisted ?? false);
        // Auto-sync to all users if topics are enabled
        if (settingsManager_1.settingsManager.getTopicsEnabled()) {
            try {
                const { enqueueAdminOpsJob } = await Promise.resolve().then(() => __importStar(require("../../queue")));
                await enqueueAdminOpsJob({
                    adminUserId: req.user?.id ?? 0,
                    adminChatId: 0,
                    adminAlias: req.user?.alias ?? "Dashboard",
                    operation: "syncTopics",
                    data: { topicIds: [topic.id] },
                    createdAt: Date.now(),
                });
                logger_1.logger.info(`[API] Auto-queued sync for new topic "${name}" (id=${topic.id})`);
            }
            catch (syncError) {
                logger_1.logger.error("[API] Failed to auto-queue sync for new topic", { syncError });
            }
        }
        res.status(201).json(topic);
    }
    catch (error) {
        logger_1.logger.error("[API] Error creating topic", { error });
        res.status(500).json({ error: "Failed to create topic" });
    }
});
/**
 * PUT /reorder - Reorder topics
 */
router.put("/reorder", roleMiddleware_1.requireAdmin, async (req, res) => {
    try {
        const { orderedIds } = req.body;
        if (!Array.isArray(orderedIds) || orderedIds.some((id) => typeof id !== "number")) {
            res.status(400).json({ error: "orderedIds must be an array of numbers" });
            return;
        }
        await topicService.reorderTopics(orderedIds);
        res.json({ success: true });
    }
    catch (error) {
        logger_1.logger.error("[API] Error reordering topics", { error });
        res.status(500).json({ error: "Failed to reorder topics" });
    }
});
/**
 * PUT /:id - Update a topic
 */
router.put("/:id", roleMiddleware_1.requireAdmin, async (req, res) => {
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
            if (allTopics.some((t) => t.id !== id && t.name.toLowerCase() === name.toLowerCase())) {
                res.status(409).json({ error: `Topic "${name}" already exists` });
                return;
            }
        }
        const updates = {};
        if (name !== undefined)
            updates.name = name;
        if (is_admin_only !== undefined)
            updates.is_admin_only = is_admin_only;
        if (allow_whitelisted !== undefined)
            updates.allow_whitelisted = allow_whitelisted;
        if (display_order !== undefined)
            updates.display_order = display_order;
        const topic = await topicService.updateTopic(id, updates);
        res.json(topic);
    }
    catch (error) {
        logger_1.logger.error("[API] Error updating topic", { error });
        res.status(500).json({ error: "Failed to update topic" });
    }
});
/**
 * DELETE /:id - Delete a topic
 */
router.delete("/:id", roleMiddleware_1.requireAdmin, async (req, res) => {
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
    }
    catch (error) {
        logger_1.logger.error("[API] Error deleting topic", { error });
        res.status(500).json({ error: "Failed to delete topic" });
    }
});
/**
 * POST /:id/close - Close a topic
 */
router.post("/:id/close", roleMiddleware_1.requireAdmin, async (req, res) => {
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
            const { enqueueAdminOpsJob } = await Promise.resolve().then(() => __importStar(require("../../queue")));
            await enqueueAdminOpsJob({
                adminUserId: req.user?.id ?? 0,
                adminChatId: 0,
                adminAlias: req.user?.alias ?? "Dashboard",
                operation: "closeTopicInChats",
                data: { topicId: id },
                createdAt: Date.now(),
            });
        }
        catch (syncError) {
            logger_1.logger.error("[API] Failed to queue close topic job", { syncError });
        }
        res.json({ success: true });
    }
    catch (error) {
        logger_1.logger.error("[API] Error closing topic", { error });
        res.status(500).json({ error: "Failed to close topic" });
    }
});
/**
 * POST /:id/reopen - Reopen a topic
 */
router.post("/:id/reopen", roleMiddleware_1.requireAdmin, async (req, res) => {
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
            const { enqueueAdminOpsJob } = await Promise.resolve().then(() => __importStar(require("../../queue")));
            await enqueueAdminOpsJob({
                adminUserId: req.user?.id ?? 0,
                adminChatId: 0,
                adminAlias: req.user?.alias ?? "Dashboard",
                operation: "reopenTopicInChats",
                data: { topicId: id },
                createdAt: Date.now(),
            });
        }
        catch (syncError) {
            logger_1.logger.error("[API] Failed to queue reopen topic job", { syncError });
        }
        res.json({ success: true });
    }
    catch (error) {
        logger_1.logger.error("[API] Error reopening topic", { error });
        res.status(500).json({ error: "Failed to reopen topic" });
    }
});
/**
 * POST /:id/pin - Pin a topic
 */
router.post("/:id/pin", roleMiddleware_1.requireAdmin, async (req, res) => {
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
    }
    catch (error) {
        logger_1.logger.error("[API] Error pinning topic", { error });
        res.status(500).json({ error: "Failed to pin topic" });
    }
});
/**
 * POST /:id/unpin - Unpin a topic
 */
router.post("/:id/unpin", roleMiddleware_1.requireAdmin, async (req, res) => {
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
    }
    catch (error) {
        logger_1.logger.error("[API] Error unpinning topic", { error });
        res.status(500).json({ error: "Failed to unpin topic" });
    }
});
/**
 * POST /:id/sync - Trigger sync for a specific topic
 */
router.post("/:id/sync", roleMiddleware_1.requireAdmin, async (req, res) => {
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
        const { enqueueAdminOpsJob } = await Promise.resolve().then(() => __importStar(require("../../queue")));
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
        }
        else {
            res.status(500).json({ error: "Failed to queue sync job" });
        }
    }
    catch (error) {
        logger_1.logger.error("[API] Error queuing topic sync", { error });
        res.status(500).json({ error: "Failed to queue sync" });
    }
});
/**
 * POST /sync-all - Trigger full sync for all topics
 */
router.post("/sync-all", roleMiddleware_1.requireAdmin, async (_req, res) => {
    try {
        const { enqueueAdminOpsJob } = await Promise.resolve().then(() => __importStar(require("../../queue")));
        const result = await enqueueAdminOpsJob({
            adminUserId: _req.user?.id ?? 0,
            adminChatId: 0,
            adminAlias: _req.user?.alias ?? "Dashboard",
            operation: "syncTopics",
            createdAt: Date.now(),
        });
        if (result.success) {
            res.json({ success: true, message: "Full topic sync queued" });
        }
        else {
            res.status(500).json({ error: "Failed to queue sync job" });
        }
    }
    catch (error) {
        logger_1.logger.error("[API] Error queuing full topic sync", { error });
        res.status(500).json({ error: "Failed to queue sync" });
    }
});
exports.default = router;
