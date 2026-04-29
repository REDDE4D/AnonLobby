"use strict";
/**
 * Topic Management Callbacks
 *
 * Handles inline keyboard callbacks for lobby topic CRUD operations.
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
exports.topicManagementCallbacks = void 0;
exports.getTopicSession = getTopicSession;
exports.setTopicSession = setTopicSession;
exports.clearTopicSession = clearTopicSession;
const grammy_1 = require("grammy");
const helpers_1 = require("../shared/helpers");
const roleService_1 = require("../../../services/roleService");
const topicService = __importStar(require("../../../services/topicService"));
const settingsManager_1 = require("../../../../utils/settingsManager");
const logger_1 = require("../../../../utils/logger");
const auditLog_1 = require("../../../../utils/auditLog");
const lruCache_1 = require("../../../../utils/lruCache");
const recipientFilter_1 = require("../../../services/user/recipientFilter");
exports.topicManagementCallbacks = new grammy_1.Composer();
const topicSessions = new lruCache_1.LRUCache({
    maxSize: 100,
    ttlMs: 10 * 60 * 1000, // 10 minutes
});
// Accessors for text input handler
function getTopicSession(telegramId) {
    return topicSessions.get(telegramId);
}
function setTopicSession(telegramId, session) {
    topicSessions.set(telegramId, session);
}
function clearTopicSession(telegramId) {
    topicSessions.delete(telegramId);
}
/**
 * Close menu
 */
exports.topicManagementCallbacks.callbackQuery("manage_topics:close", async (ctx) => {
    try {
        await ctx.deleteMessage();
    }
    catch (e) {
        // Ignore deletion errors
    }
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
/**
 * Start topic creation - prompt for name
 */
exports.topicManagementCallbacks.callbackQuery("manage_topics:create", async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, roleService_1.hasPermission)(user, "manage_topics")) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ No permission");
        return;
    }
    // Set session for text input handler
    setTopicSession(user.telegram_id, { action: "create_name" });
    await (0, helpers_1.safeEditMessageText)(ctx, `📂 <b>Create New Topic</b>\n\n` +
        `Please type the name for the new topic (3-64 characters):`, {
        parse_mode: "HTML",
        reply_markup: new grammy_1.InlineKeyboard().text("❌ Cancel", "manage_topics:cancel_input"),
    });
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
/**
 * Cancel text input
 */
exports.topicManagementCallbacks.callbackQuery("manage_topics:cancel_input", async (ctx) => {
    const user = ctx.dbUser;
    clearTopicSession(user.telegram_id);
    await showTopicList(ctx);
    await (0, helpers_1.safeAnswerCallback)(ctx, "Cancelled");
});
/**
 * List all topics for editing
 */
exports.topicManagementCallbacks.callbackQuery("manage_topics:list", async (ctx) => {
    await showTopicList(ctx);
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
/**
 * Helper: Build topic detail view message and keyboard
 */
function buildTopicDetailView(topic, userCount) {
    const topicId = topic.id;
    let message = `📂 <b>Topic: ${topic.name}</b>\n\n`;
    message += `Admin Only: ${topic.is_admin_only ? "Yes 🔒" : "No"}\n`;
    message += `Status: ${topic.is_closed ? "🔴 Closed" : "🟢 Open"}\n`;
    message += `Pinned: ${topic.is_pinned ? "Yes 📌" : "No"}\n`;
    message += `Display Order: ${topic.display_order}\n`;
    message += `Users with thread: ${userCount}\n`;
    const keyboard = new grammy_1.InlineKeyboard()
        .text("✏️ Rename", `manage_topics:rename:${topicId}`)
        .text(topic.is_admin_only ? "🔓 Make Public" : "🔒 Make Admin-Only", `manage_topics:toggle_admin:${topicId}`)
        .row()
        .text(topic.is_closed ? "🟢 Reopen" : "🔴 Close", topic.is_closed ? `manage_topics:reopen:${topicId}` : `manage_topics:close_topic:${topicId}`)
        .text(topic.is_pinned ? "📌 Unpin" : "📌 Pin", topic.is_pinned ? `manage_topics:unpin:${topicId}` : `manage_topics:pin:${topicId}`)
        .row()
        .text("⬆️", `manage_topics:move_up:${topicId}`)
        .text("⬇️", `manage_topics:move_down:${topicId}`)
        .text("🔄 Sync", `manage_topics:sync:${topicId}`)
        .row()
        .text("🗑️ Delete", `manage_topics:delete:${topicId}`)
        .row()
        .text("⬅️ Back to List", "manage_topics:list")
        .text("❌ Close", "manage_topics:close");
    return { message, keyboard };
}
/**
 * Show individual topic details
 */
exports.topicManagementCallbacks.callbackQuery(/^manage_topics:view:(\d+)$/, async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, roleService_1.hasPermission)(user, "manage_topics")) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ No permission");
        return;
    }
    const topicId = parseInt(ctx.match[1]);
    const topic = await topicService.getTopicById(topicId);
    if (!topic) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Topic not found");
        return;
    }
    const userCount = await topicService.getTopicUserCount(topicId);
    const { message, keyboard } = buildTopicDetailView(topic, userCount);
    await (0, helpers_1.safeEditMessageText)(ctx, message, {
        parse_mode: "HTML",
        reply_markup: keyboard,
    });
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
/**
 * Toggle admin-only flag
 */
