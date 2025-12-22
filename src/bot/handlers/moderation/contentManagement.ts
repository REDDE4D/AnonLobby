import { Composer } from "telegraf";
import { Message } from "telegraf/types";
import { BotContext } from "../../middleware/auth";
import {
  getUserByAlias,
  getUserById,
  findSimilarAliases,
} from "../../services/user";
import { escapeHtml } from "../../../utils/telegram";
import { logger } from "../../../utils/logger";
import {
  auditAdminAction,
  auditModAction,
  logCriticalError,
} from "../../../utils/auditLog";
import {
  createProgressBar,
  shouldUpdateProgress,
} from "../../../utils/progressBar";
import { isMod, isAdmin } from "./shared";

export const contentManagementHandler = new Composer<BotContext>();

/**
 * /flags command - View open content flags (mod only)
 */
contentManagementHandler.command("flags", async (ctx) => {
  if (!isMod(ctx)) {
    await ctx.reply(
      "❌ This command is only available to moderators and admins."
    );
    return;
  }

  try {
    const { getOpenFlags } = await import("../../services/flagService");
    const { getMessageById } = await import("../../services/mediaService");
    const { getUserById } = await import("../../services/user");

    const flags = await getOpenFlags();

    if (flags.length === 0) {
      await ctx.reply("✅ No open flags!");
      return;
    }

    let message = `🚩 <b>Open Flags</b> (${flags.length} total)\n\n`;

    for (const flag of flags.slice(0, 10)) {
      // Limit to 10 most recent
      const dbMessage = await getMessageById(flag.message_id);
      const flagger = await getUserById(flag.flagged_by_user_id);

      if (dbMessage) {
        const sender = await getUserById(dbMessage.sender_user_id);
        message +=
          `━━━━━━━━━━━━━━━━━━━━\n` +
          `<b>Flag #${flag.id}</b>\n` +
          `📝 Reason: ${escapeHtml(flag.reason || "No reason")}\n` +
          `👤 Flagged by: ${escapeHtml(flagger?.alias || "Unknown")}\n` +
          `📤 From: ${escapeHtml(sender?.alias || "Unknown")}\n` +
          `📊 Type: ${dbMessage.type}\n` +
          `📅 ${new Date(flag.created_at).toLocaleDateString()}\n\n`;
      } else {
        message +=
          `━━━━━━━━━━━━━━━━━━━━\n` +
          `<b>Flag #${flag.id}</b>\n` +
          `❌ Message not found\n\n`;
      }
    }

    if (flags.length > 10) {
      message += `\n... and ${flags.length - 10} more flags`;
    }

    await ctx.reply(message, { parse_mode: "HTML" });
  } catch (error) {
    logger.error("Error retrieving flags", { error });
    await ctx.reply("❌ An error occurred while retrieving flags.");
  }
});

/**
 * /delete command - Delete a message from the lobby (admin only)
 */
