// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { query, queryOne, queryMany } from "../../db";
import { Flag, FlagStatus } from "../../types/database";
import { logger } from "../../utils/logger";
import * as dynamicSettings from '../../utils/dynamicSettings';

/**
 * Create a flag for a message
 */
export async function createFlag(
  flaggedByUserId: number,
  messageId: number,
  reason?: string
): Promise<Flag> {
  const flag = await queryOne<Flag>(
    `INSERT INTO flags (flagged_by_user_id, message_id, reason)
     VALUES ($1, $2, $3)
     RETURNING *`,
    [flaggedByUserId, messageId, reason || null]
  );

  if (!flag) {
    throw new Error(
      `Failed to create flag for message_id=${messageId}, ` +
        `flagged_by=${flaggedByUserId}, reason="${reason}". ` +
        `Database returned null. Check constraints.`
    );
  }

  return flag;
}

/**
 * Get flag by ID
 */
export async function getFlagById(flagId: number): Promise<Flag | null> {
  return queryOne<Flag>("SELECT * FROM flags WHERE id = $1", [flagId]);
}

/**
 * Update flag status
 */
export async function updateFlagStatus(
  flagId: number,
  status: FlagStatus
): Promise<Flag> {
  const flag = await queryOne<Flag>(
    `UPDATE flags SET status = $1 WHERE id = $2 RETURNING *`,
    [status, flagId]
  );

  if (!flag) {
    throw new Error("Flag not found");
  }

  return flag;
}

/**
 * Get all open flags
 */
export async function getOpenFlags(): Promise<Flag[]> {
  return queryMany<Flag>(
    `SELECT * FROM flags 
     WHERE status = 'open' 
     ORDER BY created_at DESC`
  );
}

/**
 * Get flags for a specific message
 */
export async function getFlagsForMessage(messageId: number): Promise<Flag[]> {
  return queryMany<Flag>(
    `SELECT * FROM flags 
     WHERE message_id = $1 
     ORDER BY created_at DESC`,
    [messageId]
  );
}

/**
 * Get flags by a specific user
 */
export async function getFlagsByUser(userId: number): Promise<Flag[]> {
  return queryMany<Flag>(
    `SELECT * FROM flags 
     WHERE flagged_by_user_id = $1 
     ORDER BY created_at DESC`,
    [userId]
  );
}

/**
 * Check if user has already flagged a message
 */
export async function hasUserFlaggedMessage(
  userId: number,
  messageId: number
): Promise<boolean> {
  const result = await queryOne<{ count: string }>(
    `SELECT COUNT(*) as count FROM flags
     WHERE flagged_by_user_id = $1 AND message_id = $2`,
    [userId, messageId]
  );

  return parseInt(result?.count || "0") > 0;
}

/**
 * Update the notification message ID for a flag
 * This is called after sending the flag notification to track the message for editing later
 */
export async function updateFlagNotificationMessageId(
  flagId: number,
  messageId: number
): Promise<void> {
  await query(
    `UPDATE flags SET notification_message_id = $1 WHERE id = $2`,
    [messageId, flagId]
  );
}

/**
 * Delete/replace the flagged message from all recipients' chats.
 * Called as a fire-and-forget side effect when a flag is resolved via warning or ban.
 *
 * This function never throws — errors are logged but swallowed so that
 * the flag resolution itself always succeeds.
 */
export async function enqueueFlaggedMessageDeletion(
  flagId: number,
  moderatorUserId: number,
  moderatorAlias: string,
  reason: string
): Promise<void> {
  try {
    const flag = await getFlagById(flagId);
    if (!flag) {
      logger.warn(`Cannot delete flagged message: flag ${flagId} not found`);
      return;
    }

    const { getMessageById, getMessagesByMediaGroup, deleteMessage, deleteMediaGroup } =
      await import("./mediaService");
    const { getUserById } = await import("./user");

    const message = await getMessageById(flag.message_id);
    if (!message) {
      logger.warn(`Cannot delete flagged message: message ${flag.message_id} not found for flag ${flagId}`);
      return;
    }

    if (message.is_deleted) {
      logger.info(`Flagged message ${flag.message_id} already deleted, skipping (flag ${flagId})`);
      return;
    }

    // Determine all message IDs to delete (handles media groups / albums)
    let messageIdsToDelete: number[];
    if (message.media_group_id) {
      const groupMessages = await getMessagesByMediaGroup(message.media_group_id);
      messageIdsToDelete = groupMessages.map((m) => m.id);
    } else {
      messageIdsToDelete = [message.id];
    }

    // Soft-delete in database
    if (message.media_group_id) {
      await deleteMediaGroup(message.media_group_id, moderatorUserId);
    } else {
      await deleteMessage(message.id, moderatorUserId);
    }

    // Invalidate caches
    try {
      const { invalidateRecipientCache } = await import("./user/recipientFilter");
      invalidateRecipientCache();
      const { invalidateMessageMappings } = await import("../middleware/relay/messageMapper");
      await invalidateMessageMappings(messageIdsToDelete);
    } catch (cacheError) {
      logger.error("Failed to invalidate caches after flag message deletion", { cacheError, flagId });
    }

    // Get sender info for the deletion job
    const sender = await getUserById(message.sender_user_id);

    // Enqueue deletion job — omit statusMessageId so the worker won't send completion messages
    const { enqueueAdminOpsJob } = await import("../../queue");
    const adminGroupChatId = dynamicSettings.getAdminGroupChatId();
    await enqueueAdminOpsJob({
      adminUserId: moderatorUserId,
      adminChatId: adminGroupChatId ? parseInt(adminGroupChatId, 10) : 0,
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

    logger.info(`Enqueued deletion of flagged message ${flag.message_id} for flag ${flagId}`, {
      messageIdsToDelete,
      moderatorUserId,
    });
  } catch (error) {
    logger.error("Failed to enqueue flagged message deletion (non-fatal)", {
      error,
      flagId,
      moderatorUserId,
    });
  }
}
