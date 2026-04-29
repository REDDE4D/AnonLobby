"use strict";
/**
 * Rejection Reasons Menu Callbacks
 * Handles all rejection reason management actions (CRUD, stats viewing)
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.rejectionReasonsMenuCallbacks = void 0;
exports.getRejectionReasonEditSession = getRejectionReasonEditSession;
exports.setRejectionReasonEditSession = setRejectionReasonEditSession;
exports.clearRejectionReasonEditSession = clearRejectionReasonEditSession;
const grammy_1 = require("grammy");
const logger_1 = require("../../../../utils/logger");
const lruCache_1 = require("../../../../utils/lruCache");
const rejectionReasonService_1 = require("../../../services/rejectionReasonService");
const helpers_1 = require("../shared/helpers");
const telegram_1 = require("../../../../utils/telegram");
exports.rejectionReasonsMenuCallbacks = new grammy_1.Composer();
const rejectionReasonEditSessions = new lruCache_1.LRUCache({
    maxSize: 1000,
    ttlMs: 15 * 60 * 1000, // 15 minutes
});
rejectionReasonEditSessions.startAutoCleanup();
/**
 * Export session accessors for external use (moderationTextHandler)
 */
function getRejectionReasonEditSession(telegramId) {
    return rejectionReasonEditSessions.get(telegramId);
}
function setRejectionReasonEditSession(telegramId, session) {
    rejectionReasonEditSessions.set(telegramId, session);
}
function clearRejectionReasonEditSession(telegramId) {
    rejectionReasonEditSessions.delete(telegramId);
}
/**
 * Main rejection reasons menu
 * Shows list of all reasons with active/inactive status
 */
exports.rejectionReasonsMenuCallbacks.callbackQuery("settings_menu:rejection_reasons", async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasAdminPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    try {
        const reasons = await (0, rejectionReasonService_1.getAllRejectionReasons)();
        const activeCount = await (0, rejectionReasonService_1.getActiveReasonCount)();
        let message = `📝 <b>Rejection Reasons</b>\n\n`;
        message += `Active: ${activeCount}/10\n\n`;
        if (reasons.length === 0) {
            message += `<i>No rejection reasons configured.</i>\n\n`;
        }
        else {
            message += `<b>Configured Reasons:</b>\n`;
            for (const reason of reasons) {
                const status = reason.is_active ? "✅" : "❌";
                message += `${status} ${(0, telegram_1.escapeHtml)(reason.reason_text)}\n`;
            }
            message += `\n`;
        }
        const keyboard = new grammy_1.InlineKeyboard();
        // Add "Add New" button only if under limit
        if (activeCount < 10) {
            keyboard.text("➕ Add New Reason", "rejection_reasons:add").row();
        }
        // Manage and stats buttons
        if (reasons.length > 0) {
            keyboard
                .text("✏️ Manage Reasons", "rejection_reasons:manage")
                .text("📊 View Statistics", "rejection_reasons:stats")
                .row();
        }
        keyboard.text("🔙 Back", "admin_menu");
        await (0, helpers_1.safeEditMessageText)(ctx, message, {
            parse_mode: "HTML",
            reply_markup: keyboard,
        });
        await (0, helpers_1.safeAnswerCallback)(ctx);
    }
    catch (error) {
        logger_1.logger.error("Error in rejection reasons menu", {
            error: error instanceof Error ? error.message : error,
        });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error loading reasons");
    }
});
/**
 * Manage reasons submenu
 * Shows list of all reasons with edit/delete buttons
 */
exports.rejectionReasonsMenuCallbacks.callbackQuery("rejection_reasons:manage", async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasAdminPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    try {
        const reasons = await (0, rejectionReasonService_1.getAllRejectionReasons)();
        let message = `✏️ <b>Manage Rejection Reasons</b>\n\n`;
        message += `Select a reason to edit:\n\n`;
        const keyboard = new grammy_1.InlineKeyboard();
        for (const reason of reasons) {
            const status = reason.is_active ? "✅" : "❌";
            const label = status +
                " " +
                (reason.reason_text.length > 30
                    ? reason.reason_text.substring(0, 30) + "..."
                    : reason.reason_text);
            keyboard.text(label, `rejection_reasons:edit:${reason.id}`).row();
        }
        keyboard.text("🔙 Back", "settings_menu:rejection_reasons");
        await (0, helpers_1.safeEditMessageText)(ctx, message, {
            parse_mode: "HTML",
            reply_markup: keyboard,
        });
        await (0, helpers_1.safeAnswerCallback)(ctx);
    }
    catch (error) {
        logger_1.logger.error("Error in manage rejection reasons", {
            error: error instanceof Error ? error.message : error,
        });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error");
    }
});
/**
 * Add new rejection reason
 * Creates edit session and prompts for text input
 */
