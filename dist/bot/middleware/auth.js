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
exports.privateOnlyMiddleware = exports.requireAdminMiddleware = exports.requireModMiddleware = exports.requireAliasMiddleware = exports.checkBannedMiddleware = exports.authMiddleware = void 0;
const user_1 = require("../services/user");
const logger_1 = require("../../utils/logger");
const telegram_1 = require("../../utils/telegram");
const utilities_1 = require("../handlers/callbacks/shared/utilities");
const helpers_1 = require("../handlers/callbacks/shared/helpers");
/**
 * Middleware to load or create user from database
 * Attaches user to context as ctx.dbUser
 */
const authMiddleware = async (ctx, next) => {
    if (!ctx.from) {
        return next();
    }
    try {
        // Skip user creation and removal checks for admin group interactions
        // (e.g., callback queries from approval buttons). These are admins managing
        // users, not users who need to acknowledge removals or complete onboarding.
        const { config } = await Promise.resolve().then(() => __importStar(require("../../utils/config")));
        const chatId = ctx.chat?.id.toString();
        const isAdminGroup = config.adminGroupChatId && chatId === config.adminGroupChatId;
        let user = await (0, user_1.getUserByTelegramId)(ctx.from.id);
        // Create new user if not exists
        if (!user) {
            // If this is from the admin group, skip all user-facing checks and proceed
            if (isAdminGroup) {
                ctx.dbUser = undefined;
                return next();
            }
            // Check if this user has been preemptively banned (ban stored in archive)
            const { findActivePreban } = await Promise.resolve().then(() => __importStar(require("../services/userArchiveService")));
            const preban = await findActivePreban(ctx.from.id);
            if (preban) {
                const banMessage = preban.bannedUntil
                    ? `❌ <b>You are temporarily banned from the lobby.</b>\n\n` +
                        `Reason: ${preban.banReason || "No reason provided"}\n` +
                        `Ban expires: ${new Date(preban.bannedUntil).toLocaleString()}`
                    : `❌ <b>You have been permanently banned from the lobby.</b>\n\n` +
                        `Reason: ${preban.banReason || "No reason provided"}`;
                await (0, telegram_1.safeSendMessage)(ctx, banMessage, { parse_mode: "HTML" });
                return;
            }
            // Check if returning user is on cooldown before creating entry
            // This prevents creating incomplete "clutter" entries for users who can't proceed
            const { canUserReapply } = await Promise.resolve().then(() => __importStar(require("../services/removalService")));
            const reapplyStatus = await canUserReapply(ctx.from.id);
            if (!reapplyStatus.canReapply) {
                // User is on cooldown or has unacknowledged removal
                // Don't create user entry
                logger_1.logger.info(`Skipping user creation for ${ctx.from.id} - on cooldown or pending acknowledgment`);
                ctx.dbUser = undefined;
                // If this is a /start command, let the /start handler show the appropriate message
                const isStartCommand = ctx.message &&
                    "text" in ctx.message &&
                    ctx.message.text?.startsWith("/start");
                // Also allow ack_removal callback queries through so deleted users
                // can acknowledge their removal reason via the inline button
                const isAckRemovalCallback = ctx.callbackQuery &&
                    "data" in ctx.callbackQuery &&
                    ctx.callbackQuery.data?.startsWith("ack_removal:");
                if (isStartCommand || isAckRemovalCallback) {
                    return next();
                }
                // For non-/start messages, show the removal reason directly
                // This prevents confusing "set alias first" messages for archived users
                const { getUnacknowledgedRemoval, formatRemovalReason, formatCooldownMessage, } = await Promise.resolve().then(() => __importStar(require("../services/removalService")));
                const unacknowledgedRemoval = await getUnacknowledgedRemoval(ctx.from.id);
                if (unacknowledgedRemoval) {
                    const reasonDisplay = formatRemovalReason(unacknowledgedRemoval);
                    await (0, telegram_1.safeSendMessage)(ctx, `⚠️ <b>Account Removed</b>\n\n` +
                        `${reasonDisplay}\n\n` +
                        `Please send /start to acknowledge and continue.`, { parse_mode: "HTML" });
                    return;
                }
                // Cooldown active
                if (reapplyStatus.waitUntil) {
                    const waitMessage = formatCooldownMessage(reapplyStatus.waitUntil);
                    await (0, telegram_1.safeSendMessage)(ctx, `⏳ <b>Cooldown Active</b>\n\n` +
                        `${waitMessage}\n\n` +
                        `Please try again later.`, { parse_mode: "HTML" });
                    return;
                }
                // Fallback - direct to /start
                await (0, telegram_1.safeSendMessage)(ctx, `⚠️ Please send /start to continue.`);
                return;
            }
            logger_1.logger.info(`New user detected: ${ctx.from.id}`);
            user = await (0, user_1.createUser)(ctx.from.id, ctx.from.first_name, ctx.from.last_name, ctx.from.username, ctx.from.language_code);
        }
        else {
            // Update Telegram info in case it changed
            await (0, user_1.updateTelegramInfo)(user.id, ctx.from.first_name, ctx.from.last_name, ctx.from.username, ctx.from.language_code);
        }
        // Update last active
        await (0, user_1.updateLastActive)(user.id);
        // Attach to context
        ctx.dbUser = user;
        return next();
    }
    catch (error) {
        logger_1.logger.error("Error in auth middleware", {
            error,
            userId: ctx.from?.id || "unknown",
        });
        // Don't continue execution if we couldn't load user data
        // This prevents downstream handlers from crashing on undefined ctx.dbUser
        await (0, telegram_1.safeSendMessage)(ctx, "⚠️ <b>Service Temporarily Unavailable</b>\n\n" +
            "We're experiencing technical difficulties. Please try again in a moment.\n\n" +
            "If this persists, please contact an administrator.", { parse_mode: "HTML" });
        return; // Stop execution, don't call next()
    }
};
exports.authMiddleware = authMiddleware;
/**
 * Middleware to check if user is banned
 * Also auto-unbans users whose temporary bans have expired
 */
