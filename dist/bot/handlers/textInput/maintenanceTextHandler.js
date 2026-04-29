"use strict";
/**
 * Maintenance Text Handler
 *
 * Handles text input for maintenance mode operations:
 * - Custom reason input (before starting or during maintenance)
 * - Custom duration input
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
exports.addMaintenanceReasonSession = addMaintenanceReasonSession;
exports.getMaintenanceReasonSession = getMaintenanceReasonSession;
exports.clearMaintenanceReasonSession = clearMaintenanceReasonSession;
exports.addMaintenanceDurationSession = addMaintenanceDurationSession;
exports.getMaintenanceDurationSession = getMaintenanceDurationSession;
exports.clearMaintenanceDurationSession = clearMaintenanceDurationSession;
exports.getPendingCustomReason = getPendingCustomReason;
exports.clearPendingCustomReason = clearPendingCustomReason;
exports.hasMaintenanceSession = hasMaintenanceSession;
exports.handleMaintenanceReasonInput = handleMaintenanceReasonInput;
exports.handleMaintenanceDurationInput = handleMaintenanceDurationInput;
const logger_1 = require("../../../utils/logger");
const rateLimit_1 = require("../../services/rateLimit");
const grammy_1 = require("grammy");
const lru_cache_1 = require("lru-cache");
// Session caches with 30-minute TTL
const maintenanceReasonSessions = new lru_cache_1.LRUCache({
    max: 100,
    ttl: 30 * 60 * 1000, // 30 minutes
});
const maintenanceDurationSessions = new lru_cache_1.LRUCache({
    max: 100,
    ttl: 30 * 60 * 1000, // 30 minutes
});
// Store custom reasons before maintenance starts (for use with duration selection)
const pendingCustomReasons = new lru_cache_1.LRUCache({
    max: 100,
    ttl: 30 * 60 * 1000, // 30 minutes
});
/**
 * Add a maintenance reason input session
 */
function addMaintenanceReasonSession(telegramId, type) {
    maintenanceReasonSessions.set(telegramId, {
        type,
        createdAt: Date.now(),
    });
}
/**
 * Get a maintenance reason input session
 */
function getMaintenanceReasonSession(telegramId) {
    return maintenanceReasonSessions.get(telegramId);
}
/**
 * Clear a maintenance reason input session
 */
function clearMaintenanceReasonSession(telegramId) {
    maintenanceReasonSessions.delete(telegramId);
}
/**
 * Add a maintenance duration input session
 */
function addMaintenanceDurationSession(telegramId) {
    const customReason = pendingCustomReasons.get(telegramId);
    maintenanceDurationSessions.set(telegramId, {
        customReason,
        createdAt: Date.now(),
    });
}
/**
 * Get a maintenance duration input session
 */
function getMaintenanceDurationSession(telegramId) {
    return maintenanceDurationSessions.get(telegramId);
}
/**
 * Clear a maintenance duration input session
 */
function clearMaintenanceDurationSession(telegramId) {
    maintenanceDurationSessions.delete(telegramId);
}
/**
 * Get pending custom reason for a user
 */
function getPendingCustomReason(telegramId) {
    return pendingCustomReasons.get(telegramId);
}
/**
 * Clear pending custom reason
 */
function clearPendingCustomReason(telegramId) {
    pendingCustomReasons.delete(telegramId);
}
/**
 * Check if user has any active maintenance session
 */
function hasMaintenanceSession(telegramId) {
    return (maintenanceReasonSessions.has(telegramId) ||
        maintenanceDurationSessions.has(telegramId));
}
/**
 * Handle maintenance reason input
 */
