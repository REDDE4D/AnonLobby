import { Composer } from "telegraf";
import { BotContext } from "../../middleware/auth";
import { getUserByAlias, getUserById } from "../../services/user";
import { config } from "../../../utils/config";
import { logger } from "../../../utils/logger";
import { toggleBlock } from "../../services/blockService";
import { checkCommandRateLimit } from "../../services/rateLimit";
import { escapeHtml } from "../../../utils/telegram";

export const socialCommands = new Composer<BotContext>();

/**
 * /block command
 */
socialCommands.command("block", async (ctx) => {
  const user = ctx.dbUser!;

  // Rate limit check
  const rateLimitCheck = checkCommandRateLimit(user.id, "block");
  if (!rateLimitCheck.allowed) {
    await ctx.reply(`⚠️ ${rateLimitCheck.reason}`);
    return;
  }

  if (!user.alias) {
    await ctx.reply("Please set your alias first with /start");
    return;
  }

  const args = ctx.message.text.split(" ").slice(1);

  // Check if this is a reply to a message
  let targetAlias: string | null = null;

  if (args.length === 0) {
    // Try to get alias from reply
    const message = ctx.message;
    if ("reply_to_message" in message && message.reply_to_message) {
      const replyMsg = message.reply_to_message;
      const { getOriginalMessageId } = await import(
        "../../middleware/relay/messageMapper"
      );

      // getOriginalMessageId now queries database as fallback
      const dbMessageId = await getOriginalMessageId(
        user.telegram_id,
        replyMsg.message_id,
        user.id
      );

      if (dbMessageId) {
        const { getMessageById } = await import("../../services/mediaService");
        const originalMessage = await getMessageById(dbMessageId);

        if (originalMessage) {
          const sender = await getUserById(originalMessage.sender_user_id);
          targetAlias = sender?.alias || null;
        }
      }
    }
  } else {
    targetAlias = args.join(" ");
  }

  if (!targetAlias) {
    await ctx.reply(
      "❓ <b>Block/Unblock User</b>\n\n" +
        "Usage: `/block <alias>` or reply to a message with `/block`\n\n" +
        "This will toggle blocking for the specified user.",
      { parse_mode: "HTML" }
    );
    return;
  }
  const targetUser = await getUserByAlias(targetAlias);

  if (!targetUser) {
    // Generic error message to prevent user enumeration
    // Don't show suggestions to regular users (security concern)
    await ctx.reply(
      `❌ User not found. Please check the alias and try again.`,
      { parse_mode: "HTML" }
    );
    return;
  }

  if (targetUser.id === user.id) {
    await ctx.reply("❌ You cannot block yourself.");
    return;
  }

  const nowBlocked = await toggleBlock(user.id, targetUser.id);

  if (nowBlocked) {
    await ctx.reply(
      `🚷 You have blocked ${escapeHtml(targetAlias)}. You will no longer see their messages.`
    );
  } else {
    await ctx.reply(`✅ You have unblocked ${escapeHtml(targetAlias)}.`);
  }
});

/**
 * /flag command - flag inappropriate content
 */