contentManagementHandler.command("delete", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply("❌ This command is only available to admins.");
    return;
  }

  const user = ctx.dbUser!;
  let senderAlias = "Unknown";
  let reason = "Unknown";

  // Check if user is replying to a message
  const replyMsg = ctx.message && "reply_to_message" in ctx.message ? ctx.message.reply_to_message : undefined;
  if (!replyMsg) {
    await ctx.reply(
      "❓ <b>Delete Message</b>\n\n" +
        "Reply to a message you want to delete, then use:\n\n" +
        "<code>/delete [optional reason]</code>\n\n" +
        "This will:\n" +
        "• Mark the message as deleted in the database\n" +
        "• Attempt to delete it from all users' chats\n\n" +
        "Note: Messages older than 48 hours cannot be deleted from Telegram.",
      { parse_mode: "HTML" }
    );
    return;
  }

  // Get the database message ID from the mapping
  const { getOriginalMessageId } = await import(
    "../../middleware/relay/messageMapper"
  );

  // getOriginalMessageId now queries database as fallback
  logger.info(`[DELETE] Looking up message mapping: adminTelegramId=${user.telegram_id}, adminUserId=${user.id}, replyMessageId=${replyMsg.message_id}, adminAlias=${user.alias}`);

  const dbMessageId = await getOriginalMessageId(
    user.telegram_id,
    replyMsg.message_id,
    user.id
  );

  if (!dbMessageId) {
    logger.warn(`[DELETE] Message mapping NOT FOUND: adminTelegramId=${user.telegram_id}, adminUserId=${user.id}, replyMessageId=${replyMsg.message_id}`);
    await ctx.reply(
      "❌ <b>Cannot Delete This Message</b>\n\n" +
        "This may happen if:\n" +
        "• The message is too old (mappings expire after some time)\n" +
        "• The message was not sent through the lobby\n" +
        "• The bot was restarted and lost cached mappings\n\n" +
        "Only recent lobby messages can be deleted.",
      { parse_mode: "HTML" }
    );
    return;
  }

  logger.info("Found message mapping for delete", {
    dbMessageId,
    adminUserId: user.id
  });

  try {
    const { deleteMessage, getMessageById, getMessagesByMediaGroup, deleteMediaGroup } = await import(
      "../../services/mediaService"
    );
    const { getUserById } = await import("../../services/user");
    const { queryMany } = await import("../../../db");

    // Get the message details
    const message = await getMessageById(dbMessageId);
    if (!message) {
      await ctx.reply("❌ Message not found in database.");
      return;
    }

    // Get all message IDs to delete (including media group if applicable)
    let messageIdsToDelete: number[] = [];
    if (message.media_group_id) {
      const groupMessages = await getMessagesByMediaGroup(
        message.media_group_id
      );
      messageIdsToDelete = groupMessages.map((m) => m.id);
    } else {
      messageIdsToDelete = [dbMessageId];
    }

    // Get all relayed messages for deletion
    const relayedMessages = await queryMany<{
      recipient_user_id: number;
      telegram_id: number;
      telegram_message_id: number;
    }>(
      `SELECT rm.recipient_user_id, u.telegram_id, rm.telegram_message_id
       FROM relayed_messages rm
       JOIN users u ON u.id = rm.recipient_user_id
       WHERE rm.message_id = ANY($1)`,
      [messageIdsToDelete]
    );

    // Mark messages as deleted in database
    let deletedCount = 0;

    if (message.media_group_id) {
      deletedCount = await deleteMediaGroup(message.media_group_id, user.id);
    } else {
      const success = await deleteMessage(dbMessageId, user.id);
      deletedCount = success ? 1 : 0;
    }

    if (deletedCount === 0) {
      await ctx.reply("❌ Failed to mark message as deleted.");
      return;
    }

    // Get sender info
    const sender = await getUserById(message.sender_user_id);
    senderAlias = sender?.alias || "Unknown";

    // Try to delete from sender's chat with retry logic
    // Note: Messages older than 48h cannot be deleted by Telegram API
    const { deleteMessageWithRetry } = await import("../../../utils/telegram");
    const senderDeleteResult = await deleteMessageWithRetry(
      ctx.telegram,
      sender!.telegram_id,
      message.original_message_id
    );

    if (senderDeleteResult.success) {
      logger.info(
        `Deleted message ${message.original_message_id} from sender ${
          sender!.telegram_id
        }`
      );
    } else {
      const reason = senderDeleteResult.isPermanent
        ? "message too old or already deleted"
        : "temporary error";
      logger.warn(
        `Could not delete message ${message.original_message_id} from sender: ${reason}`,
        { error: senderDeleteResult.error }
      );
    }

    // Delete all relayed messages from recipients' chats
    let successfulDeletions = 0;
    let failedDeletions = 0;

    // Send progress update if deleting from many users
    let statusUpdateMsg = null;
    if (relayedMessages.length > 10) {
      statusUpdateMsg = await ctx.reply(
        `🗑️ <b>Deleting Message...</b>\n\n` +
          `Removing message from ${relayedMessages.length} users' chats...\n` +
          `This may take a moment.`,
        { parse_mode: "HTML" }
      );
    }

    let lastUpdate = 0;
    const startTime = Date.now();
    const totalDeletions = relayedMessages.length;

    for (const relayed of relayedMessages) {
      const deleteResult = await deleteMessageWithRetry(
        ctx.telegram,
        relayed.telegram_id,
        relayed.telegram_message_id
      );

      if (deleteResult.success) {
        successfulDeletions++;
        logger.info(
          `Deleted relayed message ${relayed.telegram_message_id} from user ${relayed.telegram_id}`
        );
      } else {
        failedDeletions++;
        const reason = deleteResult.isPermanent
          ? "permanent error (too old or not found)"
          : "temporary error after retries";
        logger.warn(
          `Could not delete relayed message ${relayed.telegram_message_id} from user ${relayed.telegram_id}: ${reason}`,
          { error: deleteResult.error }
        );
      }

      // Update progress if we have a status message
      const processed = successfulDeletions + failedDeletions;
      if (statusUpdateMsg && shouldUpdateProgress(processed, totalDeletions, lastUpdate)) {
        lastUpdate = processed;
        try {
          const progressBar = createProgressBar(
            processed,
            totalDeletions,
            20,
            true,
            startTime
          );

          await ctx.telegram.editMessageText(
            ctx.chat!.id,
            statusUpdateMsg.message_id,
            undefined,
            `🗑️ <b>Deleting Message...</b>\n\n` +
              `${progressBar}\n\n` +
              `📊 <b>Progress:</b>\n` +
              `  ✓ Deleted: ${successfulDeletions}\n` +
              `  ✗ Failed: ${failedDeletions}`,
            { parse_mode: "HTML" }
          );
        } catch (error) {
          // Ignore edit errors
        }
      }
    }

    // Delete the status message if it exists
    if (statusUpdateMsg) {
      try {
        await ctx.telegram.deleteMessage(ctx.chat!.id, statusUpdateMsg.message_id);
      } catch (error) {
        // Ignore delete errors
      }
    }

    // Extract reason from command
    const messageText = (ctx.message as Message.TextMessage).text || "";
    reason = messageText.replace("/delete", "").trim() || "Deleted by admin";

    await ctx.reply(
      `✅ <b>Message Deleted</b>\n\n` +
        `📤 From: ${senderAlias}\n` +
        `📊 Type: ${message.type}\n` +
        `🔢 Messages marked as deleted: ${deletedCount}\n` +
        `🗑️ Deleted from recipients: ${successfulDeletions}/${relayedMessages.length}\n` +
        `📝 Reason: ${reason}\n\n` +
        `<i>Note: ${
          failedDeletions > 0
            ? `${failedDeletions} message(s) could not be deleted (likely older than 48 hours or already deleted)`
            : "All messages successfully deleted from users' chats"
        }</i>`,
      { parse_mode: "HTML" }
    );

    // Log the action
    await auditModAction(
      user.alias!,
      senderAlias,
      "Message Deleted",
      `${reason} (${deletedCount} message${deletedCount > 1 ? "s" : ""})`
    );

    logger.info(
      `Admin ${user.id} (${user.alias}) deleted message(s) ${dbMessageId} from ${senderAlias}`,
      { reason, deletedCount }
    );
  } catch (error) {
    logger.error("Error deleting message", { error, userId: user.id });
    await logCriticalError(`Failed to delete message from ${senderAlias}`, {
      admin: user.alias,
      senderAlias,
      error: error instanceof Error ? error.message : String(error),
    }).catch(() => {});
    await ctx.reply("❌ An error occurred while deleting the message.");
  }
});