async function handleMaintenanceReasonInput(ctx, user) {
    const session = getMaintenanceReasonSession(user.telegram_id);
    if (!session)
        return;
    const messageText = ctx.message && "text" in ctx.message ? (ctx.message.text ?? "") : "";
    const reason = messageText.trim();
    // Validate reason
    if (reason.length === 0) {
        await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, ctx.chat.id, "❌ Reason cannot be empty. Please provide a valid reason.", { parse_mode: "HTML" });
        return;
    }
    if (reason.length > 500) {
        await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, ctx.chat.id, "❌ Reason is too long. Please keep it under 500 characters.", { parse_mode: "HTML" });
        return;
    }
    // Clear the session
    clearMaintenanceReasonSession(user.telegram_id);
    try {
        if (session.type === "set_before_start") {
            // Store the custom reason for use when starting maintenance
            pendingCustomReasons.set(user.telegram_id, reason);
            await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, ctx.chat.id, `✅ <b>Reason Set</b>\n\n` +
                `Reason: <i>${reason}</i>\n\n` +
                `Now select a duration to start maintenance:`, {
                parse_mode: "HTML",
                reply_markup: new grammy_1.InlineKeyboard()
                    .text("15 minutes", `maintenance:start_with_reason:15`)
                    .text("30 minutes", `maintenance:start_with_reason:30`)
                    .text("1 hour", `maintenance:start_with_reason:60`)
                    .row()
                    .text("2 hours", `maintenance:start_with_reason:120`)
                    .text("4 hours", `maintenance:start_with_reason:240`)
                    .text("Custom...", `maintenance:custom_duration_with_reason`)
                    .row()
                    .text("❌ Cancel", "control:maintenance"),
            });
        }
        else if (session.type === "edit_during_maintenance") {
            // Update the reason during active maintenance
            const { updateMaintenanceReason } = await Promise.resolve().then(() => __importStar(require("../../services/maintenanceService")));
            await updateMaintenanceReason(reason, user.telegram_id, user.alias);
            await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, ctx.chat.id, `✅ <b>Reason Updated</b>\n\n` +
                `New reason: <i>${reason}</i>\n\n` +
                `All user notification messages will be updated.`, {
                parse_mode: "HTML",
                reply_markup: new grammy_1.InlineKeyboard()
                    .text("🛠️ Back to Maintenance", "control:maintenance")
                    .row()
                    .text("❌ Close", "settings_menu:close"),
            });
        }
    }
    catch (error) {
        logger_1.logger.error("Failed to handle maintenance reason input", { error });
        await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, ctx.chat.id, `❌ Failed to set reason: ${error instanceof Error ? error.message : "Unknown error"}`, { parse_mode: "HTML" });
    }
}
/**
 * Handle maintenance duration input
 */
async function handleMaintenanceDurationInput(ctx, user) {
    const session = getMaintenanceDurationSession(user.telegram_id);
    if (!session)
        return;
    const messageText = ctx.message && "text" in ctx.message ? (ctx.message.text ?? "") : "";
    const durationStr = messageText.trim();
    // Validate duration
    const duration = parseInt(durationStr, 10);
    if (isNaN(duration) || duration < 0) {
        await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, ctx.chat.id, "❌ Please enter a valid number of minutes (0 or more).", { parse_mode: "HTML" });
        return;
    }
    if (duration > 10080) {
        // Max 1 week
        await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, ctx.chat.id, "❌ Duration cannot exceed 10080 minutes (1 week).", { parse_mode: "HTML" });
        return;
    }
    // Get custom reason if set
    const customReason = session.customReason || pendingCustomReasons.get(user.telegram_id);
    // Clear sessions
    clearMaintenanceDurationSession(user.telegram_id);
    clearPendingCustomReason(user.telegram_id);
    try {
        const { startMaintenance } = await Promise.resolve().then(() => __importStar(require("../../services/maintenanceService")));
        const reason = customReason || "System maintenance";
        const durationDisplay = duration === 0
            ? "Indefinite"
            : duration >= 60
                ? `${Math.floor(duration / 60)}h ${duration % 60}m`
                : `${duration} minutes`;
        await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, ctx.chat.id, `🛠️ <b>Starting Maintenance Mode...</b>\n\n` +
            `Duration: ${durationDisplay}\n` +
            `Reason: ${reason}\n\n` +
            `<i>Notifying all users...</i>`, { parse_mode: "HTML" });
        const stats = await startMaintenance(reason, duration, user.telegram_id, user.alias);
        await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, ctx.chat.id, `✅ <b>Maintenance Mode Started</b>\n\n` +
            `Duration: ${durationDisplay}\n` +
            `Reason: ${reason}\n\n` +
            `<b>Notifications sent:</b> ${stats.sent}\n` +
            `<b>Failed:</b> ${stats.failed}`, {
            parse_mode: "HTML",
            reply_markup: new grammy_1.InlineKeyboard()
                .text("🛠️ Manage Maintenance", "control:maintenance")
                .row()
                .text("❌ Close", "settings_menu:close"),
        });
    }
    catch (error) {
        logger_1.logger.error("Failed to start maintenance with custom duration", { error });
        await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, ctx.chat.id, `❌ Failed to start maintenance: ${error instanceof Error ? error.message : "Unknown error"}`, { parse_mode: "HTML" });
    }
}