socialCommands.command("flag", async (ctx) => {
  const user = ctx.dbUser!;

  // Rate limit check
  const rateLimitCheck = checkCommandRateLimit(user.id, "flag");
  if (!rateLimitCheck.allowed) {
    await ctx.reply(`⚠️ ${rateLimitCheck.reason}`);
    return;
  }

  if (!user.alias) {
    await ctx.reply("Please set your alias first with /start");
    return;
  }

  // Check if user is replying to a message
  const message = ctx.message;
  if (!("reply_to_message" in message) || !message.reply_to_message) {
    await ctx.reply(
      "❓ <b>How to Flag Content</b>\n\n" +
        "Reply to a message you want to flag, then use:\n\n" +
        "<code>/flag [optional reason]</code>\n\n" +
        "Example:\n" +
        "1. Reply to the message\n" +
        "2. Type: <code>/flag spam</code>",
      { parse_mode: "HTML" }
    );
    return;
  }

  const replyMsg = message.reply_to_message;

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
    // Try to get more specific error information
    const { query } = await import("../../../db");

    // Check if there's ANY message with this telegram message ID (regardless of recipient)
    const result = await query<{ created_at: Date }>(
      `SELECT m.created_at
       FROM messages m
       JOIN relayed_messages rm ON m.id = rm.message_id
       WHERE rm.telegram_message_id = $1
       LIMIT 1`,
      [replyMsg.message_id]
    );

    if (result.rows.length === 0) {
      // Message not found at all - not from lobby
      await ctx.reply(
        "❌ <b>Cannot Flag Message</b>\n\n" +
          "This message is not from the lobby or could not be found.",
        { parse_mode: "HTML" }
      );
      return;
    }

    // Message exists, check if it's too old
    const messageAge = Date.now() - new Date(result.rows[0].created_at).getTime();
    const maxAge = 24 * 60 * 60 * 1000; // 24 hours

    if (messageAge > maxAge) {
      const hoursOld = Math.round(messageAge / (60 * 60 * 1000));
      await ctx.reply(
        "❌ <b>Cannot Flag Message</b>\n\n" +
          `This message is ${hoursOld} hours old. Only messages from the past 24 hours can be flagged.\n\n` +
          `If you have serious concerns about older content, please contact an administrator.`,
        { parse_mode: "HTML" }
      );
      return;
    }

    // Message exists and not too old, but mapping not found (shouldn't happen)
    await ctx.reply(
      "❌ <b>Cannot Flag Message</b>\n\n" +
        "Could not identify this message. Please try again or contact an administrator.",
      { parse_mode: "HTML" }
    );
    return;
  }

  // Extract reason from command (everything after "/flag ")
  const messageText = ctx.message.text;
  const reason = messageText.replace("/flag", "").trim() || undefined;

  try {
    const { createFlag, hasUserFlaggedMessage } = await import(
      "../../services/flagService"
    );

    // Check if user already flagged this message
    const alreadyFlagged = await hasUserFlaggedMessage(user.id, dbMessageId);
    if (alreadyFlagged) {
      await ctx.reply("⚠️ You have already flagged this message.");
      return;
    }

    // Create the flag
    const flag = await createFlag(user.id, dbMessageId, reason);

    // Send notification to admin group
    await sendFlagNotification(ctx, flag as any, dbMessageId, user.alias!, reason);

    await ctx.reply(
      "✅ <b>Content Flagged</b>\n\n" +
        "Thank you for reporting. Admins have been notified.",
      { parse_mode: "HTML" }
    );

    logger.info(
      `User ${user.id} (${user.alias}) flagged message ${dbMessageId}`
    );
  } catch (error) {
    logger.error("Error flagging message", { error, userId: user.id });
    await ctx.reply("❌ An error occurred while flagging. Please try again.");
  }
});

/**
 * Flag record from database
 */
interface FlagRecord {
  id: number;
  message_id: number;
  flagged_by_user_id: number;
  reason?: string;
  status: string;
  created_at: Date;
}

/**
 * Send flag notification to admin group
 */
