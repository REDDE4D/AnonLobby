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
exports.maintenanceControlCallbacks = void 0;
/**
 * Maintenance Control Callbacks
 * Handles: All maintenance mode operations
 * Callback prefixes: control:maintenance*, maintenance:*
 */
const grammy = __importStar(require("grammy"));
const logger = __importStar(require("../../../../../utils/logger"));
const helpers = __importStar(require("../../shared/helpers"));
exports.maintenanceControlCallbacks = new grammy.Composer();
/**
 * Helper function to display the maintenance status panel
 */
async function displayMaintenancePanel(ctx) {
    const { getMaintenanceStatus } = await Promise.resolve().then(() => __importStar(require("../../../../services/maintenanceService")));
    const status = getMaintenanceStatus();
    let message = "🛠️ <b>Maintenance Mode Active</b>\n\n";
    message += `<b>Status:</b> ⚠️ Active\n`;
    message += `<b>Reason:</b> ${status.reason}\n`;
    if (status.endTime) {
        const remaining = Math.max(0, status.endTime.getTime() - Date.now());
        const minutes = Math.ceil(remaining / 60000);
        if (minutes > 0) {
            if (minutes >= 60) {
                const hours = Math.floor(minutes / 60);
                const mins = minutes % 60;
                message += `<b>Remaining:</b> ${hours}h ${mins}m\n`;
            }
            else {
                message += `<b>Remaining:</b> ${minutes} minute${minutes !== 1 ? "s" : ""}\n`;
            }
            message += `<b>End time:</b> ${status.endTime.toLocaleTimeString("en-US", {
                hour: "numeric",
                minute: "2-digit",
                hour12: true,
            })}\n`;
        }
        else {
            message += `<b>Status:</b> Ending soon...\n`;
        }
    }
    else {
        message += `<b>Duration:</b> Indefinite\n`;
    }
    message += `<b>Users notified:</b> ${status.messageCount}\n`;
    await helpers.safeEditMessageText(ctx, message, {
        parse_mode: "HTML",
        reply_markup: new grammy.InlineKeyboard()
            .text("+15min", "maintenance:extend:15").text("+30min", "maintenance:extend:30").text("+1hr", "maintenance:extend:60")
            .row()
            .text("-15min", "maintenance:reduce:15").text("-30min", "maintenance:reduce:30")
            .row()
            .text("📝 Edit Reason", "maintenance:edit_reason").text("🔄 Update Now", "maintenance:update_now")
            .row()
            .text("🛑 End Maintenance", "maintenance:end")
            .row()
            .text("⬅️ Back", "settings_menu:control").text("❌ Close", "settings_menu:close"),
    });
}
/**
 * Maintenance Mode Panel
 * Shows current status or duration selection based on state
 */
