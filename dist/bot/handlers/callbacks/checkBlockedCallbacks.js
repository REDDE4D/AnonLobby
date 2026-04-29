"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.checkBlockedCallbacks = void 0;
exports.storeCheckBlockedResults = storeCheckBlockedResults;
const grammy_1 = require("grammy");
const logger_1 = require("../../../utils/logger");
const lruCache_1 = require("../../../utils/lruCache");
const db_1 = require("../../../db");
const auditLog_1 = require("../../../utils/auditLog");
const telegram_1 = require("../../../utils/telegram");
const helpers_1 = require("./shared/helpers");
const userArchiveService_1 = require("../../services/userArchiveService");
exports.checkBlockedCallbacks = new grammy_1.Composer();
const checkBlockedCache = new lruCache_1.LRUCache({
    maxSize: 100,
    ttlMs: 30 * 60 * 1000, // 30 minutes
});
checkBlockedCache.startAutoCleanup();
// Generate unique scan ID
function generateScanId(adminTelegramId) {
    return `${adminTelegramId}_${Date.now()}`;
}
/**
 * Store check blocked results in cache
 * Returns a scan ID that can be used to retrieve the results
 */
async function storeCheckBlockedResults(adminTelegramId, results) {
    const scanId = generateScanId(adminTelegramId);
    checkBlockedCache.set(scanId, results);
    return scanId;
}
/**
 * Get check blocked results from cache
 */
function getCheckBlockedResults(scanId) {
    return checkBlockedCache.get(scanId);
}
/**
 * Handle delete blocked users callback
 */