async function sendFlagNotification(
  ctx: BotContext,
  flag: FlagRecord,
  messageId: number,
  flaggerAlias: string,
  reason?: string
) {
  try {
    const { getMessageById } = await import("../../services/mediaService");
    const { getUserById } = await import("../../services/user");

    const message = await getMessageById(messageId);
    if (!message) {
      logger.warn(`Message ${messageId} not found for flag ${flag.id}`);
      return;
    }

    const sender = await getUserById(message.sender_user_id);
    if (!sender) {
      logger.warn(
        `Sender ${message.sender_user_id} not found for flag ${flag.id}`
      );
      return;
    }

    const timestamp = new Date(message.created_at).toISOString().replace("T", " ").substring(0, 19) + " UTC";
    const contentPreview = message.caption || message.type === "text"
      ? (message.caption || "").substring(0, 200)
      : null;

    const notificationText =
      `🚩 <b>CONTENT FLAGGED</b>\n\n` +
      `<b>Flagged by:</b> ${escapeHtml(flaggerAlias)}\n` +
      `<b>Reason:</b> <i>${escapeHtml(reason || "No reason provided")}</i>\n\n` +
      `<b>📄 Message Details</b>\n` +
      `<b>Author:</b> ${escapeHtml(sender.alias || "Unknown")} <code>(ID: ${sender.id})</code>\n` +
      `<b>Type:</b> ${message.type}\n` +
      `<b>Sent:</b> ${timestamp}\n` +
      (contentPreview
        ? `\n<b>Preview:</b>\n<i>${escapeHtml(contentPreview)}${(message.caption?.length || 0) > 200 ? "..." : ""}</i>\n`
        : "") +
      `\n<b>Flag ID:</b> <code>#${flag.id}</code>\n\n` +
      `<i>👁️ View content • ⚖️ Take action below</i>`;

    const { Markup } = await import("telegraf");
    const keyboard = Markup.inlineKeyboard([
      [
        Markup.button.callback("👁️ View Content", `view_flag:${flag.id}`),
        Markup.button.callback("✅ Dismiss", `dismiss_flag:${flag.id}`),
      ],
      [
        Markup.button.callback(
          "⚠️ Warn (Auto)",
          `warn_from_flag:${sender.id}:${flag.id}`
        ),
        Markup.button.callback(
          "⚠️ Warn (Custom)",
          `warn_custom_flag:${sender.id}:${flag.id}`
        ),
      ],
      [
        Markup.button.callback(
          "🚫 Ban User",
          `ban_from_flag:${sender.id}:${flag.id}`
        ),
      ],
    ]);

    interface SendOptions {
      parse_mode: "HTML";
      reply_markup: typeof keyboard.reply_markup;
      message_thread_id?: number;
    }

    const sendOptions: SendOptions = {
      parse_mode: "HTML",
      reply_markup: keyboard.reply_markup,
    };

    // Use flag topic ID if configured
    if (config.flagTopicId) {
      sendOptions.message_thread_id = config.flagTopicId;
    }

    const sentMessage = await ctx.telegram.sendMessage(
      config.adminGroupChatId,
      notificationText,
      sendOptions
    );

    // Track the flag notification message for cleanup
    if (config.flagTopicId) {
      const { saveTopicMessage } = await import("../../../db/index");
      await saveTopicMessage(
        sentMessage.message_id,
        parseInt(config.adminGroupChatId, 10),
        config.flagTopicId,
        "flag"
      );
    }

    // Try to forward the actual message to admin group for easy reference
    try {
      interface ForwardOptions {
        message_thread_id?: number;
      }

      const forwardOptions: ForwardOptions = {};
      if (config.flagTopicId) {
        forwardOptions.message_thread_id = config.flagTopicId;
      }

      const forwardedMessage = await ctx.telegram.forwardMessage(
        config.adminGroupChatId,
        sender.telegram_id,
        message.original_message_id,
        forwardOptions
      );

      // Track the forwarded message for cleanup
      if (config.flagTopicId) {
        const { saveTopicMessage } = await import("../../../db/index");
        await saveTopicMessage(
          forwardedMessage.message_id,
          parseInt(config.adminGroupChatId, 10),
          config.flagTopicId,
          "flag"
        );
      }

      logger.info(`Forwarded flagged message ${message.id} to admin group`);
    } catch (error) {
      logger.warn(
        `Could not forward flagged message ${message.id} to admin group`,
        { error }
      );
      // Non-critical - notification was already sent
    }

    logger.info(`Flag notification sent for flag ${flag.id}`);
  } catch (error) {
    logger.error("Error sending flag notification", { error, flagId: flag.id });
  }
}
