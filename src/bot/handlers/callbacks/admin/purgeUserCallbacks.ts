// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Purge User Callbacks
 * Handle confirmation and cancellation of user-targeted message purge operations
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
import { query } from "../../../../db";
import {
  getPurgeUserSession,
  clearPurgeUserSession,
} from "../shared/utilities";

export const purgeUserCallbacks = new Composer<BotContext>();

const TYPE_EMOJI: Record<string, string> = {
  text: "\u{1F4AC}",
  photo: "\u{1F4F7}",
  video: "\u{1F3AC}",
  document: "\u{1F4C1}",
  audio: "\u{1F3B5}",
  voice: "\u{1F3A4}",
  animation: "\u{1F39E}\uFE0F",
  sticker: "\u{1F3F7}\uFE0F",
  video_note: "\u{2B55}",
};

function formatTypeBreakdown(breakdown: Record<string, number>): string {
  return Object.entries(breakdown)
    .sort(([, a], [, b]) => b - a)
    .map(([type, count]) => `  ${TYPE_EMOJI[type] || "\u{1F4E6}"} ${type}: ${count}`)
    .join("\n");
}

/**
 * Confirm purge user action
 * Callback: purge_user:confirm:{adminTelegramId}
 */
purgeUserCallbacks.callbackQuery(/^purge_user:confirm:(\d+)$/, async (ctx) => {
  const user = ctx.dbUser!;
  const targetAdminTelegramId = ctx.match[1];

  if (String(user.telegram_id) !== targetAdminTelegramId) {
    await safeAnswerCallback(ctx, "\u274C This action is not for you");
    return;
  }

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "\u274C Admin only");
    return;
  }

  const session = getPurgeUserSession(user.telegram_id);
  if (!session) {
    await safeEditMessageText(
      ctx,
      "\u274C <b>Purge Session Expired</b>\n\n" +
        "Your purge session has expired. Use /purge_user to start a new one.",
      { parse_mode: "HTML" }
    );
    await safeAnswerCallback(ctx);
    return;
  }

  if (session.messageIds.length === 0) {
    await safeEditMessageText(
      ctx,
      "\u274C <b>Invalid Session</b>\n\n" +
        "No messages to delete. Use /purge_user to start a new session.",
      { parse_mode: "HTML" }
    );
    clearPurgeUserSession(user.telegram_id);
    await safeAnswerCallback(ctx);
    return;
  }

  try {
    await safeEditMessageText(
      ctx,
      "\u{1F504} <b>Purge in Progress...</b>\n\n" +
        `Deleting ${session.messageIds.length} messages from <b>${session.targetAlias}</b>.\n` +
        "Please wait...",
      { parse_mode: "HTML" }
    );

    // Soft-delete all messages
    const deleteResult = await query(
      `UPDATE messages
       SET is_deleted = TRUE, deleted_at = NOW(), deleted_by_user_id = $1
       WHERE id = ANY($2) AND (is_deleted IS NULL OR is_deleted = FALSE)
       RETURNING id`,
      [user.id, session.messageIds]
    );

    const deletedCount = deleteResult.rowCount || 0;

    if (deletedCount === 0) {
      await safeEditMessageText(
        ctx,
        "\u274C <b>No Messages Deleted</b>\n\n" +
          "All messages were already deleted by another action.",
        { parse_mode: "HTML" }
      );
      clearPurgeUserSession(user.telegram_id);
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
      await invalidateMessageMappings(session.messageIds);

      logger.info(`Invalidated caches for ${session.messageIds.length} purged user messages`);
    } catch (error) {
      logger.error("Failed to invalidate caches after user purge", { error });
    }

    // Queue the deletion job
    const { enqueueAdminOpsJob } = await import("../../../../queue");

    const jobResult = await enqueueAdminOpsJob({
      adminUserId: user.id,
      adminChatId: ctx.chat!.id,
      adminAlias: user.alias!,
      statusMessageId: ctx.callbackQuery?.message?.message_id,
      operation: "deleteMessage",
      data: {
        messageDbIds: session.messageIds,
        senderTelegramId: session.targetTelegramId,
        senderAlias: session.targetAlias,
        reason: `User purge: ${deletedCount} messages by admin ${user.alias}`,
      },
      createdAt: Date.now(),
    });

    if (!jobResult.success) {
      logger.error("Failed to enqueue user purge deletion job", { error: jobResult.error });
    }

    // Calculate time span
    const timeSpanMs = session.newestMessageAt.getTime() - session.oldestMessageAt.getTime();
    const timeSpanMinutes = Math.floor(timeSpanMs / 60000);
    const timeSpanHours = Math.floor(timeSpanMinutes / 60);
    const timeSpanDays = Math.floor(timeSpanHours / 24);

    let timeSpanStr = "";
    if (timeSpanDays > 0) {
      timeSpanStr = `${timeSpanDays} day(s)`;
    } else if (timeSpanHours > 0) {
      timeSpanStr = `${timeSpanHours} hour(s)`;
    } else {
      timeSpanStr = `${timeSpanMinutes} minute(s)`;
    }

    const expansionNote =
      session.messageIds.length > session.expandedFromCount
        ? `\n\u{26A0}\uFE0F Media groups expanded count from ${session.expandedFromCount} \u2192 ${session.messageIds.length}\n`
        : "";

    await safeEditMessageText(
      ctx,
      `\u2705 <b>User Purge Complete</b>\n\n` +
        `\u{1F464} <b>Target:</b> ${session.targetAlias}\n` +
        `\u{1F4CA} <b>Messages deleted:</b> ${deletedCount}\n` +
        formatTypeBreakdown(session.typeBreakdown) + "\n\n" +
        `\u{1F4C5} <b>Oldest:</b> ${session.oldestMessageAt.toLocaleString()}\n` +
        `\u{1F4C5} <b>Newest:</b> ${session.newestMessageAt.toLocaleString()}\n` +
        `\u{23F1}\uFE0F <b>Time span:</b> ${timeSpanStr}\n` +
        expansionNote + "\n" +
        "Messages have been marked as deleted.\n" +
        "They will be removed from all recipient chats in the background.",
      { parse_mode: "HTML" }
    );

    await auditAdminAction(
      user.alias!,
      "User Purge",
      `Deleted ${deletedCount} messages from ${session.targetAlias}`
    );

    logger.info(
      `Admin ${user.alias} (${user.id}) completed user purge: ${deletedCount} messages from ${session.targetAlias}`,
      {
        targetUserId: session.targetUserId,
        deletedCount,
        requestedCount: session.requestedCount,
      }
    );

    clearPurgeUserSession(user.telegram_id);
    await safeAnswerCallback(ctx, `\u2705 Purged ${deletedCount} messages`);
  } catch (error) {
    logger.error("Error executing user purge", { error, userId: user.id });
    await safeEditMessageText(
      ctx,
      "\u274C <b>Purge Failed</b>\n\n" +
        "An error occurred while purging messages.\n" +
        "Some messages may have been deleted.\n\n" +
        "Please check the logs for details.",
      { parse_mode: "HTML" }
    );
    clearPurgeUserSession(user.telegram_id);
    await safeAnswerCallback(ctx, "\u274C Error occurred");
  }
});

/**
 * Cancel purge user action
 * Callback: purge_user:cancel:{adminTelegramId}
 */
purgeUserCallbacks.callbackQuery(/^purge_user:cancel:(\d+)$/, async (ctx) => {
  const user = ctx.dbUser!;
  const targetAdminTelegramId = ctx.match[1];

  if (String(user.telegram_id) !== targetAdminTelegramId) {
    await safeAnswerCallback(ctx, "\u274C This action is not for you");
    return;
  }

  clearPurgeUserSession(user.telegram_id);

  await safeEditMessageText(
    ctx,
    "\u274C <b>User Purge Cancelled</b>\n\n" +
      "No messages were deleted.",
    { parse_mode: "HTML" }
  );

  logger.info(`Admin ${user.alias} (${user.id}) cancelled user purge session`);
  await safeAnswerCallback(ctx, "Purge cancelled");
});