exports.checkBlockedCallbacks.callbackQuery(/^delete_blocked:([^:]+):(.+)$/, async (ctx) => {
    const user = ctx.dbUser;
    if (user.role !== "admin") {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    const scanId = ctx.match[1];
    const category = ctx.match[2];
    const results = getCheckBlockedResults(scanId);
    if (!results) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Scan results expired. Please run /checkblocked again.", true);
        return;
    }
    // Filter results based on category
    let usersToDelete;
    let categoryName;
    if (category === "all") {
        usersToDelete = results;
        categoryName = "All Inaccessible";
    }
    else {
        usersToDelete = results.filter((u) => u.status === category);
        categoryName = category.charAt(0).toUpperCase() + category.slice(1);
    }
    if (usersToDelete.length === 0) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ No users in this category", true);
        return;
    }
    // Show confirmation dialog
    let confirmMessage = `⚠️ <b>Confirm Deletion</b>\n\n`;
    confirmMessage += `You are about to delete <b>${usersToDelete.length}</b> ${categoryName.toLowerCase()} user(s) from the database.\n\n`;
    confirmMessage += `<b>Users to be deleted:</b>\n`;
    // Show first 10 users
    const displayLimit = 10;
    for (let i = 0; i < Math.min(usersToDelete.length, displayLimit); i++) {
        const u = usersToDelete[i];
        const aliasStr = u.alias ? `${(0, telegram_1.escapeHtml)(u.alias)} - ` : "";
        confirmMessage += `• ${aliasStr}${(0, telegram_1.escapeHtml)(u.name)} (ID: ${u.telegramId})\n`;
    }
    if (usersToDelete.length > displayLimit) {
        confirmMessage += `<i>...and ${usersToDelete.length - displayLimit} more</i>\n`;
    }
    confirmMessage += `\n⚠️ <b>This action cannot be undone!</b>`;
    await (0, helpers_1.safeEditMessageText)(ctx, confirmMessage, {
        parse_mode: "HTML",
        reply_markup: new grammy_1.InlineKeyboard()
            .text("✅ Yes, Delete", `delete_blocked_confirm:${scanId}:${category}`)
            .text("❌ Cancel", "delete_blocked_cancel"),
    });
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
/**
 * Confirm deletion
 */
exports.checkBlockedCallbacks.callbackQuery(/^delete_blocked_confirm:([^:]+):(.+)$/, async (ctx) => {
    const user = ctx.dbUser;
    if (user.role !== "admin") {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    const scanId = ctx.match[1];
    const category = ctx.match[2];
    const results = getCheckBlockedResults(scanId);
    if (!results) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Scan results expired. Please run /checkblocked again.", true);
        return;
    }
    // Filter results based on category
    let usersToDelete;
    let categoryName;
    if (category === "all") {
        usersToDelete = results;
        categoryName = "All Inaccessible";
    }
    else {
        usersToDelete = results.filter((u) => u.status === category);
        categoryName = category.charAt(0).toUpperCase() + category.slice(1);
    }
    if (usersToDelete.length === 0) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ No users in this category", true);
        return;
    }
    try {
        // Show progress message
        await (0, helpers_1.safeEditMessageText)(ctx, `🗑️ <b>Deleting ${usersToDelete.length} user(s)...</b>\n\n` +
            `Please wait...`, { parse_mode: "HTML" });
        // Delete users from database
        const telegramIds = usersToDelete.map((u) => u.telegramId);
        // First, fetch all users to be deleted for archiving
        const usersToDeleteFromDb = await (0, db_1.queryMany)(`SELECT * FROM users WHERE telegram_id = ANY($1)`, [telegramIds]);
        // Batch archive users before deletion
        const archivedCount = await (0, userArchiveService_1.batchArchiveUsers)(usersToDeleteFromDb.map((u) => u.id), 'admin_manual', user.id);
        logger_1.logger.info(`Archived ${archivedCount}/${usersToDeleteFromDb.length} users before deletion`);
        // Delete in batches to avoid query size limits
        const batchSize = 50;
        let deletedCount = 0;
        for (let i = 0; i < telegramIds.length; i += batchSize) {
            const batch = telegramIds.slice(i, i + batchSize);
            const placeholders = batch.map((_, idx) => `$${idx + 1}`).join(",");
            const result = await (0, db_1.query)(`UPDATE users SET is_archived = TRUE, archived_at = NOW(), archived_reason = 'account_blocked_bot'
           WHERE telegram_id IN (${placeholders}) AND is_archived = FALSE`, batch);
            deletedCount += result.rowCount || 0;
        }
        // Audit log the action
        await (0, auditLog_1.auditAdminAction)(user.alias, `Deleted ${categoryName} Users`, `Removed ${deletedCount} user(s) from database`);
        // Clear the cache entry
        checkBlockedCache.delete(scanId);
        // Show success message
        let successMessage = `✅ <b>Deletion Complete</b>\n\n`;
        successMessage += `Successfully deleted <b>${deletedCount}</b> ${categoryName.toLowerCase()} user(s) from the database.\n\n`;
        if (deletedCount < usersToDelete.length) {
            successMessage += `⚠️ Note: ${usersToDelete.length - deletedCount} user(s) were already removed or could not be deleted.\n\n`;
        }
        successMessage += `<b>Deleted users:</b>\n`;
        // Show first 10 deleted users
        const displayLimit = 10;
        for (let i = 0; i < Math.min(usersToDelete.length, displayLimit); i++) {
            const u = usersToDelete[i];
            const aliasStr = u.alias ? `${(0, telegram_1.escapeHtml)(u.alias)} - ` : "";
            successMessage += `• ${aliasStr}${(0, telegram_1.escapeHtml)(u.name)}\n`;
        }
        if (usersToDelete.length > displayLimit) {
            successMessage += `<i>...and ${usersToDelete.length - displayLimit} more</i>`;
        }
        await (0, helpers_1.safeEditMessageText)(ctx, successMessage, {
            parse_mode: "HTML",
            reply_markup: new grammy_1.InlineKeyboard()
                .text("⬅️ Back", "admin_action:users")
                .text("❌ Close", "admin_action:close"),
        });
        await (0, helpers_1.safeAnswerCallback)(ctx, `✅ Deleted ${deletedCount} user(s)`, false);
        logger_1.logger.info(`Admin ${user.alias} deleted ${deletedCount} ${category} users`);
    }
    catch (error) {
        logger_1.logger.error("Failed to delete blocked users", {
            error,
            category,
            count: usersToDelete.length,
        });
        await (0, helpers_1.safeEditMessageText)(ctx, `❌ <b>Deletion Failed</b>\n\n` +
            `An error occurred while deleting users. Check the logs for details.\n\n` +
            `Error: ${error instanceof Error ? (0, telegram_1.escapeHtml)(error.message) : "Unknown error"}`, {
            parse_mode: "HTML",
            reply_markup: new grammy_1.InlineKeyboard()
                .text("⬅️ Back", "admin_action:users")
                .text("❌ Close", "admin_action:close"),
        });
        await (0, helpers_1.safeAnswerCallback)(ctx, `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`, true);
    }
});
/**
 * Cancel deletion
 */
