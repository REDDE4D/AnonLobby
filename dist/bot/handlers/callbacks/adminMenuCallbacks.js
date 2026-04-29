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
exports.clearSettingEditSession = exports.getSettingEditSession = exports.adminMenuCallbacks = void 0;
const grammy_1 = require("grammy");
const logger_1 = require("../../../utils/logger");
const auditLog_1 = require("../../../utils/auditLog");
const helpers_1 = require("./shared/helpers");
const config_1 = require("../../../utils/config");
// Import submodules
const settingsMenu_1 = require("./admin/settingsMenu");
Object.defineProperty(exports, "getSettingEditSession", { enumerable: true, get: function () { return settingsMenu_1.getSettingEditSession; } });
Object.defineProperty(exports, "clearSettingEditSession", { enumerable: true, get: function () { return settingsMenu_1.clearSettingEditSession; } });
const systemControl_1 = require("./admin/systemControl");
const dataActions_1 = require("./admin/dataActions");
const rejectionReasonsMenu_1 = require("./admin/rejectionReasonsMenu");
exports.adminMenuCallbacks = new grammy_1.Composer();
// Compose submodules into main callbacks
exports.adminMenuCallbacks.use(settingsMenu_1.settingsMenuCallbacks);
exports.adminMenuCallbacks.use(systemControl_1.systemControlCallbacks);
exports.adminMenuCallbacks.use(dataActions_1.dataActionsCallbacks);
exports.adminMenuCallbacks.use(rejectionReasonsMenu_1.rejectionReasonsMenuCallbacks);
/**
 * ==========================================
 * NEW ADMIN ACTION MENU CALLBACKS
 * ==========================================
 */
/**
 * Close admin action menu
 */