/**
 * /msglink command - Generate a message link for a specific user (admin only)
 */
contentManagementHandler.command("msglink", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply("❌ This command is only available to admins.");
    return;
  }

  const user = ctx.dbUser!;

  // Check if user is replying to a message
  const replyMsg = ctx.message && "reply_to_message" in ctx.message ? ctx.message.reply_to_message : undefined;
  if (!replyMsg) {
    await ctx.reply(
      "❓ <b>Generate Message Link</b>\n\n" +
        "Reply to a message and use:\n\n" +
        "<code>/msglink &lt;user alias&gt;</code>\n\n" +
        "This will generate a deep link to that specific message for the specified user.\n\n" +
        "Example:\n" +
        "1. Reply to a message\n" +
        "2. Type: <code>/msglink JohnDoe</code>\n" +
        "3. Share the link with JohnDoe",
      { parse_mode: "HTML" }
    );
    return;
  }

  // Get target user alias from command
  const parts = ctx.message.text.split(" ");
  if (parts.length < 2) {
    await ctx.reply(
      "❌ Please specify the user alias.\n\n" +
        "Usage: <code>/msglink &lt;user alias&gt;</code>",
      { parse_mode: "HTML" }
    );
    return;
  }

  const targetAlias = parts.slice(1).join(" ");

  // Get target user
  const targetUser = await getUserByAlias(targetAlias);
  if (!targetUser) {
    const suggestions = await findSimilarAliases(targetAlias);
    let message = `❌ User with alias "${escapeHtml(targetAlias)}" not found.`;

    if (suggestions.length > 0) {
      message += `\n\n<b>Did you mean:</b>\n`;
      suggestions.forEach((alias) => {
        message += `• ${escapeHtml(alias)}\n`;
      });
    }

    await ctx.reply(message, { parse_mode: "HTML" });
    return;
  }

  // Get the database message ID from the mapping
  const { getOriginalMessageId } = await import(
    "../../middleware/relay/messageMapper"
  );

  // getOriginalMessageId now queries database as fallback
  const dbMessageId = await getOriginalMessageId(
    user.telegram_id,
    replyMsg.message_id,
    user.id
  );

  if (!dbMessageId) {
    await ctx.reply("❌ Cannot find this message (too old or not from lobby).");
    return;
  }

  try {
    // Get the relayed message ID for the target user
    const { getRelayedMessageId } = await import(
      "../../middleware/relay/messageMapper"
    );
    const relayedMessageId = await getRelayedMessageId(
      dbMessageId,
      targetUser.id
    );

    if (!relayedMessageId) {
      await ctx.reply(
        `❌ This message was not relayed to ${escapeHtml(
          targetAlias
        )} (they may have been blocked or the message was deleted).`
      );
      return;
    }

    // Get message info
    const { getMessageById } = await import("../../services/mediaService");
    const message = await getMessageById(dbMessageId);

    if (!message) {
      await ctx.reply("❌ Message not found in database.");
      return;
    }

    const sender = await getUserById(message.sender_user_id);
    const senderAlias = sender?.alias || "Unknown";

    // Create a deep link with encoded parameters
    // Format: base64(messageId:userId)
    const linkData = `${dbMessageId}:${targetUser.id}`;
    const encodedData = Buffer.from(linkData).toString("base64url");
    const botUsername = (await ctx.telegram.getMe()).username;
    const deepLink = `https://t.me/${botUsername}?start=msg_${encodedData}`;

    await ctx.reply(
      `🔗 <b>Message Link Generated</b>\n\n` +
        `👤 For user: ${escapeHtml(targetAlias)}\n` +
        `📤 From: ${escapeHtml(senderAlias)}\n` +
        `📊 Type: ${message.type}\n` +
        `📅 Sent: ${new Date(message.created_at).toLocaleString()}\n\n` +
        `<b>Deep Link:</b>\n` +
        `<code>${deepLink}</code>\n\n` +
        `<b>How to use:</b>\n` +
        `Send this link to ${escapeHtml(
          targetAlias
        )}. When they click it, the bot will forward/quote the message to them.\n\n` +
        `<i>💡 Tip: The link only works for the specific user and will show the message in context.</i>`,
      { parse_mode: "HTML" }
    );

    await auditAdminAction(
      user.alias!,
      `Message Link Generated`,
      `For ${targetAlias}, Message ID: ${dbMessageId}, Link: ${deepLink}`
    );

    logger.info(
      `Admin ${user.alias} generated message link for ${targetAlias}`,
      {
        dbMessageId,
        relayedMessageId,
        targetUserId: targetUser.id,
        deepLink,
      }
    );
  } catch (error) {
    logger.error("Error generating message link", { error, userId: user.id });
    await logCriticalError(
      `Failed to generate message link for ${targetAlias}`,
      {
        admin: user.alias,
        targetAlias,
        error: error instanceof Error ? error.message : String(error),
      }
    ).catch(() => {});
    await ctx.reply("❌ An error occurred while generating the message link.");
  }
});