exports.maintenanceControlCallbacks.callbackQuery("control:maintenance", async (ctx) => {
    const user = ctx.dbUser;
    if (!helpers.hasAdminPermission(user)) {
        await helpers.safeAnswerCallback(ctx, "❌ Admin only");
        return;
    }
    try {
        const { getMaintenanceStatus } = await Promise.resolve().then(() => __importStar(require("../../../../services/maintenanceService")));
        const status = getMaintenanceStatus();
        if (status.isActive) {
            // Show current status + management controls
            let message = "🛠️ <b>Maintenance Mode Active</b>\n\n";
            // Status info
            message += `<b>Status:</b> ⚠️ Active\n`;
            message += `<b>Reason:</b> ${status.reason}\n`;
            if (status.endTime) {
                const remaining = Math.max(0, status.endTime.getTime() - Date.now());
                const minutes = Math.ceil(remaining / 60000);
                if (minutes > 0) {
                    if (minutes >= 60) {
                        const hours = Math.floor(minutes / 60);
                        const mins = minutes % 60;
                        message += `<b>Remaining:</b> ${hours}h ${mins}m\n`;
                    }
                    else {
                        message += `<b>Remaining:</b> ${minutes} minute${minutes !== 1 ? "s" : ""}\n`;
                    }
                    message += `<b>End time:</b> ${status.endTime.toLocaleTimeString("en-US", {
                        hour: "numeric",
                        minute: "2-digit",
                        hour12: true,
                    })}\n`;
                }
                else {
                    message += `<b>Status:</b> Ending soon...\n`;
                }
            }
            else {
                message += `<b>Duration:</b> Indefinite\n`;
            }
            message += `<b>Users notified:</b> ${status.messageCount}\n`;
            await helpers.safeEditMessageText(ctx, message, {
                parse_mode: "HTML",
                reply_markup: new grammy.InlineKeyboard()
                    .text("+15min", "maintenance:extend:15").text("+30min", "maintenance:extend:30").text("+1hr", "maintenance:extend:60")
                    .row()
                    .text("-15min", "maintenance:reduce:15").text("-30min", "maintenance:reduce:30")
                    .row()
                    .text("📝 Edit Reason", "maintenance:edit_reason").text("🔄 Update Now", "maintenance:update_now")
                    .row()
                    .text("🛑 End Maintenance", "maintenance:end")
                    .row()
                    .text("⬅️ Back", "settings_menu:control").text("❌ Close", "settings_menu:close"),
            });
        }
        else {
            // Show duration selection to start maintenance
            const message = "🛠️ <b>Enable Maintenance Mode</b>\n\n" +
                "Select a duration for maintenance mode:\n\n" +
                "• All user messages will be blocked (mods/admins can still send)\n" +
                "• Queue jobs will be paused until maintenance ends\n" +
                "• All users will receive a notification\n\n" +
                "<i>Click a duration to start immediately, or set a custom reason first.</i>";
            await helpers.safeEditMessageText(ctx, message, {
                parse_mode: "HTML",
                reply_markup: new grammy.InlineKeyboard()
                    .text("15 minutes", "maintenance:start:15").text("30 minutes", "maintenance:start:30").text("1 hour", "maintenance:start:60")
                    .row()
                    .text("2 hours", "maintenance:start:120").text("4 hours", "maintenance:start:240").text("Custom...", "maintenance:custom_duration")
                    .row()
                    .text("📝 Set Reason First", "maintenance:set_reason_first")
                    .row()
                    .text("⬅️ Back", "settings_menu:control").text("❌ Close", "settings_menu:close"),
            });
        }
        await helpers.safeAnswerCallback(ctx);
    }
    catch (error) {
        logger.logger.error("Failed to show maintenance panel", { error });
        await helpers.safeAnswerCallback(ctx, `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`, true);
    }
});
/**
 * Start maintenance with preset duration
 */
exports.maintenanceControlCallbacks.callbackQuery(/^maintenance:start:(\d+)$/, async (ctx) => {
    const user = ctx.dbUser;
    if (!helpers.hasAdminPermission(user)) {
        await helpers.safeAnswerCallback(ctx, "❌ Admin only");
        return;
    }
    const match = ctx.match;
    if (!match)
        return;
    const duration = parseInt(match[1], 10);
    try {
        const { startMaintenance } = await Promise.resolve().then(() => __importStar(require("../../../../services/maintenanceService")));
        // Use default reason or check for custom reason in session
        const reason = "System maintenance";
        await helpers.safeEditMessageText(ctx, `🛠️ <b>Starting Maintenance Mode...</b>\n\n` +
            `Duration: ${duration >= 60 ? `${Math.floor(duration / 60)}h ${duration % 60}m` : `${duration} minutes`}\n` +
            `Reason: ${reason}\n\n` +
            `<i>Notifying all users...</i>`, { parse_mode: "HTML" });
        const stats = await startMaintenance(reason, duration, user.telegram_id, user.alias);
        await helpers.safeEditMessageText(ctx, `✅ <b>Maintenance Mode Started</b>\n\n` +
            `Duration: ${duration >= 60 ? `${Math.floor(duration / 60)}h ${duration % 60}m` : `${duration} minutes`}\n` +
            `Reason: ${reason}\n\n` +
            `<b>Notifications sent:</b> ${stats.sent}\n` +
            `<b>Failed:</b> ${stats.failed}`, {
            parse_mode: "HTML",
            reply_markup: new grammy.InlineKeyboard()
                .text("🛠️ Manage Maintenance", "control:maintenance")
                .row()
                .text("⬅️ Back", "settings_menu:control").text("❌ Close", "settings_menu:close"),
        });
        await helpers.safeAnswerCallback(ctx, "✅ Maintenance started", false);
    }
    catch (error) {
        logger.logger.error("Failed to start maintenance", { error });
        await helpers.safeAnswerCallback(ctx, `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`, true);
    }
});
/**
 * Extend maintenance duration
 */
