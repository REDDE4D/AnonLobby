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
exports.sendLobbyNotification = sendLobbyNotification;
exports.isMod = isMod;
exports.isAdmin = isAdmin;
exports.isOwner = isOwner;
exports.extractAliasAndArgs = extractAliasAndArgs;
exports.getAliasFromReply = getAliasFromReply;
const user_1 = require("../../services/user");
const logger_1 = require("../../../utils/logger");
const telegram_1 = require("../../../utils/telegram");
const messageFormatting_1 = require("../../../utils/messageFormatting");
const roleService_1 = require("../../services/roleService");
/**
 * Send a moderation notification to all lobby members (queued)
 * Uses the job queue system for efficient background processing
 */
async function sendLobbyNotification(message, moderatorUserId, moderatorAlias) {
    try {
        const { enqueueAdminOpsJob } = await Promise.resolve().then(() => __importStar(require("../../../queue")));
        await enqueueAdminOpsJob({
            adminUserId: moderatorUserId,
            adminChatId: 0, // No completion message needed for moderation actions
            adminAlias: moderatorAlias,
            operation: "lobbyNotification",
            data: {
                lobbyMessage: message,
            },
            createdAt: Date.now(),
        });
        logger_1.logger.info(`[LOBBY_NOTIFICATION] Enqueued lobby notification job from ${moderatorAlias}`);
    }
    catch (error) {
        logger_1.logger.error("Failed to enqueue lobby notification job", { error });
        throw error;
    }
}
/**
 * Check if user has moderation permissions
 */
function isMod(ctx) {
    if (!ctx.dbUser)
        return false;
    return (0, roleService_1.hasAnyPermission)(ctx.dbUser, [
        "warn_users",
        "kick_users",
        "ban_users",
        "mute_users",
    ]);
}
/**
 * Check if user has admin permissions
 */
function isAdmin(ctx) {
    if (!ctx.dbUser)
        return false;
    return (0, roleService_1.hasPermission)(ctx.dbUser, "manage_settings");
}
/**
 * Check if user is owner (the initial admin configured in env)
 */
function isOwner(ctx) {
    if (!ctx.dbUser)
        return false;
    const { config } = require("../../../utils/config");
    return ((0, roleService_1.hasPermission)(ctx.dbUser, "manage_roles") &&
        config.initialAdminTelegramId &&
        ctx.dbUser.telegram_id === config.initialAdminTelegramId);
}
/**
 * Helper function to extract alias and remaining args from command
 * Tries to match the longest possible alias from the database
 */
async function extractAliasAndArgs(parts) {
    // Try matching from longest to shortest (greedy matching)
    for (let i = parts.length; i >= 1; i--) {
        const potentialAlias = parts.slice(0, i).join(" ");
        const user = await (0, user_1.getUserByAlias)(potentialAlias);
        if (user) {
            return {
                alias: potentialAlias,
                remainingArgs: parts.slice(i),
            };
        }
    }
    // No match found - return the full search term for suggestion purposes
    const searchedAlias = parts.join(" ");
    return { alias: null, remainingArgs: [], searchedAlias };
}
/**
 * Helper function to extract alias from a replied message
 * Allows admins/mods to use commands by replying to relayed messages
 * Returns both the alias and an optional error message for user feedback
 */