exports.topicManagementCallbacks.callbackQuery(/^manage_topics:toggle_admin:(\d+)$/, async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, roleService_1.hasPermission)(user, "manage_topics")) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ No permission");
        return;
    }
    const topicId = parseInt(ctx.match[1]);
    const topic = await topicService.getTopicById(topicId);
    if (!topic) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Topic not found");
        return;
    }
    const newValue = !topic.is_admin_only;
    await topicService.updateTopic(topicId, { is_admin_only: newValue });
    await (0, auditLog_1.auditAdminAction)(user.alias, `Topic: ${topic.name} set to ${newValue ? "admin-only" : "public"}`, "");
    await (0, helpers_1.safeAnswerCallback)(ctx, `✅ Topic is now ${newValue ? "admin-only" : "public"}`);
    // Refresh the view
    await refreshTopicDetailView(ctx, topicId);
});
/**
 * Close topic (prevents relay + closes in user chats)
 */
exports.topicManagementCallbacks.callbackQuery(/^manage_topics:close_topic:(\d+)$/, async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, roleService_1.hasPermission)(user, "manage_topics")) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ No permission");
        return;
    }
    const topicId = parseInt(ctx.match[1]);
    const topic = await topicService.getTopicById(topicId);
    if (!topic) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Topic not found");
        return;
    }
    await topicService.closeTopic(topicId);
    (0, recipientFilter_1.invalidateRecipientCache)();
    // Queue background job to close in user chats
    try {
        const { enqueueAdminOpsJob } = await Promise.resolve().then(() => __importStar(require("../../../../queue")));
        await enqueueAdminOpsJob({
            adminUserId: user.id,
            adminChatId: ctx.chat.id,
            adminAlias: user.alias,
            operation: "closeTopicInChats",
            data: { topicId },
            createdAt: Date.now(),
        });
    }
    catch (error) {
        logger_1.logger.error("Error queuing close topic job", { error, topicId });
    }
    await (0, auditLog_1.auditAdminAction)(user.alias, `Topic: Closed "${topic.name}"`, "");
    await (0, helpers_1.safeAnswerCallback)(ctx, `✅ Topic "${topic.name}" closed`);
    await refreshTopicDetailView(ctx, topicId);
});
/**
 * Reopen topic
 */
exports.topicManagementCallbacks.callbackQuery(/^manage_topics:reopen:(\d+)$/, async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, roleService_1.hasPermission)(user, "manage_topics")) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ No permission");
        return;
    }
    const topicId = parseInt(ctx.match[1]);
    const topic = await topicService.getTopicById(topicId);
    if (!topic) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Topic not found");
        return;
    }
    await topicService.reopenTopic(topicId);
    (0, recipientFilter_1.invalidateRecipientCache)();
    // Queue background job to reopen in user chats
    try {
        const { enqueueAdminOpsJob } = await Promise.resolve().then(() => __importStar(require("../../../../queue")));
        await enqueueAdminOpsJob({
            adminUserId: user.id,
            adminChatId: ctx.chat.id,
            adminAlias: user.alias,
            operation: "reopenTopicInChats",
            data: { topicId },
            createdAt: Date.now(),
        });
    }
    catch (error) {
        logger_1.logger.error("Error queuing reopen topic job", { error, topicId });
    }
    await (0, auditLog_1.auditAdminAction)(user.alias, `Topic: Reopened "${topic.name}"`, "");
    await (0, helpers_1.safeAnswerCallback)(ctx, `✅ Topic "${topic.name}" reopened`);
    await refreshTopicDetailView(ctx, topicId);
});
/**
 * Pin topic
 */
exports.topicManagementCallbacks.callbackQuery(/^manage_topics:pin:(\d+)$/, async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, roleService_1.hasPermission)(user, "manage_topics")) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ No permission");
        return;
    }
    const topicId = parseInt(ctx.match[1]);
    const topic = await topicService.getTopicById(topicId);
    if (!topic) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Topic not found");
        return;
    }
    await topicService.pinTopic(topicId);
    await (0, auditLog_1.auditAdminAction)(user.alias, `Topic: Pinned "${topic.name}"`, "");
    await (0, helpers_1.safeAnswerCallback)(ctx, `✅ Topic "${topic.name}" pinned`);
    await refreshTopicDetailView(ctx, topicId);
});
/**
 * Unpin topic
 */