const checkBannedMiddleware = async (ctx, next) => {
    if (!ctx.dbUser) {
        return next();
    }
    // Check and unban expired temporary bans
    try {
        const unbannedUserIds = await (0, user_1.checkAndUnbanExpiredBans)();
        // If this user was unbanned, refresh their data
        if (unbannedUserIds.includes(ctx.dbUser.id)) {
            logger_1.logger.info(`User ${ctx.dbUser.id} temporary ban expired, auto-unbanned`);
            const refreshedUser = await (0, user_1.getUserByTelegramId)(ctx.dbUser.telegram_id);
            if (refreshedUser) {
                ctx.dbUser = refreshedUser;
            }
            // Notify user their ban has expired
            await (0, telegram_1.safeSendMessage)(ctx, `✅ <b>Ban Expired</b>\n\n` +
                `Your temporary ban has expired. Welcome back to the lobby!\n\n` +
                `Please review the rules with /rules`, { parse_mode: "HTML" });
        }
    }
    catch (error) {
        logger_1.logger.error("Error checking expired bans", { error });
    }
    // Check if user was transferred to another federation bot
    if (ctx.dbUser?.federation_transferred_to) {
        await (0, telegram_1.safeSendMessage)(ctx, `🔀 <b>Transferred</b>\n\n` +
            `You've been transferred to @${ctx.dbUser.federation_transferred_to}.\n\n` +
            `Please use that bot instead.`, { parse_mode: "HTML" });
        return;
    }
    // Check if user is still banned
    if (ctx.dbUser?.is_banned) {
        const banMessage = ctx.dbUser.banned_until
            ? `❌ <b>You are temporarily banned from the lobby.</b>\n\n` +
                `Reason: ${ctx.dbUser.ban_reason || "No reason provided"}\n` +
                `Ban expires: ${new Date(ctx.dbUser.banned_until).toLocaleString()}`
            : `❌ <b>You have been permanently banned from the lobby.</b>\n\n` +
                `Reason: ${ctx.dbUser.ban_reason || "No reason provided"}`;
        await (0, telegram_1.safeSendMessage)(ctx, banMessage, { parse_mode: "HTML" });
        return;
    }
    return next();
};
exports.checkBannedMiddleware = checkBannedMiddleware;
/**
 * Middleware to check if user has set an alias
 * Redirects to alias setup if not set
 */
const requireAliasMiddleware = async (ctx, next) => {
    // Skip for /start command
    if (ctx.message && "text" in ctx.message) {
        const text = ctx.message.text;
        if (text?.startsWith("/start")) {
            return next();
        }
    }
    // Skip service messages (pinned_message, new_chat_members, etc.)
    // These are system messages that shouldn't require an alias
    if (ctx.message && isServiceMessage(ctx.message)) {
        return next();
    }
    if (!ctx.dbUser?.alias) {
        // User needs to set alias first
        await (0, telegram_1.safeSendMessage)(ctx, "⚠️ You need to set an alias first.\n" +
            "Please send /start to begin the onboarding process.");
        return;
    }
    return next();
};
exports.requireAliasMiddleware = requireAliasMiddleware;
/**
 * Check if a message is a service message (system message)
 * Service messages include: pinned messages, user joins/leaves, etc.
 */
