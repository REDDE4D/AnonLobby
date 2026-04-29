"use strict";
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
exports.topicCleanupHandler = void 0;
const grammy_1 = require("grammy");
const logger_1 = require("../../../utils/logger");
const config_1 = require("../../../utils/config");
const shared_1 = require("./shared");
/**
 * Topic cleanup commands handler
 * Handles clearing messages from various admin topics and queue management
 */
const topicCleanupHandler = new grammy_1.Composer();
exports.topicCleanupHandler = topicCleanupHandler;
/**
 * /clearbotlog command - Clear all messages in bot log topic (admin only)
 */
topicCleanupHandler.command("clearbotlog", async (ctx) => {
    if (!(0, shared_1.isAdmin)(ctx)) {
        await ctx.reply("❌ This command is only available to admins.");
        return;
    }
    if (!config_1.config.botLogTopicId) {
        await ctx.reply("❌ Bot log topic is not configured.");
        return;
    }
    const { InlineKeyboard } = await Promise.resolve().then(() => __importStar(require("grammy")));
    await ctx.reply("⚠️ <b>Clear Bot Log Topic</b>\n\n" +
        "This will delete all messages in the bot log topic.\n\n" +
        "Are you sure you want to continue?", {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard()
            .text("✅ Yes, Clear Bot Log", "confirm_clear_botlog")
            .text("❌ Cancel", "cancel_clear_topic"),
    });
});
/**
 * /clearapprovals command - Clear all messages in approval topic (admin only)
 */
topicCleanupHandler.command("clearapprovals", async (ctx) => {
    if (!(0, shared_1.isAdmin)(ctx)) {
        await ctx.reply("❌ This command is only available to admins.");
        return;
    }
    if (!config_1.config.approvalTopicId) {
        await ctx.reply("❌ Approval topic is not configured.");
        return;
    }
    const { InlineKeyboard } = await Promise.resolve().then(() => __importStar(require("grammy")));
    await ctx.reply("⚠️ <b>Clear Approval Topic</b>\n\n" +
        "This will delete all messages in the approval topic.\n\n" +
        "Are you sure you want to continue?", {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard()
            .text("✅ Yes, Clear Approvals", "confirm_clear_approvals")
            .text("❌ Cancel", "cancel_clear_topic"),
    });
});
/**
 * /clearaudit command - Clear all messages in audit log topic (admin only)
 */
topicCleanupHandler.command("clearaudit", async (ctx) => {
    if (!(0, shared_1.isAdmin)(ctx)) {
        await ctx.reply("❌ This command is only available to admins.");
        return;
    }
    if (!config_1.config.auditLogTopicId) {
        await ctx.reply("❌ Audit log topic is not configured.");
        return;
    }
    const { InlineKeyboard } = await Promise.resolve().then(() => __importStar(require("grammy")));
    await ctx.reply("⚠️ <b>Clear Audit Log Topic</b>\n\n" +
        "This will delete all messages in the audit log topic.\n\n" +
        "Are you sure you want to continue?", {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard()
            .text("✅ Yes, Clear Audit Log", "confirm_clear_audit")
            .text("❌ Cancel", "cancel_clear_topic"),
    });
});
/**
 * /clearflag command - Clear all messages in flag topic (admin only)
 */
topicCleanupHandler.command("clearflag", async (ctx) => {
    if (!(0, shared_1.isAdmin)(ctx)) {
        await ctx.reply("❌ This command is only available to admins.");
        return;
    }
    if (!config_1.config.flagTopicId) {
        await ctx.reply("❌ Flag topic is not configured.");
        return;
    }
    const { InlineKeyboard } = await Promise.resolve().then(() => __importStar(require("grammy")));
    await ctx.reply("⚠️ <b>Clear Flag Topic</b>\n\n" +
        "This will delete all messages in the flag topic.\n\n" +
        "Are you sure you want to continue?", {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard()
            .text("✅ Yes, Clear Flags", "confirm_clear_flag")
            .text("❌ Cancel", "cancel_clear_topic"),
    });
});
/**
 * /queuestats - Show sender queue and rate limit queue statistics (admin only)
 */