exports.maintenanceControlCallbacks.callbackQuery(/^maintenance:extend:(\d+)$/, async (ctx) => {
    const user = ctx.dbUser;
    if (!helpers.hasAdminPermission(user)) {
        await helpers.safeAnswerCallback(ctx, "❌ Admin only");
        return;
    }
    const match = ctx.match;
    if (!match)
        return;
    const minutes = parseInt(match[1], 10);
    try {
        const { extendMaintenance } = await Promise.resolve().then(() => __importStar(require("../../../../services/maintenanceService")));
        await extendMaintenance(minutes, user.telegram_id, user.alias);
        await helpers.safeAnswerCallback(ctx, `✅ Extended by ${minutes} minutes`, false);
        // Refresh the maintenance panel
        await displayMaintenancePanel(ctx);
    }
    catch (error) {
        logger.logger.error("Failed to extend maintenance", { error });
        await helpers.safeAnswerCallback(ctx, `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`, true);
    }
});
/**
 * Reduce maintenance duration
 */
exports.maintenanceControlCallbacks.callbackQuery(/^maintenance:reduce:(\d+)$/, async (ctx) => {
    const user = ctx.dbUser;
    if (!helpers.hasAdminPermission(user)) {
        await helpers.safeAnswerCallback(ctx, "❌ Admin only");
        return;
    }
    const match = ctx.match;
    if (!match)
        return;
    const minutes = parseInt(match[1], 10);
    try {
        const { reduceMaintenance, endMaintenance } = await Promise.resolve().then(() => __importStar(require("../../../../services/maintenanceService")));
        const shouldEnd = await reduceMaintenance(minutes, user.telegram_id, user.alias);
        if (shouldEnd) {
            await endMaintenance(user.telegram_id, user.alias);
            await helpers.safeAnswerCallback(ctx, "✅ Maintenance ended (time expired)", false);
            await helpers.safeEditMessageText(ctx, `✅ <b>Maintenance Mode Ended</b>\n\n` +
                `The reduced time put the end time in the past.\n` +
                `Maintenance has been automatically ended.`, {
                parse_mode: "HTML",
                reply_markup: new grammy.InlineKeyboard()
                    .text("⬅️ Back", "settings_menu:control").text("❌ Close", "settings_menu:close"),
            });
        }
        else {
            await helpers.safeAnswerCallback(ctx, `✅ Reduced by ${minutes} minutes`, false);
            // Refresh the maintenance panel
            await displayMaintenancePanel(ctx);
        }
    }
    catch (error) {
        logger.logger.error("Failed to reduce maintenance", { error });
        await helpers.safeAnswerCallback(ctx, `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`, true);
    }
});
/**
 * End maintenance mode
 */
exports.maintenanceControlCallbacks.callbackQuery("maintenance:end", async (ctx) => {
    const user = ctx.dbUser;
    if (!helpers.hasAdminPermission(user)) {
        await helpers.safeAnswerCallback(ctx, "❌ Admin only");
        return;
    }
    try {
        const { endMaintenance } = await Promise.resolve().then(() => __importStar(require("../../../../services/maintenanceService")));
        await helpers.safeEditMessageText(ctx, `🛠️ <b>Ending Maintenance Mode...</b>\n\n` +
            `<i>Notifying all users that the bot is back online...</i>`, { parse_mode: "HTML" });
        const notifiedCount = await endMaintenance(user.telegram_id, user.alias);
        await helpers.safeEditMessageText(ctx, `✅ <b>Maintenance Mode Ended</b>\n\n` +
            `The bot is back to normal operation.\n\n` +
            `<b>Users notified:</b> ${notifiedCount}`, {
            parse_mode: "HTML",
            reply_markup: new grammy.InlineKeyboard()
                .text("⬅️ Back", "settings_menu:control").text("❌ Close", "settings_menu:close"),
        });
        await helpers.safeAnswerCallback(ctx, "✅ Maintenance ended", false);
    }
    catch (error) {
        logger.logger.error("Failed to end maintenance", { error });
        await helpers.safeAnswerCallback(ctx, `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`, true);
    }
});
/**
 * Send manual update to all maintenance messages
 */
