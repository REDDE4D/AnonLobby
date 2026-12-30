// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Purge Session Text Input Handler
 *
 * Handles "start" and "end" text inputs for the multi-step purge workflow.
 * Admin replies "start" to the oldest message and "end" to the newest message
 * to define a range of messages to delete.
 */

import { InlineKeyboard } from "grammy";
import { BotContext } from "../../middleware/auth";
import { logger } from "../../../utils/logger";
import {
  getPurgeSession,
  updatePurgeSession,
  clearPurgeSession,
  isPurgeSessionExpired,
  PurgeSession,
} from "../callbacks/shared/utilities";
import { getOriginalMessageId } from "../../middleware/relay/messageMapper";
import { getMessageById } from "../../services/mediaService";
import { queryMany } from "../../../db";

/**
 * Handle purge session text input ("start" or "end" replies)
 * Returns true if handled, false if not a purge session input
 */
export async function handlePurgeSession(
  ctx: BotContext,
  user: any
): Promise<boolean> {
  const session = getPurgeSession(user.telegram_id);
  if (!session) {
    return false;
  }

  // Check if session expired
  if (isPurgeSessionExpired(session)) {
    clearPurgeSession(user.telegram_id);
    await ctx.reply(
      "⏰ <b>Purge session expired</b>\n\n" +
        "Your purge session timed out after 10 minutes.\n" +
        "Use /purge to start a new session.",
      { parse_mode: "HTML" }
    );
    return true;
  }

  // Check if this is a text message
  if (!ctx.message || !("text" in ctx.message)) {
    return false;
  }

  const text = ctx.message.text!.trim().toLowerCase();

  // Only handle "start" or "end" keywords
  if (text !== "start" && text !== "end") {
    return false;
  }

  // Must be a reply to a message
  const replyMsg =
    ctx.message && "reply_to_message" in ctx.message
      ? ctx.message.reply_to_message
      : undefined;

  if (!replyMsg) {
    await ctx.reply(
      `❌ You need to <b>reply</b> to a message with "${text}".\n\n` +
        "Reply to the message you want to mark as the " +
        (text === "start" ? "oldest (start)" : "newest (end)") +
        " point of the range.",
      { parse_mode: "HTML" }
    );
    return true;
  }

  try {
    // Get the database message ID from the relayed message
    const retryDelays = [200, 500, 1000, 2000];
    let dbMessageId: number | undefined;

    for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
      dbMessageId = await getOriginalMessageId(
        user.telegram_id,
        replyMsg.message_id,
        user.id
      );

      if (dbMessageId) {
        break;
      }

      if (attempt < retryDelays.length) {
        await new Promise((resolve) =>
          setTimeout(resolve, retryDelays[attempt])
        );
      }
    }

    if (!dbMessageId) {
      await ctx.reply(
        "❌ <b>Cannot find this message</b>\n\n" +
          "This may happen if:\n" +
          "• The message is too old (mappings expire after some time)\n" +
          "• The message was not sent through the lobby\n" +
          "• The message was already deleted\n\n" +
          "Try selecting a different message.",
        { parse_mode: "HTML" }
      );
      return true;
    }

    // Get message details from database
    const message = await getMessageById(dbMessageId);
    if (!message) {
      await ctx.reply("❌ Message not found in database. Try another message.");
      return true;
    }

    if (message.is_deleted) {
      await ctx.reply(
        "❌ This message has already been deleted. Try selecting a different message."
      );
      return true;
    }

    const messageCreatedAt = new Date(message.created_at);

    if (text === "start") {
      // Update session with start point
      updatePurgeSession(user.telegram_id, {
        startMessageDbId: dbMessageId,
        startMessageCreatedAt: messageCreatedAt,
      });

      const updatedSession = getPurgeSession(user.telegram_id);

      if (updatedSession?.endMessageDbId) {
        // Both start and end are set, show confirmation
        await showPurgeConfirmation(ctx, user, updatedSession);
      } else {
        await ctx.reply(
          `✅ <b>Start point set!</b>\n\n` +
            `📅 Message from: ${messageCreatedAt.toLocaleString()}\n\n` +
            `Now reply <code>end</code> to the <b>newest</b> message you want to delete.`,
          { parse_mode: "HTML" }
        );
      }
    } else {
      // text === "end"
      // Update session with end point
      updatePurgeSession(user.telegram_id, {
        endMessageDbId: dbMessageId,
        endMessageCreatedAt: messageCreatedAt,
      });

      const updatedSession = getPurgeSession(user.telegram_id);

      if (updatedSession?.startMessageDbId) {
        // Both start and end are set, show confirmation
        await showPurgeConfirmation(ctx, user, updatedSession);
      } else {
        await ctx.reply(
          `✅ <b>End point set!</b>\n\n` +
            `📅 Message from: ${messageCreatedAt.toLocaleString()}\n\n` +
            `Now reply <code>start</code> to the <b>oldest</b> message you want to delete.`,
          { parse_mode: "HTML" }
        );
      }
    }

    return true;
  } catch (error) {
    logger.error("Error handling purge session input", {
      error,
      userId: user.id,
      text,
    });
    await ctx.reply("❌ An error occurred. Please try again.");
    return true;
  }
}

