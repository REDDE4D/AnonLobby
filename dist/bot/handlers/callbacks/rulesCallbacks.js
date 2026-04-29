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
exports.rulesCallbacks = void 0;
const grammy_1 = require("grammy");
const logger_1 = require("../../../utils/logger");
const helpers_1 = require("./shared/helpers");
exports.rulesCallbacks = new grammy_1.Composer();
/**
 * Handle edit rule callback
 */
exports.rulesCallbacks.callbackQuery(/^edit_rule:(\d+)$/, async (ctx) => {
    const ruleId = parseInt(ctx.match[1]);
    const user = ctx.dbUser;
    if (user.role !== "admin") {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    const { getRuleById } = await Promise.resolve().then(() => __importStar(require("../../services/rulesService")));
    const rule = await getRuleById(ruleId);
    if (!rule) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Rule not found");
        return;
    }
    const message = `<b>Edit Rule</b>\n\n` +
        `<b>Current:</b>\n` +
        `${rule.icon} <b>${rule.title}</b>\n` +
        `${rule.description}\n\n` +
        `Status: ${rule.is_active ? "✅ Active" : "❌ Inactive"}\n\n` +
        `What would you like to do?`;
    await (0, helpers_1.safeEditMessageText)(ctx, message, {
        parse_mode: "HTML",
        reply_markup: new grammy_1.InlineKeyboard()
            .text("🎨 Change Icon", `rule_icon:${ruleId}`)
            .text("✏️ Edit Text", `rule_text:${ruleId}`)
            .row()
            .text(rule.is_active ? "❌ Disable" : "✅ Enable", `rule_toggle:${ruleId}`)
            .text("🗑️ Delete", `rule_delete:${ruleId}`)
            .row()
            .text("⬅️ Back", "back_to_rules"),
    });
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
/**
 * Handle add new rule callback
 */
exports.rulesCallbacks.callbackQuery("add_rule", async (ctx) => {
    const user = ctx.dbUser;
    if (user.role !== "admin") {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    await (0, helpers_1.safeEditMessageText)(ctx, `<b>Add New Rule</b>\n\n` + `First, choose an icon for the rule:`, {
        parse_mode: "HTML",
        reply_markup: await createIconSelector(),
    });
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
/**
 * Handle rule icon selection
 */
exports.rulesCallbacks.callbackQuery(/^rule_icon:(\d+)$/, async (ctx) => {
    const ruleId = parseInt(ctx.match[1]);
    await (0, helpers_1.safeEditMessageText)(ctx, `<b>Choose New Icon</b>\n\nSelect an icon for the rule:`, {
        parse_mode: "HTML",
        reply_markup: await createIconSelector(ruleId),
    });
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
/**
 * Handle rule text edit
 */
exports.rulesCallbacks.callbackQuery(/^rule_text:(\d+)$/, async (ctx) => {
    const ruleId = parseInt(ctx.match[1]);
    const user = ctx.dbUser;
    if (user.role !== "admin") {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    const { getRuleById } = await Promise.resolve().then(() => __importStar(require("../../services/rulesService")));
    const rule = await getRuleById(ruleId);
    if (!rule) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Rule not found");
        return;
    }
    // Set up session with existing icon
    const userId = ctx.from?.id;
    if (userId) {
        helpers_1.ruleEditSessions.set(userId, {
            icon: rule.icon,
            ruleId: ruleId,
        });
    }
    await (0, helpers_1.safeEditMessageText)(ctx, `<b>Edit Rule Text</b>\n\n` +
        `Current:\n${rule.icon} <b>${rule.title}</b>\n${rule.description}\n\n` +
        `Send the new title and description in the format:\n\n` +
        `<code>Title | Description</code>\n\n` +
        `Example:\n<code>Be Respectful | No harassment or hate speech</code>`, { parse_mode: "HTML" });
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
/**
 * Handle icon choice
 */
exports.rulesCallbacks.callbackQuery(/^icon:(.+):(\d+)$/, async (ctx) => {
    const icon = ctx.match[1];
    const ruleId = parseInt(ctx.match[2]);
    // Store in session
    const userId = ctx.from?.id;
    if (userId) {
        helpers_1.ruleEditSessions.set(userId, {
            icon,
            ruleId: ruleId === 0 ? undefined : ruleId,
        });
    }
    await (0, helpers_1.safeAnswerCallback)(ctx, `Icon selected: ${icon}`);
    await (0, helpers_1.safeEditMessageText)(ctx, `<b>Icon Selected: ${icon}</b>\n\n` +
        `Now send the rule title and description in the format:\n\n` +
        `<code>Title | Description</code>\n\n` +
        `Example:\n<code>Be Respectful | No harassment or hate speech</code>`, { parse_mode: "HTML" });
});
/**
 * Handle rule toggle (enable/disable)
 */
exports.rulesCallbacks.callbackQuery(/^rule_toggle:(\d+)$/, async (ctx) => {
    const ruleId = parseInt(ctx.match[1]);
    const { toggleRuleStatus, getRuleById } = await Promise.resolve().then(() => __importStar(require("../../services/rulesService")));
    try {
        await toggleRuleStatus(ruleId);
        const rule = await getRuleById(ruleId);
        if (!rule) {
            await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Rule not found");
            return;
        }
        const message = `<b>Edit Rule</b>\n\n` +
            `<b>Current:</b>\n` +
            `${rule.icon} <b>${rule.title}</b>\n` +
            `${rule.description}\n\n` +
            `Status: ${rule.is_active ? "✅ Active" : "❌ Inactive"}\n\n` +
            `What would you like to do?`;
        await (0, helpers_1.safeEditMessageText)(ctx, message, {
            parse_mode: "HTML",
            reply_markup: new grammy_1.InlineKeyboard()
                .text("🎨 Change Icon", `rule_icon:${ruleId}`)
                .text("✏️ Edit Text", `rule_text:${ruleId}`)
                .row()
                .text(rule.is_active ? "❌ Disable" : "✅ Enable", `rule_toggle:${ruleId}`)
                .text("🗑️ Delete", `rule_delete:${ruleId}`)
                .row()
                .text("⬅️ Back", "back_to_rules"),
        });
        await (0, helpers_1.safeAnswerCallback)(ctx, `✅ Rule ${rule.is_active ? "enabled" : "disabled"}`);
    }
    catch (error) {
        logger_1.logger.error("Error toggling rule", { error });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error updating rule");
    }
});
/**
 * Handle rule delete
 */
exports.rulesCallbacks.callbackQuery(/^rule_delete:(\d+)$/, async (ctx) => {
    const ruleId = parseInt(ctx.match[1]);
    await (0, helpers_1.safeEditMessageText)(ctx, `<b>⚠️ Confirm Delete</b>\n\n` +
        `Are you sure you want to delete this rule?\n` +
        `This action cannot be undone.`, {
        parse_mode: "HTML",
        reply_markup: new grammy_1.InlineKeyboard()
            .text("✅ Yes, Delete", `confirm_delete_rule:${ruleId}`)
            .text("❌ Cancel", `edit_rule:${ruleId}`),
    });
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
/**
 * Handle confirmed rule delete
 */
exports.rulesCallbacks.callbackQuery(/^confirm_delete_rule:(\d+)$/, async (ctx) => {
    const ruleId = parseInt(ctx.match[1]);
    const { deleteRule } = await Promise.resolve().then(() => __importStar(require("../../services/rulesService")));
    try {
        await deleteRule(ruleId);
        await (0, helpers_1.safeAnswerCallback)(ctx, "✅ Rule deleted");
        // Go back to rules list
        await handleBackToRules(ctx);
    }
    catch (error) {
        logger_1.logger.error("Error deleting rule", { error });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error deleting rule");
    }
});
/**
 * Handle back to rules list
 */
exports.rulesCallbacks.callbackQuery("back_to_rules", async (ctx) => {
    await handleBackToRules(ctx);
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
/**
 * Helper to show rules list
 */
async function handleBackToRules(ctx) {
    const { getAllRules } = await Promise.resolve().then(() => __importStar(require("../../services/rulesService")));
    const rules = await getAllRules();
    let message = "📜 <b>Edit Lobby Rules</b>\n\n";
    message += "Click on a rule to edit it, or add a new rule:\n\n";
    const keyboard = new grammy_1.InlineKeyboard();
    for (const rule of rules) {
        const status = rule.is_active ? "✅" : "❌";
        keyboard
            .text(`${status} ${rule.icon} ${rule.title}`, `edit_rule:${rule.id}`)
            .row();
    }
    keyboard.text("➕ Add New Rule", "add_rule");
    await (0, helpers_1.safeEditMessageText)(ctx, message, {
        parse_mode: "HTML",
        reply_markup: keyboard,
    });
}
/**
 * Helper to create icon selector keyboard
 */
async function createIconSelector(ruleId) {
    const icons = [
        "🤝",
        "🚫",
        "📊",
        "✅",
        "🔒",
        "⚠️",
        "📌",
        "💬",
        "🎯",
        "⭐",
        "🔔",
        "📢",
    ];
    const keyboard = new grammy_1.InlineKeyboard();
    // Create rows of 4 icons each
    for (let i = 0; i < icons.length; i += 4) {
        const rowIcons = icons.slice(i, i + 4);
        for (const icon of rowIcons) {
            keyboard.text(icon, `icon:${icon}:${ruleId || 0}`);
        }
        keyboard.row();
    }
    keyboard.text("⬅️ Back", ruleId ? `edit_rule:${ruleId}` : "back_to_rules");
    return keyboard;
}
/**
 * Handle text input for rule editing
 */
exports.rulesCallbacks.on("message:text", async (ctx, next) => {
    const userId = ctx.from?.id;
    const user = ctx.dbUser;
    // Check if user has a rule editing session
    if (!userId || !helpers_1.ruleEditSessions.has(userId)) {
        return next(); // Not editing a rule, pass to next handler
    }
    // Admin-only for rule editing
    if (user.role !== "admin") {
        await ctx.reply("❌ Only admins can edit rules.");
        helpers_1.ruleEditSessions.delete(userId);
        return;
    }
    const session = helpers_1.ruleEditSessions.get(userId);
    const text = ctx.message.text;
    // Parse format: "Title | Description"
    const parts = text.split("|").map((s) => s.trim());
    if (parts.length !== 2 || !parts[0] || !parts[1]) {
        await ctx.reply(`❌ <b>Invalid Format</b>\n\n` +
            `Please use the format: <code>Title | Description</code>\n\n` +
            `Example:\n<code>Be Respectful | No harassment or hate speech</code>`, { parse_mode: "HTML" });
        return;
    }
    const [title, description] = parts;
    try {
        const { createRule, updateRule, getAllRules } = await Promise.resolve().then(() => __importStar(require("../../services/rulesService")));
        if (session.ruleId) {
            // Update existing rule
            await updateRule(session.ruleId, session.icon, title, description);
            await ctx.reply(`✅ <b>Rule Updated</b>\n\n` +
                `${session.icon} <b>${title}</b>\n${description}`, { parse_mode: "HTML" });
        }
        else {
            // Create new rule
            const existingRules = await getAllRules();
            const nextRuleNumber = existingRules.length + 1;
            await createRule(nextRuleNumber, session.icon, title, description);
            await ctx.reply(`✅ <b>Rule Created</b>\n\n` +
                `${session.icon} <b>${title}</b>\n${description}\n\n` +
                `Rule #${nextRuleNumber}`, { parse_mode: "HTML" });
        }
        // Clean up session
        helpers_1.ruleEditSessions.delete(userId);
    }
    catch (error) {
        logger_1.logger.error("Error saving rule", { error, userId });
        await ctx.reply("❌ Error saving rule. Please try again.");
    }
});