exports.rejectionReasonsMenuCallbacks.callbackQuery("rejection_reasons:add", async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasAdminPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    try {
        // Check active limit
        const activeCount = await (0, rejectionReasonService_1.getActiveReasonCount)();
        if (activeCount >= 10) {
            await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Active limit reached (10)");
            return;
        }
        // Create edit session
        setRejectionReasonEditSession(user.telegram_id, {
            action: "add",
        });
        await (0, helpers_1.safeEditMessageText)(ctx, `➕ <b>Add New Rejection Reason</b>\n\n` +
            `Please type the rejection reason text (3-200 characters):`, {
            parse_mode: "HTML",
            reply_markup: new grammy_1.InlineKeyboard()
                .text("❌ Cancel", "settings_menu:rejection_reasons"),
        });
        await (0, helpers_1.safeAnswerCallback)(ctx, "Type rejection reason");
        logger_1.logger.info(`Admin ${user.telegram_id} started adding new rejection reason`);
    }
    catch (error) {
        logger_1.logger.error("Error in add rejection reason", {
            error: error instanceof Error ? error.message : error,
        });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error");
    }
});
/**
 * Edit rejection reason menu
 * Shows options to edit text, toggle status, or delete
 */
exports.rejectionReasonsMenuCallbacks.callbackQuery(/^rejection_reasons:edit:(\d+)$/, async (ctx) => {
    const reasonId = parseInt(ctx.match[1]);
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasAdminPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    try {
        const reason = await (0, rejectionReasonService_1.getRejectionReasonById)(reasonId);
        if (!reason) {
            await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Reason not found");
            return;
        }
        const statusText = reason.is_active ? "✅ Active" : "❌ Inactive";
        const toggleLabel = reason.is_active ? "❌ Deactivate" : "✅ Activate";
        const message = `✏️ <b>Edit Rejection Reason</b>\n\n` +
            `<b>Current Text:</b>\n${(0, telegram_1.escapeHtml)(reason.reason_text)}\n\n` +
            `<b>Status:</b> ${statusText}\n\n` +
            `What would you like to do?`;
        const keyboard = new grammy_1.InlineKeyboard()
            .text("✏️ Edit Text", `rejection_reasons:edittext:${reasonId}`)
            .row()
            .text(toggleLabel, `rejection_reasons:toggle:${reasonId}`)
            .row()
            .text("🗑️ Delete", `rejection_reasons:delete:${reasonId}`)
            .row()
            .text("🔙 Back", "rejection_reasons:manage");
        await (0, helpers_1.safeEditMessageText)(ctx, message, {
            parse_mode: "HTML",
            reply_markup: keyboard,
        });
        await (0, helpers_1.safeAnswerCallback)(ctx);
    }
    catch (error) {
        logger_1.logger.error("Error in edit rejection reason menu", {
            error: error instanceof Error ? error.message : error,
            reasonId,
        });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error");
    }
});
/**
 * Edit rejection reason text
 * Creates edit session and prompts for text input
 */
exports.rejectionReasonsMenuCallbacks.callbackQuery(/^rejection_reasons:edittext:(\d+)$/, async (ctx) => {
    const reasonId = parseInt(ctx.match[1]);
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasAdminPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    try {
        const reason = await (0, rejectionReasonService_1.getRejectionReasonById)(reasonId);
        if (!reason) {
            await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Reason not found");
            return;
        }
        // Create edit session
        setRejectionReasonEditSession(user.telegram_id, {
            action: "edit",
            reasonId,
        });
        await (0, helpers_1.safeEditMessageText)(ctx, `✏️ <b>Edit Rejection Reason Text</b>\n\n` +
            `<b>Current:</b> ${(0, telegram_1.escapeHtml)(reason.reason_text)}\n\n` +
            `Please type the new text (3-200 characters):`, {
            parse_mode: "HTML",
            reply_markup: new grammy_1.InlineKeyboard()
                .text("❌ Cancel", `rejection_reasons:edit:${reasonId}`),
        });
        await (0, helpers_1.safeAnswerCallback)(ctx, "Type new text");
        logger_1.logger.info(`Admin ${user.telegram_id} started editing reason ${reasonId}`);
    }
    catch (error) {
        logger_1.logger.error("Error in edit rejection reason text", {
            error: error instanceof Error ? error.message : error,
            reasonId,
        });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error");
    }
});
/**
 * Toggle rejection reason active status
 */