/**
 * Show purge confirmation with message count
 */
async function showPurgeConfirmation(
  ctx: BotContext,
  user: any,
  session: PurgeSession
): Promise<void> {
  if (
    !session.startMessageCreatedAt ||
    !session.endMessageCreatedAt ||
    !session.startMessageDbId ||
    !session.endMessageDbId
  ) {
    await ctx.reply("❌ Session incomplete. Please try again with /purge.");
    clearPurgeSession(user.telegram_id);
    return;
  }

  let startTime = session.startMessageCreatedAt;
  let endTime = session.endMessageCreatedAt;
  let startId = session.startMessageDbId;
  let endId = session.endMessageDbId;
  let swapped = false;

  // Auto-swap if start is after end
  if (startTime > endTime) {
    [startTime, endTime] = [endTime, startTime];
    [startId, endId] = [endId, startId];
    swapped = true;

    // Update session with swapped values
    updatePurgeSession(user.telegram_id, {
      startMessageCreatedAt: startTime,
      endMessageCreatedAt: endTime,
      startMessageDbId: startId,
      endMessageDbId: endId,
    });
  }

  try {
    // Count messages in range using database timestamps directly to avoid precision loss
    // We use the actual message IDs to get exact timestamps from the database

    const messagesInRange = await queryMany<{ id: number; media_group_id: string | null }>(
      `SELECT id, media_group_id FROM messages
       WHERE created_at >= (SELECT created_at FROM messages WHERE id = $1)
         AND created_at <= (SELECT created_at FROM messages WHERE id = $2)
         AND (is_deleted IS NULL OR is_deleted = FALSE)
       ORDER BY created_at ASC`,
      [startId, endId]
    );

    if (messagesInRange.length === 0) {
      await ctx.reply(
        "❌ <b>No messages found in range</b>\n\n" +
          "There are no messages between the selected start and end points.\n" +
          "They may have already been deleted.\n\n" +
          "Session cancelled.",
        { parse_mode: "HTML" }
      );
      clearPurgeSession(user.telegram_id);
      return;
    }

    // Check for media groups that would be expanded
    const mediaGroupIds = new Set(
      messagesInRange
        .filter((m) => m.media_group_id)
        .map((m) => m.media_group_id!)
    );

    let expandedCount = messagesInRange.length;
    let expansionWarning = "";

    if (mediaGroupIds.size > 0) {
      // Get all messages in overlapping media groups
      const expandedMessages = await queryMany<{ id: number }>(
        `SELECT id FROM messages
         WHERE media_group_id = ANY($1)
           AND (is_deleted IS NULL OR is_deleted = FALSE)`,
        [Array.from(mediaGroupIds)]
      );

      if (expandedMessages.length > messagesInRange.length) {
        expandedCount = expandedMessages.length;
        expansionWarning =
          `\n\n⚠️ Range includes ${mediaGroupIds.size} media group(s) (albums).\n` +
          `Total messages including full albums: <b>${expandedCount}</b>`;
      }
    }

    // Calculate time span
    const timeSpanMs = endTime.getTime() - startTime.getTime();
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

    // Save status message ID for later updates
    const statusMsg = await ctx.reply(
      `⚠️ <b>Confirm Purge</b>\n\n` +
        (swapped ? `<i>Note: Start and end were swapped (start was newer than end)</i>\n\n` : "") +
        `📊 <b>Messages to delete:</b> ${expandedCount}\n` +
        `📅 <b>From:</b> ${startTime.toLocaleString()}\n` +
        `📅 <b>To:</b> ${endTime.toLocaleString()}\n` +
        `⏱️ <b>Time span:</b> ${timeSpanStr}` +
        expansionWarning +
        `\n\n` +
        `This will remove these messages from <b>ALL</b> recipients.\n` +
        `<b>This action cannot be undone.</b>`,
      {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard()
          .text("✅ Confirm Purge", `purge:confirm:${user.telegram_id}`)
          .text("❌ Cancel", `purge:cancel:${user.telegram_id}`),
      }
    );

    // Store status message ID in session
    updatePurgeSession(user.telegram_id, {
      statusMessageId: statusMsg.message_id,
    });

    logger.info(
      `Purge confirmation shown to admin ${user.alias} (${user.id}): ${expandedCount} messages`,
      {
        startTime: startTime.toISOString(),
        endTime: endTime.toISOString(),
        messageCount: expandedCount,
      }
    );
  } catch (error) {
    logger.error("Error showing purge confirmation", { error, userId: user.id });
    await ctx.reply("❌ An error occurred while counting messages. Please try again.");
    clearPurgeSession(user.telegram_id);
  }
}
