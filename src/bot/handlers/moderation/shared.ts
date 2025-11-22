import { Telegram } from "telegraf";
import { Message } from "telegraf/types";
import { BotContext } from "../../middleware/auth";
import {
  getUserByAlias,
  getUserById,
  getAllUsers,
} from "../../services/user";
import { sendMessageRateLimited } from "../../services/rateLimit";
import { logger } from "../../../utils/logger";
import {
  createProgressBar,
  createCompletionStatus,
  shouldUpdateProgress,
} from "../../../utils/progressBar";

/**
 * Send a moderation notification to all lobby members
 */
export async function sendLobbyNotification(
  telegram: Telegram,
  message: string,
  ctx?: BotContext,
  statusMessage?: { chat_id: number; message_id: number }
): Promise<void> {
  try {
    const allUsers = await getAllUsers();
    const activeUsers = allUsers.filter((u) => u.alias && !u.is_banned);

    let sentCount = 0;
    let failedCount = 0;
    let lastUpdate = 0;
    const startTime = Date.now();

    for (const recipient of activeUsers) {
      try {
        await sendMessageRateLimited(telegram, recipient.telegram_id, message, {
          parse_mode: "HTML",
        });
        sentCount++;
      } catch (error) {
        logger.error("Failed to send lobby notification", {
          error,
          recipientId: recipient.id,
        });
        failedCount++;
      }

      const totalProcessed = sentCount + failedCount;

      // Update progress with visual progress bar
      if (
        ctx &&
        statusMessage &&
        shouldUpdateProgress(totalProcessed, activeUsers.length, lastUpdate)
      ) {
        lastUpdate = totalProcessed;
        try {
          const progressBar = createProgressBar(
            totalProcessed,
            activeUsers.length,
            15,
            true,
            startTime
          );

          await telegram.editMessageText(
            statusMessage.chat_id,
            statusMessage.message_id,
            undefined,
            `📢 <b>Sending Notification to All Users...</b>\n\n${progressBar}`,
            { parse_mode: "HTML" }
          );
        } catch (error) {
          // Ignore edit errors (message might be too old)
        }
      }
    }

    // Send final completion status
    if (ctx && statusMessage) {
      try {
        const completionStatus = createCompletionStatus(
          sentCount,
          failedCount,
          activeUsers.length
        );
        const duration = Math.round((Date.now() - startTime) / 1000);

        await telegram.editMessageText(
          statusMessage.chat_id,
          statusMessage.message_id,
          undefined,
          `📢 <b>Notification Sent</b>\n\n${completionStatus}\nCompleted in ${duration}s`,
          { parse_mode: "HTML" }
        );
      } catch (error) {
        // Ignore edit errors
      }
    }
  } catch (error) {
    logger.error("Failed to send lobby notifications", { error });
  }
}

/**
 * Check if user is mod or admin
 */
export function isMod(ctx: BotContext): boolean {
  return ctx.dbUser?.role === "mod" || ctx.dbUser?.role === "admin";
}

/**
 * Check if user is admin
 */
export function isAdmin(ctx: BotContext): boolean {
  return ctx.dbUser?.role === "admin";
}

/**
 * Helper function to extract alias and remaining args from command
 * Tries to match the longest possible alias from the database
 */
export async function extractAliasAndArgs(parts: string[]): Promise<{
  alias: string | null;
  remainingArgs: string[];
  searchedAlias?: string;
}> {
  // Try matching from longest to shortest (greedy matching)
  for (let i = parts.length; i >= 1; i--) {
    const potentialAlias = parts.slice(0, i).join(" ");
    const user = await getUserByAlias(potentialAlias);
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
 */
export async function getAliasFromReply(ctx: BotContext): Promise<string | null> {
  const user = ctx.dbUser!;
  const replyMsg = (ctx.message as Message.TextMessage).reply_to_message;

  if (!replyMsg) {
    return null;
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
    logger.debug("Could not find message mapping for reply", {
      recipientTelegramId: user.telegram_id,
      replyToMessageId: replyMsg.message_id,
    });
    return null;
  }

  // Get the original message and sender
  const { getMessageById } = await import("../../services/mediaService");
  const originalMessage = await getMessageById(dbMessageId);

  if (!originalMessage) {
    logger.debug("Could not find original message", {
      dbMessageId,
    });
    return null;
  }

  const sender = await getUserById(originalMessage.sender_user_id);

  if (!sender?.alias) {
    logger.debug("Could not find sender or sender has no alias", {
      senderUserId: originalMessage.sender_user_id,
    });
    return null;
  }

  logger.debug("Successfully extracted alias from reply", {
    alias: sender.alias,
    dbMessageId,
    senderUserId: sender.id,
  });

  return sender.alias;
}
