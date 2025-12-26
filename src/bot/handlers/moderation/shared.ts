import { Telegram } from "telegraf";
import { BotContext } from "../../middleware/auth";
import {
  getUserByAlias,
  getUserById,
} from "../../services/user";
import { logger } from "../../../utils/logger";

/**
 * Send a moderation notification to all lobby members (queued)
 *
 * This function now enqueues the notification for background processing
 * instead of blocking the main bot process. The worker will handle
 * sending to all users and will notify the admin when complete.
 */
export async function sendLobbyNotification(
  telegram: Telegram,
  message: string,
  ctx?: BotContext,
  statusMessage?: { chat_id: number; message_id: number }
): Promise<void> {
  try {
    // Enqueue the lobby notification job
    const { enqueueAdminOpsJob } = await import("../../../queue");

    const result = await enqueueAdminOpsJob({
      adminUserId: ctx?.dbUser?.id || 0,
      adminChatId: ctx?.chat?.id || 0,
      adminAlias: ctx?.dbUser?.alias || "System",
      operation: "lobbyNotification",
      data: {
        lobbyMessage: message,
      },
      createdAt: Date.now(),
    });

    if (!result.success) {
      throw new Error(result.error || "Failed to enqueue job");
    }

    // Send immediate confirmation to admin
    if (ctx && statusMessage) {
      try {
        await telegram.editMessageText(
          statusMessage.chat_id,
          statusMessage.message_id,
          undefined,
          `✅ <b>Lobby Notification - Job Queued</b>\n\n` +
            `The notification has been queued for delivery to all active users.\n\n` +
            `Job ID: <code>${result.jobId}</code>\n\n` +
            `You'll receive a confirmation when the delivery is complete. The bot will remain responsive while this processes in the background.`,
          { parse_mode: "HTML" }
        );
      } catch (error) {
        // Ignore edit errors
      }
    }

    logger.info(`Lobby notification queued`, {
      jobId: result.jobId,
      adminUserId: ctx?.dbUser?.id,
    });
  } catch (error) {
    logger.error("Failed to enqueue lobby notification", { error });

    // Send error message to admin if possible
    if (ctx && statusMessage) {
      try {
        await telegram.editMessageText(
          statusMessage.chat_id,
          statusMessage.message_id,
          undefined,
          "❌ An error occurred while queueing the lobby notification. Check the logs for details.",
          { parse_mode: "HTML" }
        );
      } catch (editError) {
        // Ignore edit errors
      }
    }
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
 * Check if user is owner (the initial admin configured in env)
 */
export function isOwner(ctx: BotContext): boolean {
  const { config } = require("../../../utils/config");
  return (
    ctx.dbUser?.role === "admin" &&
    config.initialAdminTelegramId &&
    ctx.dbUser?.telegram_id === config.initialAdminTelegramId
  );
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
 * Returns both the alias and an optional error message for user feedback
 */
export async function getAliasFromReply(
  ctx: BotContext
): Promise<{ alias: string | null; errorMessage?: string }> {
  const user = ctx.dbUser!;
  const replyMsg = ctx.message && "reply_to_message" in ctx.message ? ctx.message.reply_to_message : undefined;

  if (!replyMsg) {
    return { alias: null };
  }

  // Get the database message ID from the mapping
  const { getOriginalMessageId } = await import(
    "../../middleware/relay/messageMapper"
  );

  // === DIAGNOSTIC LOGGING ===
  logger.info(`[MODERATION] === ATTEMPTING LOOKUP ===`, {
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

  // getOriginalMessageId now queries database as fallback
  const dbMessageId = await getOriginalMessageId(
    user.telegram_id,
    replyMsg.message_id,
    user.id
  );

  logger.info(`[MODERATION] getOriginalMessageId returned: ${dbMessageId || 'undefined'}`);

  if (!dbMessageId) {
    logger.debug("Could not find message mapping for reply", {
      recipientTelegramId: user.telegram_id,
      replyToMessageId: replyMsg.message_id,
    });
    return {
      alias: null,
      errorMessage:
        "❌ Cannot identify the user from this message.\n\n" +
        "This may happen if:\n" +
        "• The message is too old (mappings expire after some time)\n" +
        "• The message was not sent through the lobby\n" +
        "• The bot was restarted and lost cached mappings\n\n" +
        "Please use the command with the user's alias instead:\n" +
        "<code>/command &lt;alias&gt; [reason]</code>",
    };
  }

  // Get the original message and sender
  const { getMessageById } = await import("../../services/mediaService");
  const originalMessage = await getMessageById(dbMessageId);

  if (!originalMessage) {
    logger.warn("Could not find original message in database", {
      dbMessageId,
    });
    return {
      alias: null,
      errorMessage:
        "❌ This message is no longer in the database.\n\n" +
        "It may have been deleted or the database was cleaned.\n\n" +
        "Please use the command with the user's alias instead.",
    };
  }

  const sender = await getUserById(originalMessage.sender_user_id);

  if (!sender?.alias) {
    logger.warn("Could not find sender or sender has no alias", {
      senderUserId: originalMessage.sender_user_id,
    });
    return {
      alias: null,
      errorMessage:
        "❌ Cannot identify the user who sent this message.\n\n" +
        "The user may have been deleted or has no alias set.\n\n" +
        "Please use the command with the user's alias instead.",
    };
  }

  logger.debug("Successfully extracted alias from reply", {
    alias: sender.alias,
    dbMessageId,
    senderUserId: sender.id,
  });

  return { alias: sender.alias };
}