exports.maintenanceControlCallbacks.callbackQuery("maintenance:update_now", async (ctx) => {
    const user = ctx.dbUser;
    if (!helpers.hasAdminPermission(user)) {
        await helpers.safeAnswerCallback(ctx, "❌ Admin only");
        return;
    }
    try {
        const { updateMaintenanceMessages } = await Promise.resolve().then(() => __importStar(require("../../../../services/maintenanceService")));
        const updatedCount = await updateMaintenanceMessages();
        await helpers.safeAnswerCallback(ctx, `✅ Updated ${updatedCount} messages`, false);
    }
    catch (error) {
        logger.logger.error("Failed to update maintenance messages", { error });
        await helpers.safeAnswerCallback(ctx, `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`, true);
    }
});
/**
 * Set reason before starting maintenance - prompts for text input
 */
exports.maintenanceControlCallbacks.callbackQuery("maintenance:set_reason_first", async (ctx) => {
    const user = ctx.dbUser;
    if (!helpers.hasAdminPermission(user)) {
        await helpers.safeAnswerCallback(ctx, "❌ Admin only");
        return;
    }
    try {
        const { addMaintenanceReasonSession } = await Promise.resolve().then(() => __importStar(require("../../../textInput/maintenanceTextHandler")));
        addMaintenanceReasonSession(user.telegram_id, "set_before_start");
        await helpers.safeEditMessageText(ctx, `📝 <b>Set Maintenance Reason</b>\n\n` +
            `Please type the reason for maintenance that will be shown to users.\n\n` +
            `<i>Example: "Server upgrade in progress" or "Database maintenance"</i>\n\n` +
            `Maximum 500 characters.`, {
            parse_mode: "HTML",
            reply_markup: new grammy.InlineKeyboard()
                .text("❌ Cancel", "control:maintenance"),
        });
        await helpers.safeAnswerCallback(ctx);
    }
    catch (error) {
        logger.logger.error("Failed to set up reason input", { error });
        await helpers.safeAnswerCallback(ctx, `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`, true);
    }
});
/**
 * Edit reason during active maintenance - prompts for text input
 */
exports.maintenanceControlCallbacks.callbackQuery("maintenance:edit_reason", async (ctx) => {
    const user = ctx.dbUser;
    if (!helpers.hasAdminPermission(user)) {
        await helpers.safeAnswerCallback(ctx, "❌ Admin only");
        return;
    }
    try {
        const { addMaintenanceReasonSession } = await Promise.resolve().then(() => __importStar(require("../../../textInput/maintenanceTextHandler")));
        addMaintenanceReasonSession(user.telegram_id, "edit_during_maintenance");
        const { getMaintenanceStatus } = await Promise.resolve().then(() => __importStar(require("../../../../services/maintenanceService")));
        const status = getMaintenanceStatus();
        await helpers.safeEditMessageText(ctx, `📝 <b>Edit Maintenance Reason</b>\n\n` +
            `Current reason: <i>${status.reason}</i>\n\n` +
            `Type the new reason for maintenance.\n\n` +
            `Maximum 500 characters.`, {
            parse_mode: "HTML",
            reply_markup: new grammy.InlineKeyboard()
                .text("❌ Cancel", "control:maintenance"),
        });
        await helpers.safeAnswerCallback(ctx);
    }
    catch (error) {
        logger.logger.error("Failed to set up reason edit", { error });
        await helpers.safeAnswerCallback(ctx, `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`, true);
    }
});
/**
 * Custom duration input - prompts for text input
 */
