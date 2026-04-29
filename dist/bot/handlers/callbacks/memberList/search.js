"use strict";
/**
 * Member List Search Actions
 * Handles member search functionality
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.memberListSearch = void 0;
const grammy_1 = require("grammy");
const logger_1 = require("../../../../utils/logger");
const helpers_1 = require("../shared/helpers");
const user_1 = require("../../../services/user");
const telegram_1 = require("../../../../utils/telegram");
exports.memberListSearch = new grammy_1.Composer();
/**
 * Handle search members button
 */
exports.memberListSearch.callbackQuery("search_members", async (ctx) => {
    const user = ctx.dbUser;
    if (user.role !== "admin" && user.role !== "mod") {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Mod/Admin only");
        return;
    }
    const userId = ctx.from?.id;
    if (userId) {
        helpers_1.memberSearchSessions.set(userId, true);
    }
    await (0, helpers_1.safeAnswerCallback)(ctx, "🔍 Enter search term");
    await ctx.reply(`🔍 <b>Search Members</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
        `Send the alias, username, or Telegram ID to search.\n\n` +
        `Examples:\n` +
        `• <code>alice</code> (alias)\n` +
        `• <code>@johndoe</code> (username)\n` +
        `• <code>123456789</code> (Telegram ID)\n\n` +
        `Type /cancel to cancel.`, { parse_mode: "HTML" });
});
/**
 * Text handler for member search input
 */
exports.memberListSearch.on("message:text", async (ctx, next) => {
    const userId = ctx.from?.id;
    // Check for member search session first
    if (userId && helpers_1.memberSearchSessions.has(userId)) {
        const text = ctx.message.text;
        // Check for cancel command
        if (text === "/cancel") {
            helpers_1.memberSearchSessions.delete(userId);
            await ctx.reply("❌ Search cancelled.");
            return;
        }
        const searchQuery = text.toLowerCase().trim();
        // Remove @ prefix if searching by username
        const searchQueryWithoutAt = searchQuery.startsWith("@")
            ? searchQuery.slice(1)
            : searchQuery;
        // Check if search query is a number (for Telegram ID search)
        const searchQueryAsNumber = parseInt(searchQuery, 10);
        const isNumericSearch = !isNaN(searchQueryAsNumber);
        try {
            const allUsers = await (0, user_1.getAllUsers)();
            const users = allUsers
                .filter((u) => {
                // Must have an alias to be shown in search results
                if (u.alias === null)
                    return false;
                // Search by alias (partial match, case-insensitive)
                if (u.alias.toLowerCase().includes(searchQuery))
                    return true;
                // Search by username (partial match, case-insensitive)
                if (u.username &&
                    u.username.toLowerCase().includes(searchQueryWithoutAt))
                    return true;
                // Search by Telegram ID (exact match)
                if (isNumericSearch && u.telegram_id === searchQueryAsNumber)
                    return true;
                return false;
            })
                .map((u) => ({
                id: u.id,
                alias: u.alias,
                role: u.role,
                is_whitelisted: u.is_whitelisted,
            }));
            if (users.length === 0) {
                await ctx.reply(`❌ <b>No Results</b>\n\n` +
                    `No members found matching "<code>${text}</code>".\n\n` +
                    `Try a different search term or use /members to see all.`, { parse_mode: "HTML" });
                helpers_1.memberSearchSessions.delete(userId);
                return;
            }
            const totalPages = Math.ceil(users.length / 10);
            const keyboard = (0, telegram_1.createMemberListKeyboard)(users, 0, totalPages);
            // Add search button
            const buttonsWithSearch = [
                ...keyboard.inline_keyboard,
                [{ text: "🔍 Search Again", callback_data: "search_members" }],
            ];
            await ctx.reply(`🔍 <b>Search Results</b>\n` +
                `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
                `Found <b>${users.length}</b> member${users.length !== 1 ? "s" : ""} matching "<code>${text}</code>"\n\n` +
                `Click on an alias to view details:`, {
                parse_mode: "HTML",
                reply_markup: {
                    inline_keyboard: buttonsWithSearch,
                },
            });
            helpers_1.memberSearchSessions.delete(userId);
        }
        catch (error) {
            logger_1.logger.error("Error in member search", { error });
            await ctx.reply("❌ An error occurred during search.");
            helpers_1.memberSearchSessions.delete(userId);
        }
        return; // Don't pass to next handler
    }
    // Pass to next handler if not in search session
    await next();
});
