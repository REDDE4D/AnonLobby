// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { BotContext } from "../../middleware/auth";
import {
  getUserByAlias,
  getUserById,
} from "../../services/user";
import { logger } from "../../../utils/logger";
import { escapeHtml } from "../../../utils/telegram";
import {
  parseRelayedMessageHeader,
  stripRoleSuffix,
} from "../../../utils/messageFormatting";
import {
  hasPermission,
  hasAnyPermission,
} from "../../services/roleService";

/**
 * Send a moderation notification to all lobby members (queued)
 * Uses the job queue system for efficient background processing
 */
export async function sendLobbyNotification(
  message: string,
  moderatorUserId: number,
  moderatorAlias: string
): Promise<void> {
  try {
    const { enqueueAdminOpsJob } = await import("../../../queue");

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

    logger.info(`[LOBBY_NOTIFICATION] Enqueued lobby notification job from ${moderatorAlias}`);
  } catch (error) {
    logger.error("Failed to enqueue lobby notification job", { error });
    throw error;
  }
}

/**
 * Check if user has moderation permissions
 */
export function isMod(ctx: BotContext): boolean {
  if (!ctx.dbUser) return false;
  return hasAnyPermission(ctx.dbUser, [
    "warn_users",
    "kick_users",
    "ban_users",
    "mute_users",
  ]);
}

/**
 * Check if user has admin permissions
 */
export function isAdmin(ctx: BotContext): boolean {
  if (!ctx.dbUser) return false;
  return hasPermission(ctx.dbUser, "manage_settings");
}

/**
 * Check if user is owner (the initial admin configured in env)
 */
export function isOwner(ctx: BotContext): boolean {
  if (!ctx.dbUser) return false;
  const { config } = require("../../../utils/config");
  return (
    hasPermission(ctx.dbUser, "manage_roles") &&
    config.initialAdminTelegramId &&
    ctx.dbUser.telegram_id === config.initialAdminTelegramId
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
): Promise<{ alias: string | null; errorMessage?: string; originalMessage?: any }> {
  const user = ctx.dbUser!;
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
    logger.debug('[MODERATION] Ignoring reply to forum topic service message');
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

  // getOriginalMessageId checks Redis cache first (populated optimistically), then LRU, then DB.
  // Retry with backoff to handle race conditions with async mapping persistence.
  const retryDelays = [200, 500, 1000];
  let dbMessageId: number | undefined;

  for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
    dbMessageId = await getOriginalMessageId(
      user.telegram_id,
      replyMsg.message_id,
      user.id
    );

    if (dbMessageId) {
      if (attempt > 0) {
        logger.info(`[MODERATION] Found mapping after ${attempt} retries`);
      }
      break;
    }

    if (attempt < retryDelays.length) {
      logger.debug(`[MODERATION] Lookup retry ${attempt + 1}/${retryDelays.length}, waiting ${retryDelays[attempt]}ms...`);
      await new Promise((resolve) => setTimeout(resolve, retryDelays[attempt]));
    }
  }

  logger.info(`[MODERATION] getOriginalMessageId returned: ${dbMessageId || 'undefined'}`);

  if (!dbMessageId) {
    logger.warn(`[MODERATION] Message mapping NOT FOUND after ${retryDelays.length} retries`, {
      recipientTelegramId: user.telegram_id,
      replyToMessageId: replyMsg.message_id,
    });

    // FALLBACK: Try to extract alias from the relayed message header
    const replyText = ("text" in replyMsg ? replyMsg.text : undefined)
      || ("caption" in replyMsg ? replyMsg.caption : undefined)
      || "";

    if (replyText) {
      const parsed = parseRelayedMessageHeader(replyText);

      if (parsed.alias && parsed.alias !== "Unknown") {
        // Strip role suffix (e.g., "Alice | [VIP]" -> "Alice")
        const cleanAlias = stripRoleSuffix(parsed.alias);

        const headerUser = await getUserByAlias(cleanAlias);
        if (headerUser?.alias) {
          logger.info(`[MODERATION] Resolved user from message header fallback`, {
            parsedAlias: parsed.alias,
            cleanAlias,
            resolvedAlias: headerUser.alias,
          });
          return { alias: headerUser.alias };
        }

        // If stripped version didn't work, try the unstripped version
        if (cleanAlias !== parsed.alias) {
          const unstrippedUser = await getUserByAlias(parsed.alias);
          if (unstrippedUser?.alias) {
            logger.info(`[MODERATION] Resolved user from unstripped header alias`, {
              parsedAlias: parsed.alias,
              resolvedAlias: unstrippedUser.alias,
            });
            return { alias: unstrippedUser.alias };
          }
        }

        logger.warn(`[MODERATION] Header parsed alias "${cleanAlias}" but user not found in DB`);
        return {
          alias: null,
          errorMessage:
            `❌ Cannot identify the user from this message.\n\n` +
            `Parsed alias "<b>${escapeHtml(cleanAlias)}</b>" from the message header, ` +
            `but no matching user was found.\n\n` +
            `The user may have changed their alias or been removed.\n\n` +
            `Please use the command with the user's current alias instead:\n` +
            `<code>/command &lt;alias&gt; [reason]</code>`,
        };
      }
    }

    return {
      alias: null,
      errorMessage:
        "❌ Cannot identify the user from this message.\n\n" +
        "This may happen if:\n" +
        "• The message is too old (mappings expire after 24 hours in cache)\n" +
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

  return { alias: sender.alias, originalMessage };
}
