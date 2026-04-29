"use strict";
/**
 * Moderation Block Actions
 * Handles block/unblock-related callbacks
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.moderationBlockActions = void 0;
const grammy_1 = require("grammy");
const auditLog_1 = require("../../../../utils/auditLog");
const user_1 = require("../../../services/user");
const blockService_1 = require("../../../services/blockService");
const logger_1 = require("../../../../utils/logger");
const recipientFilter_1 = require("../../../services/user/recipientFilter");
const helpers_1 = require("../shared/helpers");
exports.moderationBlockActions = new grammy_1.Composer();
/**
 * Handle block/unblock callback
 */
exports.moderationBlockActions.callbackQuery(/^block:(\d+)$/, async (ctx) => {
    const userId = parseInt(ctx.match[1], 10);
    const user = ctx.dbUser;
    if (isNaN(userId)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "Invalid user ID");
        return;
    }
    const targetUser = await (0, user_1.getUserById)(userId);
    if (!targetUser) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "User not found");
        return;
    }
    const alias = targetUser.alias || "Unknown";
    if (targetUser.id === user.id) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Cannot block yourself");
        return;
    }
    try {
        const nowBlocked = await (0, blockService_1.toggleBlock)(user.id, targetUser.id);
        // Invalidate the blocked user's recipient cache (their recipient list changed)
        (0, recipientFilter_1.invalidateRecipientCacheForBlockedUser)(targetUser.id);
        if (nowBlocked) {
            await (0, helpers_1.safeAnswerCallback)(ctx, `🚷 Blocked ${alias}`);
        }
        else {
            await (0, helpers_1.safeAnswerCallback)(ctx, `✅ Unblocked ${alias}`);
        }
    }
    catch (error) {
        logger_1.logger.error("Error in block callback", { error });
        await (0, auditLog_1.logCriticalError)(`Failed to toggle block via callback for ${alias}`, {
            user: user.alias,
            targetAlias: alias,
            error: error instanceof Error ? error.message : String(error),
        }).catch(() => { });
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Error toggling block");
    }
});