exports.maintenanceControlCallbacks.callbackQuery("maintenance:custom_duration", async (ctx) => {
    const user = ctx.dbUser;
    if (!helpers.hasAdminPermission(user)) {
        await helpers.safeAnswerCallback(ctx, "❌ Admin only");
        return;
    }
    try {
        const { addMaintenanceDurationSession } = await Promise.resolve().then(() => __importStar(require("../../../textInput/maintenanceTextHandler")));
        addMaintenanceDurationSession(user.telegram_id);
        await helpers.safeEditMessageText(ctx, `⏱️ <b>Custom Duration</b>\n\n` +
            `Enter the maintenance duration in minutes.\n\n` +
            `<i>Examples: 45, 90, 180</i>\n\n` +
            `Enter <code>0</code> for indefinite maintenance (no auto-end).`, {
            parse_mode: "HTML",
            reply_markup: new grammy.InlineKeyboard()
                .text("❌ Cancel", "control:maintenance"),
        });
        await helpers.safeAnswerCallback(ctx);
    }
    catch (error) {
        logger.logger.error("Failed to set up custom duration input", { error });
        await helpers.safeAnswerCallback(ctx, `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`, true);
    }
});
/**
 * Start maintenance with custom reason and preset duration
 */
exports.maintenanceControlCallbacks.callbackQuery(/^maintenance:start_with_reason:(\d+)$/, async (ctx) => {
    const user = ctx.dbUser;
    if (!helpers.hasAdminPermission(user)) {
        await helpers.safeAnswerCallback(ctx, "❌ Admin only");
        return;
    }
    const match = ctx.match;
    if (!match)
        return;
    const duration = parseInt(match[1], 10);
    try {
        const { getPendingCustomReason, clearPendingCustomReason } = await Promise.resolve().then(() => __importStar(require("../../../textInput/maintenanceTextHandler")));
        const { startMaintenance } = await Promise.resolve().then(() => __importStar(require("../../../../services/maintenanceService")));
        // Get custom reason (set earlier via "Set Reason First")
        const reason = getPendingCustomReason(user.telegram_id) || "System maintenance";
        clearPendingCustomReason(user.telegram_id);
        const durationDisplay = duration >= 60
            ? `${Math.floor(duration / 60)}h ${duration % 60}m`
            : `${duration} minutes`;
        await helpers.safeEditMessageText(ctx, `🛠️ <b>Starting Maintenance Mode...</b>\n\n` +
            `Duration: ${durationDisplay}\n` +
            `Reason: ${reason}\n\n` +
            `<i>Notifying all users...</i>`, { parse_mode: "HTML" });
        const stats = await startMaintenance(reason, duration, user.telegram_id, user.alias);
        await helpers.safeEditMessageText(ctx, `✅ <b>Maintenance Mode Started</b>\n\n` +
            `Duration: ${durationDisplay}\n` +
            `Reason: ${reason}\n\n` +
            `<b>Notifications sent:</b> ${stats.sent}\n` +
            `<b>Failed:</b> ${stats.failed}`, {
            parse_mode: "HTML",
            reply_markup: new grammy.InlineKeyboard()
                .text("🛠️ Manage Maintenance", "control:maintenance")
                .row()
                .text("⬅️ Back", "settings_menu:control").text("❌ Close", "settings_menu:close"),
        });
        await helpers.safeAnswerCallback(ctx, "✅ Maintenance started", false);
    }
    catch (error) {
        logger.logger.error("Failed to start maintenance with custom reason", { error });
        await helpers.safeAnswerCallback(ctx, `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`, true);
    }
});
/**
 * Custom duration with custom reason - prompts for text input
 */
exports.maintenanceControlCallbacks.callbackQuery("maintenance:custom_duration_with_reason", async (ctx) => {
    const user = ctx.dbUser;
    if (!helpers.hasAdminPermission(user)) {
        await helpers.safeAnswerCallback(ctx, "❌ Admin only");
        return;
    }
    try {
        const { addMaintenanceDurationSession } = await Promise.resolve().then(() => __importStar(require("../../../textInput/maintenanceTextHandler")));
        addMaintenanceDurationSession(user.telegram_id);
        await helpers.safeEditMessageText(ctx, `⏱️ <b>Custom Duration</b>\n\n` +
            `Enter the maintenance duration in minutes.\n\n` +
            `<i>Examples: 45, 90, 180</i>\n\n` +
            `Enter <code>0</code> for indefinite maintenance (no auto-end).`, {
            parse_mode: "HTML",
            reply_markup: new grammy.InlineKeyboard()
                .text("❌ Cancel", "control:maintenance"),
        });
        await helpers.safeAnswerCallback(ctx);
    }
    catch (error) {
        logger.logger.error("Failed to set up custom duration with reason input", { error });
        await helpers.safeAnswerCallback(ctx, `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`, true);
    }
});