function isServiceMessage(message) {
    return !!(message.pinned_message ||
        message.new_chat_members ||
        message.left_chat_member ||
        message.new_chat_title ||
        message.new_chat_photo ||
        message.delete_chat_photo ||
        message.group_chat_created ||
        message.supergroup_chat_created ||
        message.channel_chat_created ||
        message.migrate_to_chat_id ||
        message.migrate_from_chat_id ||
        message.forum_topic_created ||
        message.forum_topic_edited ||
        message.forum_topic_closed ||
        message.forum_topic_reopened);
}
/**
 * Middleware to check if user has moderation permissions
 */
const requireModMiddleware = async (ctx, next) => {
    if (!ctx.dbUser) {
        await (0, telegram_1.safeSendMessage)(ctx, "❌ Access denied.");
        return;
    }
    const { hasAnyPermission } = await Promise.resolve().then(() => __importStar(require("../services/roleService")));
    if (!hasAnyPermission(ctx.dbUser, [
        "warn_users",
        "kick_users",
        "ban_users",
        "mute_users",
    ])) {
        await (0, telegram_1.safeSendMessage)(ctx, "❌ This command is only available to moderators and admins.");
        return;
    }
    return next();
};
exports.requireModMiddleware = requireModMiddleware;
/**
 * Middleware to check if user has admin permissions
 */
const requireAdminMiddleware = async (ctx, next) => {
    if (!ctx.dbUser) {
        await (0, telegram_1.safeSendMessage)(ctx, "❌ Access denied.");
        return;
    }
    const { hasPermission } = await Promise.resolve().then(() => __importStar(require("../services/roleService")));
    if (!hasPermission(ctx.dbUser, "manage_settings")) {
        await (0, telegram_1.safeSendMessage)(ctx, "❌ This command is only available to admins.");
        return;
    }
    return next();
};
exports.requireAdminMiddleware = requireAdminMiddleware;
/**
 * Middleware to ensure conversation is in private chat
 * Exception: Allow callback queries from admin group for buttons
 */
const privateOnlyMiddleware = async (ctx, next) => {
    const { config } = await Promise.resolve().then(() => __importStar(require("../../utils/config")));
    const chatId = ctx.chat?.id.toString();
    // Allow payment-related updates (pre_checkout_query, successful_payment)
    if ("pre_checkout_query" in ctx.update) {
        logger_1.logger.info("✅ Allowing pre_checkout_query update through privateOnlyMiddleware");
        return next();
    }
    // Allow callback queries from admin group (for approval buttons, etc.)
    if (ctx.callbackQuery) {
        if (config.adminGroupChatId && chatId === config.adminGroupChatId) {
            logger_1.logger.debug(`Allowing callback query from admin group: ${chatId}`);
            return next();
        }
    }
    // Allow messages from admin group forum topics
    if (ctx.message &&
        config.adminGroupChatId &&
        chatId === config.adminGroupChatId &&
        "message_thread_id" in ctx.message &&
        ctx.message.message_thread_id) {
        logger_1.logger.debug(`Allowing message from admin group forum topic: ${ctx.message.message_thread_id}`);
        return next();
    }
    // Allow text messages from admin group ONLY when there's a pending action
    if (ctx.message &&
        "text" in ctx.message &&
        config.adminGroupChatId && chatId === config.adminGroupChatId) {
        const userId = ctx.from?.id;
        if (userId) {
            // Check if this user has pending actions that require text input
            const hasPendingModAction = (0, utilities_1.getPendingModerationAction)(userId);
            const hasPendingRejection = (0, utilities_1.getPendingRejectionAction)(userId);
            const hasFlagWarningSession = helpers_1.flagWarningSessionsMap.has(userId);
            const hasFlagBanSession = helpers_1.flagBanSessionsMap.has(userId);
            logger_1.logger.info(`[ADMIN TEXT CHECK] User ${userId} text in admin group - ` +
                `PendingMod: ${!!hasPendingModAction}, ` +
                `PendingReject: ${!!hasPendingRejection} (data: ${JSON.stringify(hasPendingRejection)}), ` +
                `FlagWarn: ${hasFlagWarningSession}, ` +
                `FlagBan: ${hasFlagBanSession}`);
            if (hasPendingModAction || hasPendingRejection || hasFlagWarningSession || hasFlagBanSession) {
                logger_1.logger.info(`[ALLOWED] Allowing text message from admin group for user ${userId}`);
                return next();
            }
            else {
                logger_1.logger.info(`[BLOCKED] Blocking text message from admin group for user ${userId} - no pending action`);
            }
        }
    }
    // Only allow private chats for regular messages
    if (ctx.chat?.type !== "private") {
        return;
    }
    return next();
};
exports.privateOnlyMiddleware = privateOnlyMiddleware;