exports.topicManagementCallbacks.callbackQuery(/^manage_topics:unpin:(\d+)$/, async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, roleService_1.hasPermission)(user, "manage_topics")) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ No permission");
        return;
    }
    const topicId = parseInt(ctx.match[1]);
    const topic = await topicService.getTopicById(topicId);
    if (!topic) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Topic not found");
        return;
    }
    await topicService.unpinTopic(topicId);
    await (0, auditLog_1.auditAdminAction)(user.alias, `Topic: Unpinned "${topic.name}"`, "");
    await (0, helpers_1.safeAnswerCallback)(ctx, `✅ Topic "${topic.name}" unpinned`);
    await refreshTopicDetailView(ctx, topicId);
});
/**
 * Move topic up in display order
 */
exports.topicManagementCallbacks.callbackQuery(/^manage_topics:move_up:(\d+)$/, async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, roleService_1.hasPermission)(user, "manage_topics")) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ No permission");
        return;
    }
    const topicId = parseInt(ctx.match[1]);
    const topics = await topicService.getAllTopics();
    const idx = topics.findIndex((t) => t.id === topicId);
    if (idx <= 0) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "Already at the top");
        return;
    }
    // Swap display_order with previous topic
    const prev = topics[idx - 1];
    const curr = topics[idx];
    await topicService.updateTopic(prev.id, { display_order: curr.display_order });
    await topicService.updateTopic(curr.id, { display_order: prev.display_order });
    await (0, helpers_1.safeAnswerCallback)(ctx, "⬆️ Moved up");
    await refreshTopicDetailView(ctx, topicId);
});
/**
 * Move topic down in display order
 */
exports.topicManagementCallbacks.callbackQuery(/^manage_topics:move_down:(\d+)$/, async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, roleService_1.hasPermission)(user, "manage_topics")) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ No permission");
        return;
    }
    const topicId = parseInt(ctx.match[1]);
    const topics = await topicService.getAllTopics();
    const idx = topics.findIndex((t) => t.id === topicId);
    if (idx < 0 || idx >= topics.length - 1) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "Already at the bottom");
        return;
    }
    // Swap display_order with next topic
    const next = topics[idx + 1];
    const curr = topics[idx];
    await topicService.updateTopic(next.id, { display_order: curr.display_order });
    await topicService.updateTopic(curr.id, { display_order: next.display_order });
    await (0, helpers_1.safeAnswerCallback)(ctx, "⬇️ Moved down");
    await refreshTopicDetailView(ctx, topicId);
});
/**
 * Rename topic - prompt for new name
 */
exports.topicManagementCallbacks.callbackQuery(/^manage_topics:rename:(\d+)$/, async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, roleService_1.hasPermission)(user, "manage_topics")) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ No permission");
        return;
    }
    const topicId = parseInt(ctx.match[1]);
    const topic = await topicService.getTopicById(topicId);
    if (!topic) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Topic not found");
        return;
    }
    setTopicSession(user.telegram_id, {
        action: "edit_name",
        topicId,
    });
    await (0, helpers_1.safeEditMessageText)(ctx, `✏️ <b>Rename Topic: ${topic.name}</b>\n\n` +
        `Please type the new name (3-64 characters):`, {
        parse_mode: "HTML",
        reply_markup: new grammy_1.InlineKeyboard().text("❌ Cancel", `manage_topics:view:${topicId}`),
    });
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
/**
 * Delete topic - confirmation
 */
exports.topicManagementCallbacks.callbackQuery(/^manage_topics:delete:(\d+)$/, async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, roleService_1.hasPermission)(user, "manage_topics")) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ No permission");
        return;
    }
    const topicId = parseInt(ctx.match[1]);
    const topic = await topicService.getTopicById(topicId);
    if (!topic) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Topic not found");
        return;
    }
    await (0, helpers_1.safeEditMessageText)(ctx, `⚠️ <b>Delete Topic: ${topic.name}?</b>\n\n` +
        `This will remove the topic from the database. ` +
        `The Telegram forum threads in users' chats will remain but become inactive.\n\n` +
        `Are you sure?`, {
        parse_mode: "HTML",
        reply_markup: new grammy_1.InlineKeyboard()
            .text("✅ Yes, Delete", `manage_topics:confirm_delete:${topicId}`)
            .text("❌ Cancel", `manage_topics:view:${topicId}`),
    });
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
/**
 * Confirm delete topic
 */