async function getAliasFromReply(ctx) {
    const user = ctx.dbUser;
    const replyMsg = ctx.message && "reply_to_message" in ctx.message ? ctx.message.reply_to_message : undefined;
    if (!replyMsg) {
        return { alias: null };
    }
    // Ignore implicit forum topic service messages (not real user replies)
    // In Telegram forum groups, messages in a topic can have reply_to_message
    // pointing to the topic creation service message
    if ('forum_topic_created' in replyMsg ||
        'forum_topic_edited' in replyMsg ||
        'forum_topic_closed' in replyMsg ||
        'forum_topic_reopened' in replyMsg) {
        logger_1.logger.debug('[MODERATION] Ignoring reply to forum topic service message');
        return { alias: null };
    }
    // Get the database message ID from the mapping
    const { getOriginalMessageId } = await Promise.resolve().then(() => __importStar(require("../../middleware/relay/messageMapper")));
    // === DIAGNOSTIC LOGGING ===
    logger_1.logger.info(`[MODERATION] === ATTEMPTING LOOKUP ===`, {
        moderator: {
            telegram_id: user.telegram_id,
            user_id: user.id,
            alias: user.alias
        },
        replyingTo: {
            message_id: replyMsg.message_id,
            message_id_type: typeof replyMsg.message_id
        }
    });
    // === END DIAGNOSTIC LOGGING ===
    // getOriginalMessageId checks Redis cache first (populated optimistically), then LRU, then DB.
    // Retry with backoff to handle race conditions with async mapping persistence.
    const retryDelays = [200, 500, 1000];
    let dbMessageId;
    for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
        dbMessageId = await getOriginalMessageId(user.telegram_id, replyMsg.message_id, user.id);
        if (dbMessageId) {
            if (attempt > 0) {
                logger_1.logger.info(`[MODERATION] Found mapping after ${attempt} retries`);
            }
            break;
        }
        if (attempt < retryDelays.length) {
            logger_1.logger.debug(`[MODERATION] Lookup retry ${attempt + 1}/${retryDelays.length}, waiting ${retryDelays[attempt]}ms...`);
            await new Promise((resolve) => setTimeout(resolve, retryDelays[attempt]));
        }
    }
    logger_1.logger.info(`[MODERATION] getOriginalMessageId returned: ${dbMessageId || 'undefined'}`);
    if (!dbMessageId) {
        logger_1.logger.warn(`[MODERATION] Message mapping NOT FOUND after ${retryDelays.length} retries`, {
            recipientTelegramId: user.telegram_id,
            replyToMessageId: replyMsg.message_id,
        });
        // FALLBACK: Try to extract alias from the relayed message header
        const replyText = ("text" in replyMsg ? replyMsg.text : undefined)
            || ("caption" in replyMsg ? replyMsg.caption : undefined)
            || "";
        if (replyText) {
            const parsed = (0, messageFormatting_1.parseRelayedMessageHeader)(replyText);
            if (parsed.alias && parsed.alias !== "Unknown") {
                // Strip role suffix (e.g., "Alice | [VIP]" -> "Alice")
                const cleanAlias = (0, messageFormatting_1.stripRoleSuffix)(parsed.alias);
                const headerUser = await (0, user_1.getUserByAlias)(cleanAlias);
                if (headerUser?.alias) {
                    logger_1.logger.info(`[MODERATION] Resolved user from message header fallback`, {
                        parsedAlias: parsed.alias,
                        cleanAlias,
                        resolvedAlias: headerUser.alias,
                    });
                    return { alias: headerUser.alias };
                }
                // If stripped version didn't work, try the unstripped version
                if (cleanAlias !== parsed.alias) {
                    const unstrippedUser = await (0, user_1.getUserByAlias)(parsed.alias);
                    if (unstrippedUser?.alias) {
                        logger_1.logger.info(`[MODERATION] Resolved user from unstripped header alias`, {
                            parsedAlias: parsed.alias,
                            resolvedAlias: unstrippedUser.alias,
                        });
                        return { alias: unstrippedUser.alias };
                    }
                }
                logger_1.logger.warn(`[MODERATION] Header parsed alias "${cleanAlias}" but user not found in DB`);
                return {
                    alias: null,
                    errorMessage: `❌ Cannot identify the user from this message.\n\n` +
                        `Parsed alias "<b>${(0, telegram_1.escapeHtml)(cleanAlias)}</b>" from the message header, ` +
                        `but no matching user was found.\n\n` +
                        `The user may have changed their alias or been removed.\n\n` +
                        `Please use the command with the user's current alias instead:\n` +
                        `<code>/command &lt;alias&gt; [reason]</code>`,
                };
            }
        }
        return {
            alias: null,
            errorMessage: "❌ Cannot identify the user from this message.\n\n" +
                "This may happen if:\n" +
                "• The message is too old (mappings expire after 24 hours in cache)\n" +
                "• The message was not sent through the lobby\n" +
                "• The bot was restarted and lost cached mappings\n\n" +
                "Please use the command with the user's alias instead:\n" +
                "<code>/command &lt;alias&gt; [reason]</code>",
        };
    }
    // Get the original message and sender
    const { getMessageById } = await Promise.resolve().then(() => __importStar(require("../../services/mediaService")));
    const originalMessage = await getMessageById(dbMessageId);
    if (!originalMessage) {
        logger_1.logger.warn("Could not find original message in database", {
            dbMessageId,
        });
        return {
            alias: null,
            errorMessage: "❌ This message is no longer in the database.\n\n" +
                "It may have been deleted or the database was cleaned.\n\n" +
                "Please use the command with the user's alias instead.",
        };
    }
    const sender = await (0, user_1.getUserById)(originalMessage.sender_user_id);
    if (!sender?.alias) {
        logger_1.logger.warn("Could not find sender or sender has no alias", {
            senderUserId: originalMessage.sender_user_id,
        });
        return {
            alias: null,
            errorMessage: "❌ Cannot identify the user who sent this message.\n\n" +
                "The user may have been deleted or has no alias set.\n\n" +
                "Please use the command with the user's alias instead.",
        };
    }
    logger_1.logger.debug("Successfully extracted alias from reply", {
        alias: sender.alias,
        dbMessageId,
        senderUserId: sender.id,
    });
    return { alias: sender.alias, originalMessage };
}