topicCleanupHandler.command("queuestats", async (ctx) => {
    const user = ctx.dbUser;
    // Admin only
    if (user.role !== "admin") {
        await ctx.reply("⛔ This command is only available to administrators.");
        return;
    }
    try {
        // Import queue stats functions
        const { getAllSenderQueueStats } = await Promise.resolve().then(() => __importStar(require("../../middleware/relay/senderThrottle")));
        const { getQueueStats } = await Promise.resolve().then(() => __importStar(require("../../services/rateLimit")));
        // Get sender queue stats
        const senderStats = getAllSenderQueueStats();
        // Get rate limit queue stats
        const rateLimitStats = getQueueStats();
        const statsMessage = "📊 <b>Queue Statistics</b>\n\n" +
            "<b>Sender Throttle Queue:</b>\n" +
            `• Active senders: ${senderStats.totalSenders}\n` +
            `• Messages queued: ${senderStats.totalQueued}\n` +
            `• Currently processing: ${senderStats.processing}\n\n` +
            "<b>Rate Limit Queue:</b>\n" +
            `• Total messages queued: ${rateLimitStats.queueLength}\n` +
            `• Active user queues: ${rateLimitStats.activeUsers}\n` +
            `• Currently processing: ${rateLimitStats.processingUsers}\n` +
            `• Tracked chats: ${rateLimitStats.trackedChats}\n\n` +
            "The sender throttle prevents relay storms by queuing rapid messages from individual users.\n" +
            "The rate limit queue manages outbound Telegram API calls to respect rate limits.";
        await ctx.reply(statsMessage, { parse_mode: "HTML" });
        logger_1.logger.info(`Admin ${user.alias} checked queue statistics`, {
            senderStats,
            rateLimitStats,
        });
    }
    catch (error) {
        logger_1.logger.error("Error getting queue statistics", { error });
        await ctx.reply("❌ Failed to retrieve queue statistics.");
    }
});
/**
 * /clearqueues command - Clear all message queues (emergency recovery command)
 */
topicCleanupHandler.command("clearqueues", async (ctx) => {
    const user = ctx.dbUser;
    // Admin only
    if (user.role !== "admin") {
        await ctx.reply("⛔ This command is only available to administrators.");
        return;
    }
    try {
        logger_1.logger.info(`Admin ${user.alias} is clearing all queues`);
        // Import clear functions
        const { clearQueue } = await Promise.resolve().then(() => __importStar(require("../../services/rateLimit")));
        const { clearAllSenderQueues } = await Promise.resolve().then(() => __importStar(require("../../middleware/relay/senderThrottle")));
        const { clearAllRelayState } = await Promise.resolve().then(() => __importStar(require("../../middleware/relay")));
        // Clear all queues
        clearQueue(); // Rate limit queue
        clearAllSenderQueues(); // Sender throttle queue
        clearAllRelayState(); // Processing messages and media group buffers
        const successMessage = "🧹 <b>All Queues Cleared</b>\n\n" +
            "✅ Rate limit queue cleared\n" +
            "✅ Sender throttle queue cleared\n" +
            "✅ Relay state reset\n" +
            "✅ Media group buffers cleared\n\n" +
            "The bot is now in a clean state and ready to process new messages.";
        await ctx.reply(successMessage, { parse_mode: "HTML" });
        // Log to audit
        const { auditAdminAction } = await Promise.resolve().then(() => __importStar(require("../../../utils/auditLog")));
        await auditAdminAction(user.alias, "Clear Queues", "Manually cleared all message queues and reset bot state");
        logger_1.logger.info(`Admin ${user.alias} successfully cleared all queues`);
    }
    catch (error) {
        logger_1.logger.error("Error clearing queues", { error });
        await ctx.reply("❌ Failed to clear queues. Check logs for details.");
    }
});