exports.topicManagementCallbacks.callbackQuery(/^manage_topics:confirm_delete:(\d+)$/, async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, roleService_1.hasPermission)(user, "manage_topics")) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ No permission");
        return;
    }
    const topicId = parseInt(ctx.match[1]);
    const topic = await topicService.getTopicById(topicId);
    if (!topic) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Topic not found");
        return;
    }
    try {
        await topicService.deleteTopic(topicId);
        await (0, auditLog_1.auditAdminAction)(user.alias, `Topic: Deleted "${topic.name}"`, "");
        await (0, helpers_1.safeAnswerCallback)(ctx, "✅ Topic deleted");
        await showTopicList(ctx);
    }
    catch (error) {
        logger_1.logger.error("Error deleting topic", { error, topicId });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error deleting topic", true);
    }
});
/**
 * Sync specific topic to all users
 */
exports.topicManagementCallbacks.callbackQuery(/^manage_topics:sync:(\d+)$/, async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, roleService_1.hasPermission)(user, "manage_topics")) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ No permission");
        return;
    }
    const topicId = parseInt(ctx.match[1]);
    const topic = await topicService.getTopicById(topicId);
    if (!topic) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Topic not found");
        return;
    }
    try {
        const { enqueueAdminOpsJob } = await Promise.resolve().then(() => __importStar(require("../../../../queue")));
        const result = await enqueueAdminOpsJob({
            adminUserId: user.id,
            adminChatId: ctx.chat.id,
            adminAlias: user.alias,
            operation: "syncTopics",
            data: {
                topicIds: [topicId],
            },
            createdAt: Date.now(),
        });
        if (result.success) {
            await (0, helpers_1.safeAnswerCallback)(ctx, `✅ Sync job queued for "${topic.name}"`);
        }
        else {
            await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Failed to queue sync job", true);
        }
    }
    catch (error) {
        logger_1.logger.error("Error queuing topic sync", { error, topicId });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error", true);
    }
});
/**
 * Sync all topics to all users
 */
exports.topicManagementCallbacks.callbackQuery("manage_topics:sync_all", async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, roleService_1.hasPermission)(user, "manage_topics")) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ No permission");
        return;
    }
    try {
        const { enqueueAdminOpsJob } = await Promise.resolve().then(() => __importStar(require("../../../../queue")));
        const result = await enqueueAdminOpsJob({
            adminUserId: user.id,
            adminChatId: ctx.chat.id,
            adminAlias: user.alias,
            operation: "syncTopics",
            createdAt: Date.now(),
        });
        if (result.success) {
            await (0, helpers_1.safeAnswerCallback)(ctx, "✅ Full topic sync queued");
        }
        else {
            await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Failed to queue sync", true);
        }
    }
    catch (error) {
        logger_1.logger.error("Error queuing full topic sync", { error });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error", true);
    }
});
/**
 * Helper: Refresh topic detail view after an action
 */
async function refreshTopicDetailView(ctx, topicId) {
    const updatedTopic = await topicService.getTopicById(topicId);
    if (!updatedTopic)
        return;
    const userCount = await topicService.getTopicUserCount(topicId);
    const { message, keyboard } = buildTopicDetailView(updatedTopic, userCount);
    await (0, helpers_1.safeEditMessageText)(ctx, message, {
        parse_mode: "HTML",
        reply_markup: keyboard,
    });
}
/**
 * Helper: Show topic list view
 */
async function showTopicList(ctx) {
    const topicsEnabled = settingsManager_1.settingsManager.getTopicsEnabled();
    const topics = await topicService.getAllTopics();
    let message = `📂 <b>Lobby Topics</b>\n\n`;
    message += `Status: ${topicsEnabled ? "✅ Enabled" : "❌ Disabled"}\n\n`;
    if (topics.length === 0) {
        message += "<i>No topics created yet.</i>";
    }
    const keyboard = new grammy_1.InlineKeyboard();
    for (const topic of topics) {
        const badges = [];
        if (topic.is_admin_only)
            badges.push("🔒");
        if (topic.is_closed)
            badges.push("🔴");
        if (topic.is_pinned)
            badges.push("📌");
        const badgeStr = badges.length > 0 ? " " + badges.join("") : "";
        keyboard
            .text(`${topic.name}${badgeStr}`, `manage_topics:view:${topic.id}`)
            .row();
    }
    if (topicsEnabled) {
        keyboard.text("➕ Create Topic", "manage_topics:create").row();
    }
    keyboard.text("❌ Close", "manage_topics:close");
    await (0, helpers_1.safeEditMessageText)(ctx, message, {
        parse_mode: "HTML",
        reply_markup: keyboard,
    });
}