exports.rejectionReasonsMenuCallbacks.callbackQuery(/^rejection_reasons:toggle:(\d+)$/, async (ctx) => {
    const reasonId = parseInt(ctx.match[1]);
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasAdminPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    try {
        const reason = await (0, rejectionReasonService_1.toggleRejectionReasonStatus)(reasonId);
        if (!reason) {
            await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Cannot toggle - check active limit (10)");
            return;
        }
        logger_1.logger.info(`Admin ${user.telegram_id} toggled reason ${reasonId} to ${reason.is_active ? "active" : "inactive"}`);
        // Update the edit menu with new status
        const statusText = reason.is_active ? "✅ Active" : "❌ Inactive";
        const toggleLabel = reason.is_active ? "❌ Deactivate" : "✅ Activate";
        const message = `✏️ <b>Edit Rejection Reason</b>\n\n` +
            `<b>Current Text:</b>\n${(0, telegram_1.escapeHtml)(reason.reason_text)}\n\n` +
            `<b>Status:</b> ${statusText}\n\n` +
            `What would you like to do?`;
        const keyboard = new grammy_1.InlineKeyboard()
            .text("✏️ Edit Text", `rejection_reasons:edittext:${reasonId}`)
            .row()
            .text(toggleLabel, `rejection_reasons:toggle:${reasonId}`)
            .row()
            .text("🗑️ Delete", `rejection_reasons:delete:${reasonId}`)
            .row()
            .text("🔙 Back", "rejection_reasons:manage");
        await (0, helpers_1.safeEditMessageText)(ctx, message, {
            parse_mode: "HTML",
            reply_markup: keyboard,
        });
        await (0, helpers_1.safeAnswerCallback)(ctx, reason.is_active ? "✅ Activated" : "❌ Deactivated");
    }
    catch (error) {
        logger_1.logger.error("Error toggling rejection reason", {
            error: error instanceof Error ? error.message : error,
            reasonId,
        });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error");
    }
});
/**
 * Delete rejection reason
 * Shows confirmation or error if reason has been used
 */
exports.rejectionReasonsMenuCallbacks.callbackQuery(/^rejection_reasons:delete:(\d+)$/, async (ctx) => {
    const reasonId = parseInt(ctx.match[1]);
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasAdminPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    try {
        const deleted = await (0, rejectionReasonService_1.deleteRejectionReason)(reasonId);
        if (!deleted) {
            await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Cannot delete - reason has been used");
            return;
        }
        await (0, helpers_1.safeAnswerCallback)(ctx, "🗑️ Deleted");
        logger_1.logger.info(`Admin ${user.telegram_id} deleted rejection reason ${reasonId}`);
        // Return to manage menu
        const reasons = await (0, rejectionReasonService_1.getAllRejectionReasons)();
        let message = `✏️ <b>Manage Rejection Reasons</b>\n\n`;
        message += `Select a reason to edit:\n\n`;
        const keyboard = new grammy_1.InlineKeyboard();
        for (const reason of reasons) {
            const status = reason.is_active ? "✅" : "❌";
            const label = status +
                " " +
                (reason.reason_text.length > 30
                    ? reason.reason_text.substring(0, 30) + "..."
                    : reason.reason_text);
            keyboard.text(label, `rejection_reasons:edit:${reason.id}`).row();
        }
        keyboard.text("🔙 Back", "settings_menu:rejection_reasons");
        await (0, helpers_1.safeEditMessageText)(ctx, message, {
            parse_mode: "HTML",
            reply_markup: keyboard,
        });
    }
    catch (error) {
        logger_1.logger.error("Error deleting rejection reason", {
            error: error instanceof Error ? error.message : error,
            reasonId,
        });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error");
    }
});
/**
 * View rejection reason statistics
 */
exports.rejectionReasonsMenuCallbacks.callbackQuery("rejection_reasons:stats", async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasAdminPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    try {
        const stats = await (0, rejectionReasonService_1.getRejectionReasonStats)();
        let message = `📊 <b>Rejection Reason Statistics</b>\n\n`;
        if (stats.length === 0) {
            message += `<i>No rejections recorded yet.</i>\n\n`;
        }
        else {
            // Group by custom vs preset
            const presetStats = stats.filter((s) => !s.is_custom);
            const customStats = stats.filter((s) => s.is_custom);
            if (presetStats.length > 0) {
                message += `<b>Preset Reasons:</b>\n`;
                for (const stat of presetStats) {
                    message += `• ${(0, telegram_1.escapeHtml)(stat.reason_text)}: ${stat.usage_count} (${stat.percentage.toFixed(1)}%)\n`;
                }
                message += `\n`;
            }
            if (customStats.length > 0) {
                const totalCustom = customStats.reduce((sum, s) => sum + s.usage_count, 0);
                const totalCustomPercent = customStats.reduce((sum, s) => sum + s.percentage, 0);
                message += `<b>Custom Reasons:</b> ${totalCustom} (${totalCustomPercent.toFixed(1)}%)\n`;
            }
        }
        await (0, helpers_1.safeEditMessageText)(ctx, message, {
            parse_mode: "HTML",
            reply_markup: new grammy_1.InlineKeyboard()
                .text("🔙 Back", "settings_menu:rejection_reasons"),
        });
        await (0, helpers_1.safeAnswerCallback)(ctx);
    }
    catch (error) {
        logger_1.logger.error("Error viewing rejection reason stats", {
            error: error instanceof Error ? error.message : error,
        });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error");
    }
});