exports.adminMenuCallbacks.callbackQuery("admin_action:close", async (ctx) => {
    const user = ctx.dbUser;
    if (user.role !== "admin") {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    try {
        await ctx.deleteMessage();
    }
    catch (error) {
        logger_1.logger.debug("Failed to delete menu message", { error });
    }
    await (0, helpers_1.safeAnswerCallback)(ctx, "Menu closed");
});
/**
 * Approvals & Flags submenu
 */
exports.adminMenuCallbacks.callbackQuery("admin_action:pending", async (ctx) => {
    const user = ctx.dbUser;
    if (user.role !== "admin") {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    await (0, helpers_1.safeEditMessageText)(ctx, "🔧 Admin / 📋 Approvals\n\n" +
        "Select an item:", {
        parse_mode: "HTML",
        reply_markup: new grammy_1.InlineKeyboard()
            .text("📝 Pending Approvals", "admin_action:pendingapprovals").text("❓ Incomplete Users", "admin_action:incompleteusers")
            .row()
            .text("🚩 View Flags", "admin_action:flags")
            .row()
            .text("⬅️ Back", "admin_action:back").text("❌ Close", "admin_action:close"),
    });
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
/**
 * Lobby Config submenu
 */
exports.adminMenuCallbacks.callbackQuery("admin_action:lobby", async (ctx) => {
    const user = ctx.dbUser;
    if (user.role !== "admin") {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    await (0, helpers_1.safeEditMessageText)(ctx, "🔧 Admin / 📢 Lobby\n\n" +
        "Select an action:", {
        parse_mode: "HTML",
        reply_markup: new grammy_1.InlineKeyboard()
            .text("📢 Send Announcement", "admin_action:announce")
            .row()
            .text("📜 Edit Rules", "admin_action:editrules").text("👋 Edit Welcome", "admin_action:editwelcome")
            .row()
            .text("⬅️ Back", "admin_action:back").text("❌ Close", "admin_action:close"),
    });
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
/**
 * Topic Cleanup submenu
 */
exports.adminMenuCallbacks.callbackQuery("admin_action:cleanup", async (ctx) => {
    const user = ctx.dbUser;
    if (user.role !== "admin") {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    await (0, helpers_1.safeEditMessageText)(ctx, "🔧 Admin / 🔧 System / 🧹 Cleanup\n\n" +
        "Select a topic to clear:", {
        parse_mode: "HTML",
        reply_markup: new grammy_1.InlineKeyboard()
            .text("📋 Bot Log", "admin_action:clearbotlog").text("✅ Approvals", "admin_action:clearapprovals")
            .row()
            .text("🔍 Audit Log", "admin_action:clearaudit").text("🚩 Flags", "admin_action:clearflag")
            .row()
            .text("🗑️ Clear Queues", "admin_action:clearqueues")
            .row()
            .text("⬅️ Back", "admin:system").text("❌ Close", "admin_action:close"),
    });
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
/**
 * Create Poll - Launch poll creation menu
 */
exports.adminMenuCallbacks.callbackQuery("admin_action:createpoll", async (ctx) => {
    const user = ctx.dbUser;
    if (user.role !== "admin") {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    try {
        const { startPollCreation } = await Promise.resolve().then(() => __importStar(require("./admin/pollCreationMenu")));
        await (0, helpers_1.safeAnswerCallback)(ctx);
        await startPollCreation(ctx);
    }
    catch (error) {
        logger_1.logger.error("Error starting poll creation", { error });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error starting poll creation");
    }
});
/**
 * Back to main admin action menu
 */
exports.adminMenuCallbacks.callbackQuery("admin_action:back", async (ctx) => {
    const user = ctx.dbUser;
    if (user.role !== "admin") {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    await (0, helpers_1.safeEditMessageText)(ctx, "🔧 <b>Admin Panel</b>\n\n" +
        "Manage the lobby:\n" +
        "• <b>Users</b> - Promote, whitelist, view members\n" +
        "• <b>Moderation</b> - Warn, mute, kick, ban, view warnings\n" +
        "• <b>Approvals</b> - Pending approvals, incomplete users, flags\n" +
        "• <b>Polls</b> - Create and manage polls\n" +
        "• <b>Lobby</b> - Announcements, rules, welcome message\n" +
        "• <b>System</b> - Control, stats, cleanup, rate limits", {
        parse_mode: "HTML",
        reply_markup: new grammy_1.InlineKeyboard()
            .text("👥 Users", "admin_action:users").text("⚡ Moderation", "admin:moderation")
            .row()
            .text("📋 Approvals", "admin_action:pending").text("📊 Polls", "admin:polls:0")
            .row()
            .text("📢 Lobby", "admin_action:lobby").text("🔧 System", "admin:system")
            .row()
            .text("❌ Close", "admin_action:close"),
    });
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
// Pending approvals - directly shows the pending approvals list
exports.adminMenuCallbacks.callbackQuery("admin_action:announce", async (ctx) => {
    const user = ctx.dbUser;
    if (user.role !== "admin" && user.role !== "mod") {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Moderator/Admin only");
        return;
    }
    await (0, helpers_1.safeEditMessageText)(ctx, "📢 <b>Send Announcement</b>\n\n" +
        "To send an announcement to all active users, use the command:\n" +
        "<code>/announce &lt;message&gt;</code>\n\n" +
        "The announcement will be sent as a pinned message to all users who have been active recently.\n\n" +
        "<b>Example:</b>\n" +
        "<code>/announce Important: Server maintenance tomorrow at 2 PM UTC</code>", {
        parse_mode: "HTML",
        reply_markup: new grammy_1.InlineKeyboard()
            .text("⬅️ Back", "admin_action:lobby").text("❌ Close", "admin_action:close"),
    });
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
// Edit rules - shows instructions to use /editrules
exports.adminMenuCallbacks.callbackQuery("admin_action:editrules", async (ctx) => {
    const user = ctx.dbUser;
    if (user.role !== "admin") {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    await (0, helpers_1.safeEditMessageText)(ctx, "📜 <b>Edit Rules</b>\n\n" +
        "To manage lobby rules, use the command:\n" +
        "<code>/editrules</code>\n\n" +
        "This opens an interactive editor where you can:\n" +
        "• Add new rules\n" +
        "• Toggle rules on/off\n" +
        "• Delete existing rules\n" +
        "• Reorder rules", {
        parse_mode: "HTML",
        reply_markup: new grammy_1.InlineKeyboard()
            .text("⬅️ Back", "admin_action:lobby").text("❌ Close", "admin_action:close"),
    });
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
// Edit welcome - shows instructions to use /editwelcome
exports.adminMenuCallbacks.callbackQuery("admin_action:editwelcome", async (ctx) => {
    const user = ctx.dbUser;
    if (user.role !== "admin") {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    await (0, helpers_1.safeEditMessageText)(ctx, "👋 <b>Edit Welcome Message</b>\n\n" +
        "To manage the welcome message shown to new users, use the command:\n" +
        "<code>/editwelcome</code>\n\n" +
        "This opens an interactive editor where you can customize the message sent when users join.", {
        parse_mode: "HTML",
        reply_markup: new grammy_1.InlineKeyboard()
            .text("⬅️ Back", "admin_action:lobby").text("❌ Close", "admin_action:close"),
    });
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
// Clear bot log - shows confirmation dialog
exports.adminMenuCallbacks.callbackQuery("admin_action:clearbotlog", async (ctx) => {
    const user = ctx.dbUser;
    if (user.role !== "admin") {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    if (!config_1.config.botLogTopicId) {
        await (0, helpers_1.safeEditMessageText)(ctx, "❌ <b>Bot Log Topic Not Configured</b>\n\n" +
            "The bot log topic is not configured in the environment.", {
            parse_mode: "HTML",
            reply_markup: new grammy_1.InlineKeyboard()
                .text("⬅️ Back", "admin_action:cleanup").text("❌ Close", "admin_action:close"),
        });
        await (0, helpers_1.safeAnswerCallback)(ctx);
        return;
    }
    await (0, helpers_1.safeEditMessageText)(ctx, "⚠️ <b>Clear Bot Log Topic</b>\n\n" +
        "This will delete all messages in the bot log topic.\n\n" +
        "Are you sure you want to continue?", {
        parse_mode: "HTML",
        reply_markup: new grammy_1.InlineKeyboard()
            .text("✅ Yes, Clear Bot Log", "confirm_clear_botlog")
            .row()
            .text("⬅️ Back", "admin_action:cleanup").text("❌ Cancel", "admin_action:cleanup"),
    });
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
// Clear approvals - shows confirmation dialog
exports.adminMenuCallbacks.callbackQuery("admin_action:clearapprovals", async (ctx) => {
    const user = ctx.dbUser;
    if (user.role !== "admin") {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    if (!config_1.config.approvalTopicId) {
        await (0, helpers_1.safeEditMessageText)(ctx, "❌ <b>Approval Topic Not Configured</b>\n\n" +
            "The approval topic is not configured in the environment.", {
            parse_mode: "HTML",
            reply_markup: new grammy_1.InlineKeyboard()
                .text("⬅️ Back", "admin_action:cleanup").text("❌ Close", "admin_action:close"),
        });
        await (0, helpers_1.safeAnswerCallback)(ctx);
        return;
    }
    await (0, helpers_1.safeEditMessageText)(ctx, "⚠️ <b>Clear Approval Topic</b>\n\n" +
        "This will delete all messages in the approval topic.\n\n" +
        "Are you sure you want to continue?", {
        parse_mode: "HTML",
        reply_markup: new grammy_1.InlineKeyboard()
            .text("✅ Yes, Clear Approvals", "confirm_clear_approvals")
            .row()
            .text("⬅️ Back", "admin_action:cleanup").text("❌ Cancel", "admin_action:cleanup"),
    });
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
// Clear audit - shows confirmation dialog
exports.adminMenuCallbacks.callbackQuery("admin_action:clearaudit", async (ctx) => {
    const user = ctx.dbUser;
    if (user.role !== "admin") {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    if (!config_1.config.auditLogTopicId) {
        await (0, helpers_1.safeEditMessageText)(ctx, "❌ <b>Audit Log Topic Not Configured</b>\n\n" +
            "The audit log topic is not configured in the environment.", {
            parse_mode: "HTML",
            reply_markup: new grammy_1.InlineKeyboard()
                .text("⬅️ Back", "admin_action:cleanup").text("❌ Close", "admin_action:close"),
        });
        await (0, helpers_1.safeAnswerCallback)(ctx);
        return;
    }
    await (0, helpers_1.safeEditMessageText)(ctx, "⚠️ <b>Clear Audit Log Topic</b>\n\n" +
        "This will delete all messages in the audit log topic.\n\n" +
        "Are you sure you want to continue?", {
        parse_mode: "HTML",
        reply_markup: new grammy_1.InlineKeyboard()
            .text("✅ Yes, Clear Audit Log", "confirm_clear_audit")
            .row()
            .text("⬅️ Back", "admin_action:cleanup").text("❌ Cancel", "admin_action:cleanup"),
    });
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
// Clear flag - shows confirmation dialog
exports.adminMenuCallbacks.callbackQuery("admin_action:clearflag", async (ctx) => {
    const user = ctx.dbUser;
    if (user.role !== "admin") {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    if (!config_1.config.flagTopicId) {
        await (0, helpers_1.safeEditMessageText)(ctx, "❌ <b>Flag Topic Not Configured</b>\n\n" +
            "The flag topic is not configured in the environment.", {
            parse_mode: "HTML",
            reply_markup: new grammy_1.InlineKeyboard()
                .text("⬅️ Back", "admin_action:cleanup").text("❌ Close", "admin_action:close"),
        });
        await (0, helpers_1.safeAnswerCallback)(ctx);
        return;
    }
    await (0, helpers_1.safeEditMessageText)(ctx, "⚠️ <b>Clear Flag Topic</b>\n\n" +
        "This will delete all messages in the flag topic.\n\n" +
        "Are you sure you want to continue?", {
        parse_mode: "HTML",
        reply_markup: new grammy_1.InlineKeyboard()
            .text("✅ Yes, Clear Flags", "confirm_clear_flag")
            .row()
            .text("⬅️ Back", "admin_action:cleanup").text("❌ Cancel", "admin_action:cleanup"),
    });
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
// Clear queues - shows confirmation dialog
exports.adminMenuCallbacks.callbackQuery("admin_action:clearqueues", async (ctx) => {
    const user = ctx.dbUser;
    if (user.role !== "admin") {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    await (0, helpers_1.safeEditMessageText)(ctx, "⚠️ <b>Clear Message Queues</b>\n\n" +
        "This will clear all message processing queues:\n" +
        "• Telegram API queue\n" +
        "• Sender throttle queue\n" +
        "• Media group buffer\n\n" +
        "⚠️ Use this only if messages are stuck in queues!\n\n" +
        "Are you sure you want to continue?", {
        parse_mode: "HTML",
        reply_markup: new grammy_1.InlineKeyboard()
            .text("✅ Yes, Clear All Queues", "confirm_clear_queues")
            .row()
            .text("⬅️ Back", "admin_action:cleanup").text("❌ Cancel", "admin_action:cleanup"),
    });
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
/**
 * Confirm clear queues
 */
exports.adminMenuCallbacks.callbackQuery("confirm_clear_queues", async (ctx) => {
    const user = ctx.dbUser;
    if (user.role !== "admin") {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only", true);
        return;
    }
    await (0, helpers_1.safeEditMessageText)(ctx, "🔄 Clearing all queues...", {
        parse_mode: "HTML",
    });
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
        await (0, helpers_1.safeEditMessageText)(ctx, successMessage, { parse_mode: "HTML" });
        // Log to audit
        await (0, auditLog_1.auditAdminAction)(user.alias, "Clear Queues", "Manually cleared all message queues and reset bot state via admin menu");
        await (0, helpers_1.safeAnswerCallback)(ctx, "✅ Queues cleared");
        logger_1.logger.info(`Admin ${user.id} (${user.alias}) cleared all queues`);
    }
    catch (error) {
        logger_1.logger.error("Error clearing queues", { error, userId: user.id });
        await (0, helpers_1.safeEditMessageText)(ctx, "❌ Failed to clear queues. Check logs for details.", { parse_mode: "HTML" });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error occurred");
    }
});