exports.checkBlockedCallbacks.callbackQuery("delete_blocked_cancel", async (ctx) => {
    const user = ctx.dbUser;
    if (user.role !== "admin") {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    await (0, helpers_1.safeEditMessageText)(ctx, `❌ <b>Cancelled</b>\n\n` + `No changes were made.`, {
        parse_mode: "HTML",
        reply_markup: new grammy_1.InlineKeyboard()
            .text("⬅️ Back", "admin_action:users")
            .text("❌ Close", "admin_action:close"),
    });
    await (0, helpers_1.safeAnswerCallback)(ctx, "Cancelled");
});
/**
 * Archive for Migration - confirmation screen
 * Archives ALL inaccessible users with 'bot_migration' reason
 * for seamless restoration when they /start on the new bot
 */
exports.checkBlockedCallbacks.callbackQuery(/^archive_migration:([^:]+)$/, async (ctx) => {
    const user = ctx.dbUser;
    if (user.role !== "admin") {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    const scanId = ctx.match[1];
    const results = getCheckBlockedResults(scanId);
    if (!results) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Scan results expired. Please run /checkblocked again.", true);
        return;
    }
    if (results.length === 0) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ No inaccessible users found", true);
        return;
    }
    let confirmMessage = `📦 <b>Confirm Archive for Migration</b>\n\n`;
    confirmMessage += `You are about to archive <b>${results.length}</b> inaccessible user(s) for bot migration.\n\n`;
    confirmMessage += `<b>What this does:</b>\n`;
    confirmMessage += `• Archives all inaccessible users\n`;
    confirmMessage += `• Users auto-restore when they /start on the new bot\n`;
    confirmMessage += `• Alias, reputation, role, whitelist, bio all preserved\n`;
    confirmMessage += `• No cooldown or re-approval required\n\n`;
    confirmMessage += `<b>Users to be archived:</b>\n`;
    const displayLimit = 10;
    for (let i = 0; i < Math.min(results.length, displayLimit); i++) {
        const u = results[i];
        const aliasStr = u.alias ? `${(0, telegram_1.escapeHtml)(u.alias)} - ` : "";
        confirmMessage += `• ${aliasStr}${(0, telegram_1.escapeHtml)(u.name)} (ID: ${u.telegramId})\n`;
    }
    if (results.length > displayLimit) {
        confirmMessage += `<i>...and ${results.length - displayLimit} more</i>\n`;
    }
    await (0, helpers_1.safeEditMessageText)(ctx, confirmMessage, {
        parse_mode: "HTML",
        reply_markup: new grammy_1.InlineKeyboard()
            .text("✅ Yes, Archive for Migration", `archive_migration_confirm:${scanId}`)
            .text("❌ Cancel", "delete_blocked_cancel"),
    });
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
/**
 * Confirm migration archive - execute the archival
 */
exports.checkBlockedCallbacks.callbackQuery(/^archive_migration_confirm:([^:]+)$/, async (ctx) => {
    const user = ctx.dbUser;
    if (user.role !== "admin") {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    const scanId = ctx.match[1];
    const results = getCheckBlockedResults(scanId);
    if (!results) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Scan results expired. Please run /checkblocked again.", true);
        return;
    }
    if (results.length === 0) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ No inaccessible users found", true);
        return;
    }
    try {
        await (0, helpers_1.safeEditMessageText)(ctx, `📦 <b>Archiving ${results.length} user(s) for migration...</b>\n\n` +
            `Please wait...`, { parse_mode: "HTML" });
        const telegramIds = results.map((u) => u.telegramId);
        const usersToArchive = await (0, db_1.queryMany)(`SELECT * FROM users WHERE telegram_id = ANY($1)`, [telegramIds]);
        const archivedCount = await (0, userArchiveService_1.batchArchiveUsers)(usersToArchive.map((u) => u.id), "bot_migration", user.id);
        logger_1.logger.info(`Archived ${archivedCount}/${usersToArchive.length} users for bot migration`);
        // Soft-delete archived users in batches
        const batchSize = 50;
        let deletedCount = 0;
        for (let i = 0; i < telegramIds.length; i += batchSize) {
            const batch = telegramIds.slice(i, i + batchSize);
            const placeholders = batch.map((_, idx) => `$${idx + 1}`).join(",");
            const result = await (0, db_1.query)(`UPDATE users SET is_archived = TRUE, archived_at = NOW(), archived_reason = 'bot_migration'
           WHERE telegram_id IN (${placeholders}) AND is_archived = FALSE`, batch);
            deletedCount += result.rowCount || 0;
        }
        // No user_removals records created — users can /start immediately
        await (0, auditLog_1.auditAdminAction)(user.alias, "Archived Users for Bot Migration", `Archived ${archivedCount} user(s), soft-deleted ${deletedCount} from active users`);
        checkBlockedCache.delete(scanId);
        let successMessage = `📦 <b>Migration Archive Complete</b>\n\n`;
        successMessage += `Archived <b>${archivedCount}</b> user(s) for bot migration.\n`;
        successMessage += `Deleted <b>${deletedCount}</b> from active database.\n\n`;
        if (deletedCount < results.length) {
            successMessage += `⚠️ ${results.length - deletedCount} user(s) were already removed.\n\n`;
        }
        successMessage += `<b>Next steps:</b>\n`;
        successMessage += `• When users /start on the new bot, they auto-restore\n`;
        successMessage += `• Alias, reputation, role, and all data preserved\n`;
        await (0, helpers_1.safeEditMessageText)(ctx, successMessage, {
            parse_mode: "HTML",
            reply_markup: new grammy_1.InlineKeyboard()
                .text("⬅️ Back", "admin_action:users")
                .text("❌ Close", "admin_action:close"),
        });
        await (0, helpers_1.safeAnswerCallback)(ctx, `📦 Archived ${archivedCount} user(s)`, false);
        logger_1.logger.info(`Admin ${user.alias} archived ${archivedCount} users for bot migration`);
    }
    catch (error) {
        logger_1.logger.error("Failed to archive users for migration", {
            error,
            count: results.length,
        });
        await (0, helpers_1.safeEditMessageText)(ctx, `❌ <b>Migration Archive Failed</b>\n\n` +
            `An error occurred. Check the logs for details.\n\n` +
            `Error: ${error instanceof Error ? (0, telegram_1.escapeHtml)(error.message) : "Unknown error"}`, {
            parse_mode: "HTML",
            reply_markup: new grammy_1.InlineKeyboard()
                .text("⬅️ Back", "admin_action:users")
                .text("❌ Close", "admin_action:close"),
        });
        await (0, helpers_1.safeAnswerCallback)(ctx, `❌ Failed to archive`, true);
    }
});
