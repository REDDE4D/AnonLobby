"use strict";
/**
 * Member List User Info Actions
 * Handles viewing user information from member list
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.memberListUserInfo = void 0;
const grammy_1 = require("grammy");
const logger_1 = require("../../../../utils/logger");
const helpers_1 = require("../shared/helpers");
const user_1 = require("../../../services/user");
const statsService_1 = require("../../../services/statsService");
const telegram_1 = require("../../../../utils/telegram");
exports.memberListUserInfo = new grammy_1.Composer();
/**
 * Handle user info callback
 */
exports.memberListUserInfo.callbackQuery(/^userinfo:(.+)$/, async (ctx) => {
    const alias = ctx.match[1];
    const targetUser = await (0, user_1.getUserByAlias)(alias);
    if (!targetUser) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "User not found");
        return;
    }
    const userInfo = await (0, statsService_1.getUserInfoForMod)(targetUser.id);
    if (!userInfo) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "Error retrieving user info");
        return;
    }
    try {
        await (0, helpers_1.safeEditMessageText)(ctx, userInfo, {
            parse_mode: "HTML",
            reply_markup: (0, telegram_1.createUserInfoKeyboard)(targetUser.id, false, false, undefined, "active", targetUser.alias || undefined),
        });
        await (0, helpers_1.safeAnswerCallback)(ctx);
    }
    catch (error) {
        logger_1.logger.error("Error in userinfo callback", { error });
        await (0, helpers_1.safeAnswerCallback)(ctx, "Error displaying user info");
    }
});
/**
 * Handle user info callback from member list (with back button)
 */
exports.memberListUserInfo.callbackQuery(/^userinfo_from_list:(\d+):(\d+):(.+)$/, async (ctx) => {
    const userId = parseInt(ctx.match[1]);
    const page = parseInt(ctx.match[2]);
    const currentTab = ctx.match[3];
    const targetUser = await (0, user_1.getUserById)(userId);
    if (!targetUser) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "User not found");
        return;
    }
    const userInfo = await (0, statsService_1.getUserInfoForMod)(targetUser.id);
    if (!userInfo) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "Error retrieving user info");
        return;
    }
    try {
        await (0, helpers_1.safeEditMessageText)(ctx, userInfo, {
            parse_mode: "HTML",
            reply_markup: (0, telegram_1.createUserInfoKeyboard)(targetUser.id, false, true, page, currentTab, targetUser.alias || undefined),
        });
        await (0, helpers_1.safeAnswerCallback)(ctx);
    }
    catch (error) {
        logger_1.logger.error("Error in userinfo_from_list callback", { error });
        await (0, helpers_1.safeAnswerCallback)(ctx, "Error displaying user info");
    }
});
