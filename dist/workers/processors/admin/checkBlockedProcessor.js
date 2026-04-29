"use strict";
/**
 * Check Blocked Processor
 * Checks all users to find blocked/deleted/deactivated accounts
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
exports.processCheckBlockedOperation = processCheckBlockedOperation;
const botClient_1 = require("../../shared/botClient");
const user_1 = require("../../../bot/services/user");
const logger_1 = require("../../../utils/logger");
const auditLog_1 = require("../../../utils/auditLog");
const progressBar_1 = require("../../../utils/progressBar");
const telegram_1 = require("../../../utils/telegram");
const grammy_1 = require("grammy");
/**
 * Process checkBlocked operation
 * Checks all users to find blocked/deleted/deactivated accounts
 */
async function processCheckBlockedOperation(job) {
    const data = job.data;
    const telegram = (0, botClient_1.getWorkerBotClient)();
    // Send initial status message
    const statusMsg = await telegram.sendMessage(data.adminChatId, "🔍 <b>Checking for Blocked/Deleted Users...</b>\n\n" +
        "This may take a moment. Please wait...", { parse_mode: "HTML" });
    try {
        const allUsersRaw = await (0, user_1.getAllUsers)();
        // Filter out banned users - they're already handled by the ban system
        // and don't need accessibility checks (includes any legacy prebans still in users table)
        const allUsers = allUsersRaw.filter(u => !u.is_banned);
        const blockedOrDeleted = [];
        let checked = 0;
        let lastUpdate = 0;
        const startTime = Date.now();
        // Process users in parallel batches for performance
        const BATCH_SIZE = 25;
        for (let i = 0; i < allUsers.length; i += BATCH_SIZE) {
            const batch = allUsers.slice(i, i + BATCH_SIZE);
            const batchResults = await Promise.allSettled(batch.map(async (testUser) => {
                try {
                    await telegram.sendChatAction(testUser.telegram_id, "typing");
                    return null; // accessible
                }
                catch (error) {
                    let status = "blocked";
                    const errorMsg = (error instanceof Error ? error.message : String(error)).toLowerCase();
                    const errorDescription = (error &&
                        typeof error === "object" &&
                        "response" in error &&
                        error.response &&
                        typeof error.response === "object" &&
                        "description" in error.response
                        ? String(error.response.description)
                        : "").toLowerCase();
                    if (errorMsg.includes("user is deactivated") ||
                        errorDescription.includes("user is deactivated")) {
                        status = "deactivated";
                    }
                    else if (errorMsg.includes("user not found") ||
                        errorMsg.includes("chat not found") ||
                        errorDescription.includes("user not found") ||
                        errorDescription.includes("chat not found")) {
                        status = "deleted";
                    }
                    else if (errorMsg.includes("bot was blocked") ||
                        errorDescription.includes("bot was blocked")) {
                        status = "blocked";
                    }
                    else {
                        status = "unreachable";
                    }
                    const nameParts = [];
                    if (testUser.first_name)
                        nameParts.push(testUser.first_name);
                    if (testUser.last_name)
                        nameParts.push(testUser.last_name);
                    const name = nameParts.length > 0 ? nameParts.join(" ") : "Unknown";
                    logger_1.logger.info(`Found ${status} user`, {
                        telegramId: testUser.telegram_id,
                        name,
                        alias: testUser.alias,
                        error: errorMsg || errorDescription,
                    });
                    return {
                        name,
                        username: testUser.username || null,
                        telegramId: testUser.telegram_id,
                        alias: testUser.alias,
                        status,
                    };
                }
            }));
            for (const result of batchResults) {
                if (result.status === "fulfilled" && result.value !== null) {
                    blockedOrDeleted.push(result.value);
                }
            }
            checked += batch.length;
            // Update progress with visual progress bar
            if ((0, progressBar_1.shouldUpdateProgress)(checked, allUsers.length, lastUpdate)) {
                lastUpdate = checked;
                try {
                    const progressBar = (0, progressBar_1.createProgressBar)(checked, allUsers.length, 15, true, startTime);
                    await telegram.editMessageText(data.adminChatId, statusMsg.message_id, `🔍 <b>Checking for Blocked/Deleted Users...</b>\n\n` +
                        `${progressBar}\n` +
                        `Found: ${blockedOrDeleted.length} inaccessible`, { parse_mode: "HTML" });
                }
                catch (error) {
                    // Ignore edit errors (message might be too old)
                }
            }
            // Rate limit protection between batches
            if (i + BATCH_SIZE < allUsers.length) {
                await new Promise((resolve) => setTimeout(resolve, 100));
            }
        }
        // Generate report
        let report = `🔍 <b>Blocked/Deleted Users Report</b>\n`;
        report += `━━━━━━━━━━━━━━━━━━━━━━\n\n`;
        report += `Checked: ${allUsers.length} users\n`;
        report += `Found: ${blockedOrDeleted.length} inaccessible\n\n`;
        if (blockedOrDeleted.length === 0) {
            report += `✅ All users are accessible!`;
        }
        else {
            // Group by status
            const blocked = blockedOrDeleted.filter((u) => u.status === "blocked");
            const deleted = blockedOrDeleted.filter((u) => u.status === "deleted");
            const deactivated = blockedOrDeleted.filter((u) => u.status === "deactivated");
            const unreachable = blockedOrDeleted.filter((u) => u.status === "unreachable");
            if (blocked.length > 0) {
                report += `🚫 <b>Blocked Bot (${blocked.length})</b>\n`;
                blocked.forEach((u) => {
                    const usernameStr = u.username ? `@${u.username}` : "No username";
                    const aliasStr = u.alias ? ` (${(0, telegram_1.escapeHtml)(u.alias)})` : "";
                    report += `• ${(0, telegram_1.escapeHtml)(u.name)} - ${usernameStr}${aliasStr}\n`;
                    report += `  ID: <code>${u.telegramId}</code>\n`;
                });
                report += `\n`;
            }
            if (deleted.length > 0) {
                report += `❌ <b>Deleted Account (${deleted.length})</b>\n`;
                deleted.forEach((u) => {
                    const usernameStr = u.username ? `@${u.username}` : "No username";
                    const aliasStr = u.alias ? ` (${(0, telegram_1.escapeHtml)(u.alias)})` : "";
                    report += `• ${(0, telegram_1.escapeHtml)(u.name)} - ${usernameStr}${aliasStr}\n`;
                    report += `  ID: <code>${u.telegramId}</code>\n`;
                });
                report += `\n`;
            }
            if (deactivated.length > 0) {
                report += `⚠️ <b>Deactivated Account (${deactivated.length})</b>\n`;
                deactivated.forEach((u) => {
                    const usernameStr = u.username ? `@${u.username}` : "No username";
                    const aliasStr = u.alias ? ` (${(0, telegram_1.escapeHtml)(u.alias)})` : "";
                    report += `• ${(0, telegram_1.escapeHtml)(u.name)} - ${usernameStr}${aliasStr}\n`;
                    report += `  ID: <code>${u.telegramId}</code>\n`;
                });
                report += `\n`;
            }
            if (unreachable.length > 0) {
                report += `📵 <b>Unreachable (${unreachable.length})</b>\n`;
                report += `<i>Privacy settings, network issues, or other delivery problems</i>\n`;
                unreachable.forEach((u) => {
                    const usernameStr = u.username ? `@${u.username}` : "No username";
                    const aliasStr = u.alias ? ` (${(0, telegram_1.escapeHtml)(u.alias)})` : "";
                    report += `• ${(0, telegram_1.escapeHtml)(u.name)} - ${usernameStr}${aliasStr}\n`;
                    report += `  ID: <code>${u.telegramId}</code>\n`;
                });
            }
        }
        // Delete status message
        try {
            await telegram.deleteMessage(data.adminChatId, statusMsg.message_id);
        }
        catch (error) {
            // Ignore delete errors
        }
        // Store scan results in cache for deletion callbacks
        const { storeCheckBlockedResults } = await Promise.resolve().then(() => __importStar(require("../../../bot/handlers/callbacks/checkBlockedCallbacks")));
        const scanId = await storeCheckBlockedResults(data.adminUserId, blockedOrDeleted);
        // Create inline keyboard with delete options
        const keyboard = new grammy_1.InlineKeyboard();
        // Group counts
        const blocked = blockedOrDeleted.filter((u) => u.status === "blocked");
        const deleted = blockedOrDeleted.filter((u) => u.status === "deleted");
        const deactivated = blockedOrDeleted.filter((u) => u.status === "deactivated");
        const unreachable = blockedOrDeleted.filter((u) => u.status === "unreachable");
        if (blockedOrDeleted.length > 0) {
            // Individual category buttons
            if (blocked.length > 0) {
                keyboard.text(`🗑️ Delete Blocked (${blocked.length})`, `delete_blocked:${scanId}:blocked`).row();
            }
            if (deleted.length > 0) {
                keyboard.text(`🗑️ Delete Deleted (${deleted.length})`, `delete_blocked:${scanId}:deleted`).row();
            }
            if (deactivated.length > 0) {
                keyboard.text(`🗑️ Delete Deactivated (${deactivated.length})`, `delete_blocked:${scanId}:deactivated`).row();
            }
            if (unreachable.length > 0) {
                keyboard.text(`🗑️ Delete Unreachable (${unreachable.length})`, `delete_blocked:${scanId}:unreachable`).row();
            }
            // Delete all button
            keyboard.text(`🗑️ Delete All Inaccessible (${blockedOrDeleted.length})`, `delete_blocked:${scanId}:all`).row();
            // Archive for Migration button
            keyboard.text(`📦 Archive for Migration (${blockedOrDeleted.length})`, `archive_migration:${scanId}`);
        }
        // Split report if it's too long (Telegram has a 4096 character limit)
        if (report.length > 4000) {
            const parts = [];
            let currentPart = "";
            const lines = report.split("\n");
            for (const line of lines) {
                if (currentPart.length + line.length + 1 > 4000) {
                    parts.push(currentPart);
                    currentPart = line + "\n";
                }
                else {
                    currentPart += line + "\n";
                }
            }
            if (currentPart)
                parts.push(currentPart);
            // Send each part (only add buttons to last part)
            const hasButtons = keyboard.inline_keyboard.length > 0;
            for (let i = 0; i < parts.length; i++) {
                const isLastPart = i === parts.length - 1;
                await telegram.sendMessage(data.adminChatId, i === 0
                    ? parts[i]
                    : `<b>Blocked/Deleted Users (continued ${i + 1}/${parts.length})</b>\n\n${parts[i]}`, {
                    parse_mode: "HTML",
                    ...(isLastPart && hasButtons
                        ? { reply_markup: keyboard }
                        : {}),
                });
            }
        }
        else {
            const hasButtons = keyboard.inline_keyboard.length > 0;
            await telegram.sendMessage(data.adminChatId, report, {
                parse_mode: "HTML",
                ...(hasButtons
                    ? { reply_markup: keyboard }
                    : {}),
            });
        }
        // Log the action
        await (0, auditLog_1.auditAdminAction)(data.adminAlias, "Checked Blocked/Deleted Users", `Found ${blockedOrDeleted.length} inaccessible out of ${allUsers.length} users`);
        logger_1.logger.info(`Admin ${data.adminAlias} checked for blocked/deleted users`, {
            totalUsers: allUsers.length,
            blockedOrDeletedCount: blockedOrDeleted.length,
        });
    }
    catch (error) {
        logger_1.logger.error("Error checking blocked/deleted users", { error });
        await (0, auditLog_1.logCriticalError)("Failed to check blocked/deleted users", {
            admin: data.adminAlias,
            error: error instanceof Error ? error.message : String(error),
        }).catch(() => { });
        // Send error message to admin
        try {
            await telegram.sendMessage(data.adminChatId, "❌ An error occurred while checking users. Check the logs for details.", { parse_mode: "HTML" });
        }
        catch (sendError) {
            logger_1.logger.error("Failed to send error message to admin", { sendError });
        }
        throw error;
    }
}
