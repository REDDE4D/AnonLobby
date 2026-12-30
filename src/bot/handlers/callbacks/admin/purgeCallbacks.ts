// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Purge Callbacks
 * Handle confirmation and cancellation of bulk message purge operations
 */

import { Composer } from "grammy";
import { BotContext } from "../../../middleware/auth";
import { logger } from "../../../../utils/logger";
import {
  safeAnswerCallback,
  safeEditMessageText,
  hasAdminPermission,
} from "../shared/helpers";
import { auditAdminAction } from "../../../../utils/auditLog";
import { queryMany, query } from "../../../../db";
import {
  getPurgeSession,
  clearPurgeSession,
} from "../shared/utilities";

export const purgeCallbacks = new Composer<BotContext>();

/**
 * Confirm purge action
 * Callback: purge:confirm:{adminTelegramId}
 */
purgeCallbacks.callbackQuery(/^purge:confirm:(\d+)$/, async (ctx) => {
  const user = ctx.dbUser!;
  const targetAdminTelegramId = ctx.match[1];

  // Verify the callback is from the admin who started the purge
  // Use string comparison to avoid bigint/number type mismatch
  if (String(user.telegram_id) !== targetAdminTelegramId) {
    await safeAnswerCallback(ctx, "❌ This action is not for you");
    return;
  }

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const session = getPurgeSession(user.telegram_id);
  if (!session) {
    await safeEditMessageText(
      ctx,
      "❌ <b>Purge Session Expired</b>\n\n" +
        "Your purge session has expired. Use /purge to start a new session.",
      { parse_mode: "HTML" }
    );
    await safeAnswerCallback(ctx);
    return;
  }

  if (
    !session.startMessageCreatedAt ||
    !session.endMessageCreatedAt
  ) {
    await safeEditMessageText(
      ctx,
      "❌ <b>Invalid Session</b>\n\n" +
        "Session data is incomplete. Use /purge to start a new session.",
      { parse_mode: "HTML" }
    );
    clearPurgeSession(user.telegram_id);
    await safeAnswerCallback(ctx);
    return;
  }

  try {
    // Update message to show progress
    await safeEditMessageText(
      ctx,
      "🔄 <b>Purge in Progress...</b>\n\n" +
        "Please wait while messages are being deleted.\n" +
        "This may take a moment.",
      { parse_mode: "HTML" }
    );

    const startTime = session.startMessageCreatedAt;
    const endTime = session.endMessageCreatedAt;
    const startId = session.startMessageDbId;
    const endId = session.endMessageDbId;

    // Get all messages in range (including expanded media groups)
    // Use database timestamps directly via message IDs to avoid precision loss
    const messagesInRange = await queryMany<{ id: number; media_group_id: string | null }>(
      `SELECT id, media_group_id FROM messages
       WHERE created_at >= (SELECT created_at FROM messages WHERE id = $1)
         AND created_at <= (SELECT created_at FROM messages WHERE id = $2)
         AND (is_deleted IS NULL OR is_deleted = FALSE)`,
      [startId, endId]
    );

    // Get media group IDs for expansion
    const mediaGroupIds = new Set(
      messagesInRange
        .filter((m) => m.media_group_id)
        .map((m) => m.media_group_id!)
    );

    // Get all message IDs including expanded media groups
    let allMessageIds = new Set(messagesInRange.map((m) => m.id));

    if (mediaGroupIds.size > 0) {
      const expandedMessages = await queryMany<{ id: number }>(
        `SELECT id FROM messages
         WHERE media_group_id = ANY($1)
           AND (is_deleted IS NULL OR is_deleted = FALSE)`,
        [Array.from(mediaGroupIds)]
      );
      expandedMessages.forEach((m) => allMessageIds.add(m.id));
    }

    const messageIdsArray = Array.from(allMessageIds);

    if (messageIdsArray.length === 0) {
      await safeEditMessageText(
        ctx,
        "❌ <b>No Messages Found</b>\n\n" +
          "No messages to delete in the selected range.\n" +
          "They may have already been deleted.",
        { parse_mode: "HTML" }
      );
      clearPurgeSession(user.telegram_id);
      await safeAnswerCallback(ctx);
      return;
    }

    // Soft-delete all messages
    const deleteResult = await query(
      `UPDATE messages
       SET is_deleted = TRUE, deleted_at = NOW(), deleted_by_user_id = $1
       WHERE id = ANY($2) AND (is_deleted IS NULL OR is_deleted = FALSE)
       RETURNING id`,
      [user.id, messageIdsArray]
    );

    const deletedCount = deleteResult.rowCount || 0;

    if (deletedCount === 0) {
      await safeEditMessageText(
        ctx,
        "❌ <b>No Messages Deleted</b>\n\n" +
          "All messages in the range were already deleted.",
        { parse_mode: "HTML" }
      );
      clearPurgeSession(user.telegram_id);
      await safeAnswerCallback(ctx);
      return;
    }

    // Invalidate caches
    try {
      const { invalidateRecipientCache } = await import(
        "../../../services/user/recipientFilter"
      );
      invalidateRecipientCache();

      const { invalidateMessageMappings } = await import(
        "../../../middleware/relay/messageMapper"
      );
      await invalidateMessageMappings(messageIdsArray);

      logger.info(`Invalidated caches for ${messageIdsArray.length} purged messages`);
    } catch (error) {
      logger.error("Failed to invalidate caches after purge", { error });
    }

    // Queue the deletion job (reuse existing deleteMessage operation)
    const { enqueueAdminOpsJob } = await import("../../../../queue");

    const jobResult = await enqueueAdminOpsJob({
      adminUserId: user.id,
      adminChatId: ctx.chat!.id,
      adminAlias: user.alias!,
      statusMessageId: ctx.callbackQuery?.message?.message_id,
      operation: "deleteMessage",
      data: {
        messageDbIds: messageIdsArray,
        // senderTelegramId omitted for bulk purge - worker skips sender deletion
        senderAlias: "Multiple senders",
        reason: `Bulk purge: ${deletedCount} messages`,
      },
      createdAt: Date.now(),
    });

    if (!jobResult.success) {
      logger.error("Failed to enqueue purge deletion job", { error: jobResult.error });
      // Continue anyway - messages are marked as deleted in DB
    }

    // Update status message
    await safeEditMessageText(
      ctx,
      `✅ <b>Purge Complete</b>\n\n` +
        `📊 <b>Messages deleted:</b> ${deletedCount}\n` +
        `📅 <b>From:</b> ${startTime.toLocaleString()}\n` +
        `📅 <b>To:</b> ${endTime.toLocaleString()}\n\n` +
        `Messages have been marked as deleted.\n` +
        `They will be removed from all recipient chats in the background.`,
      { parse_mode: "HTML" }
    );

    // Audit log
    await auditAdminAction(
      user.alias!,
      "Bulk Purge",
      `Deleted ${deletedCount} messages from ${startTime.toLocaleString()} to ${endTime.toLocaleString()}`
    );

    logger.info(
      `Admin ${user.alias} (${user.id}) completed purge: ${deletedCount} messages deleted`,
      {
        startTime: startTime.toISOString(),
        endTime: endTime.toISOString(),
        deletedCount,
      }
    );

    // Clear session
    clearPurgeSession(user.telegram_id);
    await safeAnswerCallback(ctx, `✅ Purged ${deletedCount} messages`);
  } catch (error) {
    logger.error("Error executing purge", { error, userId: user.id });
    await safeEditMessageText(
      ctx,
      "❌ <b>Purge Failed</b>\n\n" +
        "An error occurred while purging messages.\n" +
        "Some messages may have been deleted.\n\n" +
        "Please check the logs for details.",
      { parse_mode: "HTML" }
    );
    clearPurgeSession(user.telegram_id);
    await safeAnswerCallback(ctx, "❌ Error occurred");
  }
});

/**
 * Cancel purge action
 * Callback: purge:cancel:{adminTelegramId}
 */
purgeCallbacks.callbackQuery(/^purge:cancel:(\d+)$/, async (ctx) => {
  const user = ctx.dbUser!;
  const targetAdminTelegramId = ctx.match[1];

  // Verify the callback is from the admin who started the purge
  // Use string comparison to avoid bigint/number type mismatch
  if (String(user.telegram_id) !== targetAdminTelegramId) {
    await safeAnswerCallback(ctx, "❌ This action is not for you");
    return;
  }

  clearPurgeSession(user.telegram_id);

  await safeEditMessageText(
    ctx,
    "❌ <b>Purge Cancelled</b>\n\n" +
      "No messages were deleted.",
    { parse_mode: "HTML" }
  );

  logger.info(`Admin ${user.alias} (${user.id}) cancelled purge session`);
  await safeAnswerCallback(ctx, "Purge cancelled");
});
