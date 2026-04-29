"use strict";
/**
 * Topic Management Command Handler
 *
 * /managetopics - Manage lobby topics (admin only)
 * Opens an interactive menu for creating, editing, and deleting topics.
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
exports.topicManagementHandler = void 0;
const grammy_1 = require("grammy");
const roleService_1 = require("../../../services/roleService");
const topicService = __importStar(require("../../../services/topicService"));
const settingsManager_1 = require("../../../../utils/settingsManager");
exports.topicManagementHandler = new grammy_1.Composer();
/**
 * /managetopics - Open topic management menu (requires manage_topics permission)
 */
exports.topicManagementHandler.command("managetopics", async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, roleService_1.hasPermission)(user, "manage_topics")) {
        await ctx.reply("❌ You don't have permission to manage topics.");
        return;
    }
    const topicsEnabled = settingsManager_1.settingsManager.getTopicsEnabled();
    const topics = await topicService.getAllTopics();
    let message = `📂 <b>Lobby Topics Management</b>\n\n`;
    message += `Status: ${topicsEnabled ? "✅ Enabled" : "❌ Disabled"}\n`;
    message += `Topics: ${topics.length}\n\n`;
    if (topics.length > 0) {
        for (const topic of topics) {
            const userCount = await topicService.getTopicUserCount(topic.id);
            const adminBadge = topic.is_admin_only ? " 🔒" : "";
            message += `• <b>${topic.name}</b>${adminBadge} (${userCount} users)\n`;
        }
    }
    else {
        message += "<i>No topics created yet.</i>\n";
    }
    const keyboard = new grammy_1.InlineKeyboard();
    if (topicsEnabled) {
        keyboard.text("➕ Create Topic", "manage_topics:create").row();
        if (topics.length > 0) {
            keyboard.text("📋 Edit Topics", "manage_topics:list").row();
            keyboard.text("🔄 Sync All Users", "manage_topics:sync_all").row();
        }
    }
    keyboard.text("❌ Close", "manage_topics:close");
    await ctx.reply(message, {
        parse_mode: "HTML",
        reply_markup: keyboard,
    });
});
