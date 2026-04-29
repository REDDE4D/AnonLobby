"use strict";
/**
 * Member List Navigation Actions
 * Handles pagination, tab switching, and letter jumping
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.memberListNavigation = void 0;
const grammy_1 = require("grammy");
const logger_1 = require("../../../../utils/logger");
const helpers_1 = require("../shared/helpers");
const telegram_1 = require("../../../../utils/telegram");
const helpers_2 = require("./helpers");
exports.memberListNavigation = new grammy_1.Composer();
/**
 * Handle back to members callback
 */
exports.memberListNavigation.callbackQuery(/^back_to_members:(.+):(\d+)$/, async (ctx) => {
    const currentTab = ctx.match[1];
    const page = parseInt(ctx.match[2]);
    try {
        // Get counts for all tabs
        const counts = await (0, helpers_2.getMemberCountsForCallbacks)();
        // Get members for current tab
        const users = await (0, helpers_2.getMembersByTabForCallbacks)(currentTab);
        const totalPages = Math.ceil(users.length / 10);
        const keyboard = (0, telegram_1.createMemberListKeyboard)(users, page, totalPages, currentTab);
        // Create tab buttons
        const tabButtons = [
            { text: `${currentTab === "active" ? "●" : "○"} Active (${counts.active})`, callback_data: `members_tab:active:0` },
            { text: `${currentTab === "inactive" ? "●" : "○"} Inactive (${counts.inactive})`, callback_data: `members_tab:inactive:0` },
            { text: `${currentTab === "banned" ? "●" : "○"} Banned (${counts.banned})`, callback_data: `members_tab:banned:0` },
        ];
        // Create letter range buttons (all in one row since we have at most 5)
        const letterGroups = (0, helpers_2.getLetterGroupsForCallbacks)(users);
        const letterButtons = letterGroups.length > 0
            ? [
                letterGroups.map((lg) => ({
                    text: lg.label,
                    callback_data: `jump_to_letter:${currentTab}:${lg.page}`,
                })),
            ]
            : [];
        // Tab label for header
        const tabLabel = currentTab.charAt(0).toUpperCase() + currentTab.slice(1);
        // Add all buttons together
        const allButtons = [
            tabButtons,
            ...letterButtons,
            ...keyboard.inline_keyboard,
            [{ text: "🔍 Search Members", callback_data: "search_members" }],
        ];
        await (0, helpers_1.safeEditMessageText)(ctx, `👥 <b>Lobby Members - ${tabLabel}</b>\n` +
            `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
            `Total: <b>${users.length}</b> members (sorted A-Z)\n\n` +
            `Quick jump by letter or click an alias:`, {
            parse_mode: "HTML",
            reply_markup: {
                inline_keyboard: allButtons,
            },
        });
        await (0, helpers_1.safeAnswerCallback)(ctx);
    }
    catch (error) {
        logger_1.logger.error("Error in back_to_members callback", { error });
        await (0, helpers_1.safeAnswerCallback)(ctx, "Error returning to members list");
    }
});
/**
 * Handle member list pagination
 */
exports.memberListNavigation.callbackQuery(/^members:(.+):(\d+)$/, async (ctx) => {
    const currentTab = ctx.match[1];
    const page = parseInt(ctx.match[2]);
    try {
        // Get counts for all tabs
        const counts = await (0, helpers_2.getMemberCountsForCallbacks)();
        // Get members for current tab
        const users = await (0, helpers_2.getMembersByTabForCallbacks)(currentTab);
        const totalPages = Math.ceil(users.length / 10);
        const keyboard = (0, telegram_1.createMemberListKeyboard)(users, page, totalPages, currentTab);
        // Create tab buttons
        const tabButtons = [
            { text: `${currentTab === "active" ? "●" : "○"} Active (${counts.active})`, callback_data: `members_tab:active:0` },
            { text: `${currentTab === "inactive" ? "●" : "○"} Inactive (${counts.inactive})`, callback_data: `members_tab:inactive:0` },
            { text: `${currentTab === "banned" ? "●" : "○"} Banned (${counts.banned})`, callback_data: `members_tab:banned:0` },
        ];
        // Create letter range buttons (all in one row since we have at most 5)
        const letterGroups = (0, helpers_2.getLetterGroupsForCallbacks)(users);
        const letterButtons = letterGroups.length > 0
            ? [
                letterGroups.map((lg) => ({
                    text: lg.label,
                    callback_data: `jump_to_letter:${currentTab}:${lg.page}`,
                })),
            ]
            : [];
        // Add all buttons together
        const allButtons = [
            tabButtons,
            ...letterButtons,
            ...keyboard.inline_keyboard,
            [{ text: "🔍 Search Members", callback_data: "search_members" }],
        ];
        await ctx.editMessageReplyMarkup({
            reply_markup: { inline_keyboard: allButtons },
        });
        await (0, helpers_1.safeAnswerCallback)(ctx, `Page ${page + 1}/${totalPages}`);
    }
    catch (error) {
        logger_1.logger.error("Error in members pagination", { error });
        await (0, helpers_1.safeAnswerCallback)(ctx, "Error loading page");
    }
});
/**
 * Handle jump to letter callback
 */
exports.memberListNavigation.callbackQuery(/^jump_to_letter:(.+):(\d+)$/, async (ctx) => {
    const currentTab = ctx.match[1];
    const page = parseInt(ctx.match[2]);
    try {
        // Get counts for all tabs
        const counts = await (0, helpers_2.getMemberCountsForCallbacks)();
        // Get members for current tab
        const users = await (0, helpers_2.getMembersByTabForCallbacks)(currentTab);
        const totalPages = Math.ceil(users.length / 10);
        const keyboard = (0, telegram_1.createMemberListKeyboard)(users, page, totalPages, currentTab);
        // Create tab buttons
        const tabButtons = [
            { text: `${currentTab === "active" ? "●" : "○"} Active (${counts.active})`, callback_data: `members_tab:active:0` },
            { text: `${currentTab === "inactive" ? "●" : "○"} Inactive (${counts.inactive})`, callback_data: `members_tab:inactive:0` },
            { text: `${currentTab === "banned" ? "●" : "○"} Banned (${counts.banned})`, callback_data: `members_tab:banned:0` },
        ];
        // Create letter range buttons (all in one row since we have at most 5)
        const letterGroups = (0, helpers_2.getLetterGroupsForCallbacks)(users);
        const letterButtons = letterGroups.length > 0
            ? [
                letterGroups.map((lg) => ({
                    text: lg.label,
                    callback_data: `jump_to_letter:${currentTab}:${lg.page}`,
                })),
            ]
            : [];
        // Add all buttons together
        const allButtons = [
            tabButtons,
            ...letterButtons,
            ...keyboard.inline_keyboard,
            [{ text: "🔍 Search Members", callback_data: "search_members" }],
        ];
        await ctx.editMessageReplyMarkup({
            reply_markup: { inline_keyboard: allButtons },
        });
        await (0, helpers_1.safeAnswerCallback)(ctx, `Jumped to page ${page + 1}`);
    }
    catch (error) {
        logger_1.logger.error("Error in jump_to_letter callback", { error });
        await (0, helpers_1.safeAnswerCallback)(ctx, "Error jumping to letter");
    }
});
/**
 * Handle tab switching in members list
 */
exports.memberListNavigation.callbackQuery(/^members_tab:(active|inactive|banned):(\d+)$/, async (ctx) => {
    const currentTab = ctx.match[1];
    const page = parseInt(ctx.match[2]);
    try {
        // Get counts for all tabs
        const counts = await (0, helpers_2.getMemberCountsForCallbacks)();
        // Get members for current tab
        const users = await (0, helpers_2.getMembersByTabForCallbacks)(currentTab);
        const totalPages = Math.ceil(users.length / 10);
        if (users.length === 0) {
            await (0, helpers_1.safeAnswerCallback)(ctx, "No members in this category");
            return;
        }
        const keyboard = (0, telegram_1.createMemberListKeyboard)(users, page, totalPages, currentTab);
        // Create tab buttons
        const tabButtons = [
            { text: `${currentTab === "active" ? "●" : "○"} Active (${counts.active})`, callback_data: `members_tab:active:0` },
            { text: `${currentTab === "inactive" ? "●" : "○"} Inactive (${counts.inactive})`, callback_data: `members_tab:inactive:0` },
            { text: `${currentTab === "banned" ? "●" : "○"} Banned (${counts.banned})`, callback_data: `members_tab:banned:0` },
        ];
        // Create letter range buttons (all in one row since we have at most 5)
        const letterGroups = (0, helpers_2.getLetterGroupsForCallbacks)(users);
        const letterButtons = letterGroups.length > 0
            ? [
                letterGroups.map((lg) => ({
                    text: lg.label,
                    callback_data: `jump_to_letter:${currentTab}:${lg.page}`,
                })),
            ]
            : [];
        // Tab label for header
        const tabLabel = currentTab.charAt(0).toUpperCase() + currentTab.slice(1);
        // Add all buttons together
        const allButtons = [
            tabButtons,
            ...letterButtons,
            ...keyboard.inline_keyboard,
            [{ text: "🔍 Search Members", callback_data: "search_members" }],
        ];
        await (0, helpers_1.safeEditMessageText)(ctx, `👥 <b>Lobby Members - ${tabLabel}</b>\n` +
            `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
            `Total: <b>${users.length}</b> members (sorted A-Z)\n\n` +
            `Quick jump by letter or click an alias:`, {
            parse_mode: "HTML",
            reply_markup: {
                inline_keyboard: allButtons,
            },
        });
        await (0, helpers_1.safeAnswerCallback)(ctx, `Switched to ${tabLabel}`);
    }
    catch (error) {
        logger_1.logger.error("Error in members_tab callback", { error });
        await (0, helpers_1.safeAnswerCallback)(ctx, "Error switching tabs");
    }
});
