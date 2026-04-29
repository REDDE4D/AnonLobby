"use strict";
/**
 * Topic Text Input Sessions
 *
 * Handles text input for topic creation (name) and renaming.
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
exports.handleTopicTextInput = handleTopicTextInput;
const logger_1 = require("../../../utils/logger");
const telegram_1 = require("../../../utils/telegram");
const topicManagement_1 = require("../callbacks/admin/topicManagement");
const topicService = __importStar(require("../../services/topicService"));
const roleService_1 = require("../../services/roleService");
const auditLog_1 = require("../../../utils/auditLog");
const grammy_1 = require("grammy");
/**
 * Handle topic text input session (create name or rename)
 * Returns true if a session was active and handled, false otherwise
 */
async function handleTopicTextInput(ctx, user) {
    const session = (0, topicManagement_1.getTopicSession)(user.telegram_id);
    if (!session)
        return false;
    if (!(0, roleService_1.hasPermission)(user, "manage_topics")) {
        (0, topicManagement_1.clearTopicSession)(user.telegram_id);
        return true;
    }
    const text = ctx.message && "text" in ctx.message ? (ctx.message.text ?? "") : "";
    // Validate name length
    if (text.length < 3 || text.length > 64) {
        await ctx.reply(`❌ Topic name must be 3-64 characters. You entered ${text.length} characters.\n\nPlease try again or press Cancel.`, { parse_mode: "HTML" });
        return true;
    }
    try {
        if (session.action === "create_name") {
            // Check for duplicate name
            const existing = await topicService.getAllTopics();
            if (existing.some((t) => t.name.toLowerCase() === text.toLowerCase())) {
                await ctx.reply(`❌ A topic named "<b>${(0, telegram_1.escapeHtml)(text)}</b>" already exists. Please choose a different name.`, { parse_mode: "HTML" });
                return true;
            }
            const topic = await topicService.createTopic(text, undefined, undefined, false, user.id);
            (0, topicManagement_1.clearTopicSession)(user.telegram_id);
            await (0, auditLog_1.auditAdminAction)(user.alias, `Topic: Created "${topic.name}"`, "");
            const keyboard = new grammy_1.InlineKeyboard()
                .text("📂 View Topics", "manage_topics:list")
                .text("🔄 Sync to Users", `manage_topics:sync:${topic.id}`);
            await ctx.reply(`✅ Topic "<b>${(0, telegram_1.escapeHtml)(topic.name)}</b>" created!\n\n` +
                `Use "Sync to Users" to create this topic in all users' chats.`, {
                parse_mode: "HTML",
                reply_markup: keyboard,
            });
        }
        else if (session.action === "edit_name" && session.topicId) {
            const topic = await topicService.getTopicById(session.topicId);
            if (!topic) {
                (0, topicManagement_1.clearTopicSession)(user.telegram_id);
                await ctx.reply("❌ Topic not found. It may have been deleted.");
                return true;
            }
            // Check for duplicate name (excluding current topic)
            const existing = await topicService.getAllTopics();
            if (existing.some((t) => t.id !== session.topicId &&
                t.name.toLowerCase() === text.toLowerCase())) {
                await ctx.reply(`❌ A topic named "<b>${(0, telegram_1.escapeHtml)(text)}</b>" already exists. Please choose a different name.`, { parse_mode: "HTML" });
                return true;
            }
            const oldName = topic.name;
            await topicService.updateTopic(session.topicId, { name: text });
            (0, topicManagement_1.clearTopicSession)(user.telegram_id);
            await (0, auditLog_1.auditAdminAction)(user.alias, `Topic: Renamed "${oldName}" to "${text}"`, "");
            const keyboard = new grammy_1.InlineKeyboard().text("⬅️ Back to Topic", `manage_topics:view:${session.topicId}`);
            await ctx.reply(`✅ Topic renamed from "<b>${(0, telegram_1.escapeHtml)(oldName)}</b>" to "<b>${(0, telegram_1.escapeHtml)(text)}</b>"`, {
                parse_mode: "HTML",
                reply_markup: keyboard,
            });
        }
    }
    catch (error) {
        logger_1.logger.error("Error handling topic text input", { error });
        (0, topicManagement_1.clearTopicSession)(user.telegram_id);
        await ctx.reply("❌ An error occurred. Please try again.");
    }
    return true;
}
