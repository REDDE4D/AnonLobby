"use strict";
/**
 * Warning Management Callbacks
 * View and manage user warnings
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.warningManagementCallbacks = void 0;
const grammy_1 = require("grammy");
const logger_1 = require("../../../../utils/logger");
const helpers_1 = require("../shared/helpers");
const auditLog_1 = require("../../../../utils/auditLog");
const db_1 = require("../../../../db");
exports.warningManagementCallbacks = new grammy_1.Composer();
/**
 * Warning Management List (with pagination)
 * 🔧 Settings / 📋 Warning Management
 */
exports.warningManagementCallbacks.callbackQuery(/^warnings:list(?::(\d+))?$/, async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasAdminPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    const page = ctx.match[1] ? parseInt(ctx.match[1]) : 0;
    const pageSize = 10;
    // Get all warnings with user info, grouped by user
    const warnings = await (0, db_1.queryMany)(`SELECT
      u.id as user_id,
      u.alias,
      u.telegram_id,
      COUNT(w.id) as warning_count,
      MAX(w.created_at) as last_warning_date,
      MAX(w.reason) as last_warning_reason
    FROM users u
    INNER JOIN warnings w ON w.user_id = u.id
    WHERE w.is_deleted = false
    GROUP BY u.id, u.alias, u.telegram_id
    ORDER BY warning_count DESC, last_warning_date DESC
    LIMIT $1 OFFSET $2`, [pageSize, page * pageSize]);
    // Get total count for pagination
    const totalResult = await (0, db_1.queryMany)(`SELECT COUNT(DISTINCT user_id) as total
    FROM warnings
    WHERE is_deleted = false`);
    const totalUsers = totalResult[0]?.total || 0;
    const totalPages = Math.ceil(totalUsers / pageSize);
    // Breadcrumb navigation
    const breadcrumb = "🔧 Settings / 📋 Warning Management";
    if (warnings.length === 0) {
        await (0, helpers_1.safeEditMessageText)(ctx, `${breadcrumb}\n\n` +
            `No users with active warnings found.\n\n` +
            `<i>All clear!</i>`, {
            parse_mode: "HTML",
            reply_markup: new grammy_1.InlineKeyboard()
                .text("⬅️ Back to Settings", "settings_menu:back")
                .text("🔒 Close", "settings_menu:close"),
        });
        await (0, helpers_1.safeAnswerCallback)(ctx);
        return;
    }
    let message = `${breadcrumb}\n\n`;
    message += `<b>Page ${page + 1} of ${totalPages}</b> (${totalUsers} users with warnings)\n\n`;
    const keyboard = new grammy_1.InlineKeyboard();
    for (const warning of warnings) {
        const lastWarningDate = new Date(warning.last_warning_date);
        message += `<b>${warning.alias}</b> - ${warning.warning_count} warning(s)\n`;
        message += `Last: ${lastWarningDate.toLocaleDateString()} - ${warning.last_warning_reason}\n\n`;
        keyboard
            .text(`👤 ${warning.alias} (${warning.warning_count})`, `warnings:view:${warning.user_id}`)
            .row();
    }
    // Pagination buttons
    if (page > 0) {
        keyboard.text("⬅️ Prev", `warnings:list:${page - 1}`);
    }
    if (page < totalPages - 1) {
        keyboard.text("Next ➡️", `warnings:list:${page + 1}`);
    }
    if (page > 0 || page < totalPages - 1) {
        keyboard.row();
    }
    // Back and close buttons
    keyboard
        .text("⬅️ Back to Settings", "settings_menu:back")
        .text("🔒 Close", "settings_menu:close");
    await (0, helpers_1.safeEditMessageText)(ctx, message, {
        parse_mode: "HTML",
        reply_markup: keyboard,
    });
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
/**
 * View individual user's warnings
 * 🔧 Settings / 📋 Warning Management / 👤 User
 */
exports.warningManagementCallbacks.callbackQuery(/^warnings:view:(\d+)$/, async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasAdminPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    const userId = parseInt(ctx.match[1]);
    const targetUser = await (0, db_1.queryOne)("SELECT id, alias, telegram_id FROM users WHERE id = $1", [userId]);
    if (!targetUser) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ User not found", true);
        return;
    }
    const warnings = await (0, db_1.queryMany)(`SELECT w.id, w.reason, w.created_at, u.alias as issued_by
    FROM warnings w
    LEFT JOIN users u ON u.id = w.issued_by_user_id
    WHERE w.user_id = $1 AND w.is_deleted = false
    ORDER BY w.created_at DESC`, [userId]);
    // Breadcrumb navigation
    const breadcrumb = `🔧 Settings / 📋 Warnings / 👤 ${targetUser.alias}`;
    let message = `${breadcrumb}\n\n`;
    message += `Total warnings: ${warnings.length}\n\n`;
    if (warnings.length > 0) {
        for (let i = 0; i < warnings.length; i++) {
            const warning = warnings[i];
            const date = new Date(warning.created_at);
            message += `<b>${i + 1}.</b> ${date.toLocaleDateString()}\n`;
            message += `   Reason: ${warning.reason}\n`;
            message += `   By: ${warning.issued_by || "System"}\n\n`;
        }
    }
    await (0, helpers_1.safeEditMessageText)(ctx, message, {
        parse_mode: "HTML",
        reply_markup: new grammy_1.InlineKeyboard()
            .text("🗑️ Clear All Warnings", `warnings:clear:${userId}`)
            .row()
            .text("« Back to List", "warnings:list")
            .text("🔒 Close", "settings_menu:close"),
    });
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
/**
 * Clear all warnings for a user
 */
exports.warningManagementCallbacks.callbackQuery(/^warnings:clear:(\d+)$/, async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasAdminPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    const userId = parseInt(ctx.match[1]);
    const targetUser = await (0, db_1.queryOne)("SELECT alias FROM users WHERE id = $1", [userId]);
    if (!targetUser) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ User not found", true);
        return;
    }
    try {
        await (0, db_1.query)("UPDATE warnings SET is_deleted = true WHERE user_id = $1", [
            userId,
        ]);
        await (0, auditLog_1.auditAdminAction)(user.alias, `Warnings Cleared: ${targetUser.alias}`, "All warnings marked as deleted by admin");
        await (0, helpers_1.safeAnswerCallback)(ctx, "✅ All warnings cleared", false);
        await (0, helpers_1.safeEditMessageText)(ctx, `✅ <b>Warnings Cleared</b>\n\n` +
            `All warnings for <b>${targetUser.alias}</b> have been removed.`, {
            parse_mode: "HTML",
            reply_markup: new grammy_1.InlineKeyboard()
                .text("« Back to List", "warnings:list")
                .text("🔒 Close", "settings_menu:close"),
        });
    }
    catch (error) {
        logger_1.logger.error("Failed to clear warnings", { error });
        await (0, helpers_1.safeAnswerCallback)(ctx, `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`, true);
    }
});
