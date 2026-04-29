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
exports.createFlag = createFlag;
exports.getFlagById = getFlagById;
exports.updateFlagStatus = updateFlagStatus;
exports.getOpenFlags = getOpenFlags;
exports.getFlagsForMessage = getFlagsForMessage;
exports.getFlagsByUser = getFlagsByUser;
exports.hasUserFlaggedMessage = hasUserFlaggedMessage;
exports.updateFlagNotificationMessageId = updateFlagNotificationMessageId;
exports.enqueueFlaggedMessageDeletion = enqueueFlaggedMessageDeletion;
const db_1 = require("../../db");
const logger_1 = require("../../utils/logger");
const config_1 = require("../../utils/config");
/**
 * Create a flag for a message
 */
async function createFlag(flaggedByUserId, messageId, reason) {
    const flag = await (0, db_1.queryOne)(`INSERT INTO flags (flagged_by_user_id, message_id, reason)
     VALUES ($1, $2, $3)
     RETURNING *`, [flaggedByUserId, messageId, reason || null]);
    if (!flag) {
        throw new Error(`Failed to create flag for message_id=${messageId}, ` +
            `flagged_by=${flaggedByUserId}, reason="${reason}". ` +
            `Database returned null. Check constraints.`);
    }
    return flag;
}
/**
 * Get flag by ID
 */
async function getFlagById(flagId) {
    return (0, db_1.queryOne)("SELECT * FROM flags WHERE id = $1", [flagId]);
}
/**
 * Update flag status
 */
async function updateFlagStatus(flagId, status) {
    const flag = await (0, db_1.queryOne)(`UPDATE flags SET status = $1 WHERE id = $2 RETURNING *`, [status, flagId]);
    if (!flag) {
        throw new Error("Flag not found");
    }
    return flag;
}
/**
 * Get all open flags
 */
async function getOpenFlags() {
    return (0, db_1.queryMany)(`SELECT * FROM flags 
     WHERE status = 'open' 
     ORDER BY created_at DESC`);
}
/**
 * Get flags for a specific message
 */
async function getFlagsForMessage(messageId) {
    return (0, db_1.queryMany)(`SELECT * FROM flags 
     WHERE message_id = $1 
     ORDER BY created_at DESC`, [messageId]);
}
/**
 * Get flags by a specific user
 */
async function getFlagsByUser(userId) {
    return (0, db_1.queryMany)(`SELECT * FROM flags 
     WHERE flagged_by_user_id = $1 
     ORDER BY created_at DESC`, [userId]);
}
/**
 * Check if user has already flagged a message
 */
async function hasUserFlaggedMessage(userId, messageId) {
    const result = await (0, db_1.queryOne)(`SELECT COUNT(*) as count FROM flags
     WHERE flagged_by_user_id = $1 AND message_id = $2`, [userId, messageId]);
    return parseInt(result?.count || "0") > 0;
}
/**
 * Update the notification message ID for a flag
 * This is called after sending the flag notification to track the message for editing later
 */
async function updateFlagNotificationMessageId(flagId, messageId) {
    await (0, db_1.query)(`UPDATE flags SET notification_message_id = $1 WHERE id = $2`, [messageId, flagId]);
}
/**
 * Delete/replace the flagged message from all recipients' chats.
 * Called as a fire-and-forget side effect when a flag is resolved via warning or ban.
 *
 * This function never throws — errors are logged but swallowed so that
 * the flag resolution itself always succeeds.
 */
async function enqueueFlaggedMessageDeletion(flagId, moderatorUserId, moderatorAlias, reason) {
    try {
        const flag = await getFlagById(flagId);
        if (!flag) {
            logger_1.logger.warn(`Cannot delete flagged message: flag ${flagId} not found`);
            return;
        }
        const { getMessageById, getMessagesByMediaGroup, deleteMessage, deleteMediaGroup } = await Promise.resolve().then(() => __importStar(require("./mediaService")));
        const { getUserById } = await Promise.resolve().then(() => __importStar(require("./user")));
        const message = await getMessageById(flag.message_id);
        if (!message) {
            logger_1.logger.warn(`Cannot delete flagged message: message ${flag.message_id} not found for flag ${flagId}`);
            return;
        }
        if (message.is_deleted) {
            logger_1.logger.info(`Flagged message ${flag.message_id} already deleted, skipping (flag ${flagId})`);
            return;
        }
        // Determine all message IDs to delete (handles media groups / albums)
        let messageIdsToDelete;
        if (message.media_group_id) {
            const groupMessages = await getMessagesByMediaGroup(message.media_group_id);
            messageIdsToDelete = groupMessages.map((m) => m.id);
        }
        else {
            messageIdsToDelete = [message.id];
        }
        // Soft-delete in database
        if (message.media_group_id) {
            await deleteMediaGroup(message.media_group_id, moderatorUserId);
        }
        else {
            await deleteMessage(message.id, moderatorUserId);
        }
        // Invalidate caches
        try {
            const { invalidateRecipientCache } = await Promise.resolve().then(() => __importStar(require("./user/recipientFilter")));
            invalidateRecipientCache();
            const { invalidateMessageMappings } = await Promise.resolve().then(() => __importStar(require("../middleware/relay/messageMapper")));
            await invalidateMessageMappings(messageIdsToDelete);
        }
        catch (cacheError) {
            logger_1.logger.error("Failed to invalidate caches after flag message deletion", { cacheError, flagId });
        }
        // Get sender info for the deletion job
        const sender = await getUserById(message.sender_user_id);
        // Enqueue deletion job — omit statusMessageId so the worker won't send completion messages
        const { enqueueAdminOpsJob } = await Promise.resolve().then(() => __importStar(require("../../queue")));
        await enqueueAdminOpsJob({
            adminUserId: moderatorUserId,
            adminChatId: config_1.config.adminGroupChatId ? parseInt(config_1.config.adminGroupChatId, 10) : 0,
            adminAlias: moderatorAlias,
            operation: "deleteMessage",
            data: {
                messageDbId: message.id,
                messageDbIds: messageIdsToDelete,
                senderTelegramId: sender?.telegram_id,
                senderAlias: sender?.alias || "Unknown",
                reason,
            },
            createdAt: Date.now(),
        });
        logger_1.logger.info(`Enqueued deletion of flagged message ${flag.message_id} for flag ${flagId}`, {
            messageIdsToDelete,
            moderatorUserId,
        });
    }
    catch (error) {
        logger_1.logger.error("Failed to enqueue flagged message deletion (non-fatal)", {
            error,
            flagId,
            moderatorUserId,
        });
    }
}
