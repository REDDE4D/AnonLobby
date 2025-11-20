import { Composer } from "telegraf";
import { BotContext } from "../middleware/auth";
import {
  setUserAlias,
  validateAlias,
  isAliasTaken,
  getUserByAlias,
  getUserById,
  canChangeAlias,
} from "../services/userService";
import { getUserStats, formatStats } from "../services/statsService";
import { getRankEmoji } from "../services/rankService";
import { config } from "../../utils/config";
import { logger } from "../../utils/logger";
import { toggleBlock } from "../services/blockService";
import { checkCommandRateLimit } from "../services/rateLimitService";
import { LRUCache } from "../../utils/lruCache";
import { escapeHtml } from "../../utils/telegram";

export const commandsHandler = new Composer<BotContext>();

// Track users in alias input mode
// Using LRUCache with 30-minute TTL to prevent memory leaks for abandoned setups
const aliasInputMode = new LRUCache<number, boolean>({
  maxSize: 1000,
  ttlMs: 30 * 60 * 1000, // 30 minutes
});

// Start automatic cleanup
aliasInputMode.startAutoCleanup();

/**
 * /start command - onboarding flow
 */
commandsHandler.command("start", async (ctx) => {
  const user = ctx.dbUser!;

  // Check for deep link parameters (e.g., /start msg_base64data)
  const startPayload = ctx.message.text.split(" ")[1];
  if (startPayload && startPayload.startsWith("msg_")) {
    // Handle message link deep link
    try {
      const encodedData = startPayload.substring(4); // Remove "msg_" prefix
      const linkData = Buffer.from(encodedData, "base64url").toString();
      const [messageIdStr, userIdStr] = linkData.split(":");
      const messageId = parseInt(messageIdStr, 10);
      const userId = parseInt(userIdStr, 10);

      // Verify this link is for this user
      if (userId !== user.id) {
        await ctx.reply(
          "❌ This message link is for a different user. Please ask an admin to generate a link for you.",
          { parse_mode: "HTML" }
        );
        return;
      }

      // Get the message
      const { getMessageById } = await import("../services/mediaService");
      const message = await getMessageById(messageId);

      if (!message) {
        await ctx.reply("❌ Message not found. It may have been deleted.", {
          parse_mode: "HTML",
        });
        return;
      }

      // Get the relayed message ID for this user
      const { getRelayedMessageId } = await import(
        "../middleware/relay/messageMapper"
      );
      const relayedMessageId = await getRelayedMessageId(messageId, user.id);

      if (!relayedMessageId) {
        await ctx.reply(
          "❌ This message was not sent to you or has been deleted.",
          { parse_mode: "HTML" }
        );
        return;
      }

      // Get sender info for the reference message
      const { getUserById } = await import("../services/userService");
      const sender = await getUserById(message.sender_user_id);
      const senderAlias = sender?.alias || "Unknown";
      const rankEmoji = getRankEmoji(sender?.reputation || 0);

      // Send a message that quotes/replies to the original message
      // This creates a clickable quote that users can tap to jump to the message
      try {
        await ctx.telegram.sendMessage(
          user.telegram_id,
          `🔗 <b>Here's the message you're looking for:</b>\n\n` +
            `📤 From: ${rankEmoji} ${escapeHtml(senderAlias)}\n` +
            `📅 Sent: ${new Date(message.created_at).toLocaleString()}\n\n` +
            `<i>👆 Tap the quoted message above to jump to it in your chat.</i>`,
          {
            parse_mode: "HTML",
            reply_parameters: {
              message_id: relayedMessageId,
            },
          }
        );

        logger.info(`User ${user.id} accessed message via deep link`, {
          messageId,
          relayedMessageId,
        });
      } catch (error) {
        logger.warn("Could not create quote reference for deep link", {
          error,
          messageId,
          userId: user.id,
        });

        // Fallback: send without quote
        await ctx.reply(
          `🔗 <b>Message Reference</b>\n\n` +
            `📤 From: ${rankEmoji} ${escapeHtml(senderAlias)}\n` +
            `📅 Sent: ${new Date(message.created_at).toLocaleString()}\n` +
            `📊 Type: ${message.type}\n\n` +
            `<i>Scroll up to find this message in your chat history.</i>`,
          { parse_mode: "HTML" }
        );
      }

      return;
    } catch (error) {
      logger.error("Error handling message deep link", {
        error,
        userId: user.id,
      });
      await ctx.reply(
        "❌ Invalid message link. Please ask an admin for a new link.",
        { parse_mode: "HTML" }
      );
      return;
    }
  }

  if (user.alias) {
    // User already has an alias
    const rankEmoji = getRankEmoji(user.reputation);
    await ctx.reply(
      `Welcome back to <b>${config.lobbyName}</b>, ${rankEmoji} ${escapeHtml(
        user.alias
      )}!\n\n` +
        `Send any message to chat with the lobby, or use /help for more info.`,
      { parse_mode: "HTML" }
    );
    return;
  }

  // New user - display rules first
  const { getActiveRules, formatRulesMessage } = await import(
    "../services/rulesService"
  );

  const rules = await getActiveRules();
  const rulesMessage = formatRulesMessage(rules);

  // Send rules
  await ctx.reply(rulesMessage, { parse_mode: "HTML" });

  // New user - ask for alias
  aliasInputMode.set(user.telegram_id, true);

  await ctx.reply(
    `🎭 Welcome to <b>${config.lobbyName}</b>!\n\n` +
      `This is an anonymous lobby where you chat with others using an alias.\n\n` +
      `<b>Getting Started:</b>\n` +
      `1️⃣ Choose an alias (display name)\n` +
      `2️⃣ Send ${config.initialMediaRequirement} media items within ${config.initialMediaWindowMinutes} minutes\n` +
      `3️⃣ Send ${config.weeklyMediaRequirement} media items per week to stay active\n\n` +
      `<b>Please choose your alias:</b>\n` +
      `• 3-24 characters\n` +
      `• Can include emoji and spaces\n` +
      `• Must be unique\n\n` +
      `Send your desired alias now:`,
    { parse_mode: "HTML" }
  );
});

/**
 * /help command
 */
commandsHandler.command("help", async (ctx) => {
  const user = ctx.dbUser!;
  const isAdmin = user.role === "admin" || user.role === "mod";

  const helpText =
    `📚 <b>${config.lobbyName} Help</b>\n` +
    `━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n` +
    `<b>💬 How It Works</b>\n` +
    `  • Messages relayed anonymously to all members\n` +
    `  • Your alias and rank shown with each message\n` +
    `  • Quotas keep the lobby active\n\n` +
    `<b>⚡ Commands</b>\n` +
    `  /start - Start or restart onboarding\n` +
    `  /help - Show this help message\n` +
    `  /stats - View your statistics\n` +
    `  /alias - Change your alias\n` +
    `  /block &lt;alias&gt; - Block/unblock user\n` +
    `  /flag - Flag inappropriate content\n` +
    `  /rules - View lobby rules\n` +
    `  /welcome - View welcome message\n` +
    `  /leave - Leave the lobby permanently\n` +
    `  /version - Show bot version\n\n` +
    `<b>📊 Quotas</b>\n` +
    `  • Initial: ${config.initialMediaRequirement} media in ${config.initialMediaWindowMinutes} minutes\n` +
    `  • Weekly: ${config.weeklyMediaRequirement} media per week\n\n` +
    `<b>🏆 Ranks (20 Levels)</b>\n` +
    `  🔰 Newcomer (0-9) → 📗 Beginner (10-24) → 📘 Novice (25-49)\n` +
    `  🥉 Bronze (50-149) → 🥈 Silver (150-399) → 🥇 Gold (400-799)\n` +
    `  🏆 Platinum (800-1249) → 💎 Diamond (1250-1999)\n` +
    `  👑 Master (2000-2999) → ⭐ Legend (3000-4999)\n` +
    `  🌟 Mythic (5000-7499) → 💫 Divine (7500+)\n\n` +
    `<b>✨ Features</b>\n` +
    `  • Reply to messages for threads\n` +
    `  • Send media albums/groups\n` +
    `  • Block unwanted users\n` +
    `  • Flag inappropriate content\n\n` +
    `<i>Earn reputation by sending media and rise through the ranks!</i>`;

  if (isAdmin) {
    const { Markup } = await import("telegraf");
    await ctx.reply(helpText, {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [Markup.button.callback("🔧 Admin Commands", "admin_help")],
      ]).reply_markup,
    });
  } else {
    await ctx.reply(helpText, { parse_mode: "HTML" });
  }
});

/**
 * /stats command
 */
commandsHandler.command("stats", async (ctx) => {
  const user = ctx.dbUser!;

  if (!user.alias) {
    await ctx.reply("Please set your alias first with /start");
    return;
  }

  const stats = await getUserStats(user.id);
  if (!stats) {
    await ctx.reply("❌ Could not retrieve your stats.");
    return;
  }

  await ctx.reply(formatStats(stats), { parse_mode: "HTML" });
});

/**
 * /alias command
 */
commandsHandler.command("alias", async (ctx) => {
  const user = ctx.dbUser!;

  if (!user.alias) {
    await ctx.reply("Please set your alias first with /start");
    return;
  }

  // Check cooldown (7 days)
  // Note: alias_changed_at should never be null after migration 016,
  // but we handle it defensively by treating null as recent change
  const cooldownCheck = canChangeAlias(user);
  if (!cooldownCheck.canChange) {
    await ctx.reply(
      `⏳ <b>Alias Change Cooldown</b>\n\n` +
        `${cooldownCheck.reason}\n\n` +
        `Last changed: ${
          user.alias_changed_at
            ? new Date(user.alias_changed_at).toLocaleDateString()
            : "Unknown"
        }\n` +
        `Current alias: ${escapeHtml(user.alias)}`,
      { parse_mode: "HTML" }
    );
    return;
  }

  aliasInputMode.set(user.telegram_id, true);

  await ctx.reply(
    `🔄 <b>Change Alias</b>\n\n` +
      `Current alias: ${escapeHtml(user.alias)}\n\n` +
      `Send your new alias:\n` +
      `• 3-24 characters\n` +
      `• Can include emoji and spaces\n` +
      `• Must be unique`,
    { parse_mode: "HTML" }
  );
});

/**
 * /block command
 */
commandsHandler.command("block", async (ctx) => {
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
    const replyMsg = (ctx.message as any).reply_to_message;
    if (replyMsg) {
      const { getOriginalMessageId } = await import(
        "../middleware/relay/messageMapper"
      );

      // getOriginalMessageId now queries database as fallback
      const dbMessageId = await getOriginalMessageId(
        user.telegram_id,
        replyMsg.message_id,
        user.id
      );

      if (dbMessageId) {
        const { getMessageById } = await import("../services/mediaService");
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
      `🚷 You have blocked ${targetAlias}. You will no longer see their messages.`
    );
  } else {
    await ctx.reply(`✅ You have unblocked ${targetAlias}.`);
  }
});

/**
 * /rules command
 */
/**
 * /test command
 */
commandsHandler.command("test", async (ctx) => {
  const user = ctx.dbUser!;
  await ctx.reply(
    `✅ <b>Bot is working!</b>\n\n` +
      `👤 Your alias: ${escapeHtml(user.alias || "Not set")}\n` +
      `🆔 User ID: ${user.id}\n` +
      `📊 Status: ${user.is_banned ? "Banned" : "Active"}`,
    { parse_mode: "HTML" }
  );
});

/**
 * /rules command
 */
commandsHandler.command("rules", async (ctx) => {
  const { getActiveRules, formatRulesMessage } = await import(
    "../services/rulesService"
  );

  const rules = await getActiveRules();
  const message = formatRulesMessage(rules);

  await ctx.reply(message, { parse_mode: "HTML" });
});

/**
 * /welcome command
 */
commandsHandler.command("welcome", async (ctx) => {
  const { getActiveWelcomeMessage, formatWelcomeMessage } = await import(
    "../services/welcomeService"
  );

  const welcomeMessage = await getActiveWelcomeMessage();
  const message = formatWelcomeMessage(welcomeMessage);

  await ctx.reply(message, { parse_mode: "HTML" });
});

/**
 * /flag command - flag inappropriate content
 */
commandsHandler.command("flag", async (ctx) => {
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
  const replyMsg = (ctx.message as any).reply_to_message;
  if (!replyMsg) {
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

  // Get the database message ID from the mapping
  const { getOriginalMessageId } = await import(
    "../middleware/relay/messageMapper"
  );

  // getOriginalMessageId now queries database as fallback
  const dbMessageId = await getOriginalMessageId(
    user.telegram_id,
    replyMsg.message_id,
    user.id
  );

  if (!dbMessageId) {
    await ctx.reply("❌ Cannot flag this message (too old or not from lobby).");
    return;
  }

  // Extract reason from command (everything after "/flag ")
  const messageText = (ctx.message as any).text || "";
  const reason = messageText.replace("/flag", "").trim() || undefined;

  try {
    const { createFlag, hasUserFlaggedMessage } = await import(
      "../services/flagService"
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
    await sendFlagNotification(ctx, flag, dbMessageId, user.alias!, reason);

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
 * Send flag notification to admin group
 */
async function sendFlagNotification(
  ctx: any,
  flag: any,
  messageId: number,
  flaggerAlias: string,
  reason?: string
) {
  try {
    const { getMessageById } = await import("../services/mediaService");
    const { getUserById } = await import("../services/userService");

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

    const notificationText =
      `🚩 <b>Content Flagged</b>\n\n` +
      `👤 Flagged by: ${escapeHtml(flaggerAlias)}\n` +
      `📝 Reason: ${escapeHtml(reason || "No reason provided")}\n\n` +
      `<b>Flagged Message:</b>\n` +
      `📤 From: ${escapeHtml(sender.alias || "Unknown")}\n` +
      `📊 Type: ${message.type}\n` +
      `📅 Sent: ${new Date(message.created_at).toLocaleString()}\n` +
      `🆔 Message ID: ${message.id}\n\n` +
      (message.caption || message.type === "text"
        ? `Content: ${escapeHtml((message.caption || "").substring(0, 200))}${
            (message.caption?.length || 0) > 200 ? "..." : ""
          }\n\n`
        : "") +
      `Flag ID: #${flag.id}`;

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

    const sendOptions: any = {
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
      const { saveTopicMessage } = await import("../../db/index");
      await saveTopicMessage(
        sentMessage.message_id,
        parseInt(config.adminGroupChatId, 10),
        config.flagTopicId,
        "flag"
      );
    }

    // Try to forward the actual message to admin group for easy reference
    try {
      const forwardOptions: any = {};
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
        const { saveTopicMessage } = await import("../../db/index");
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

/**
 * Handle alias input from users
 */
commandsHandler.on("text", async (ctx, next) => {
  const user = ctx.dbUser!;

  // Check if user is in alias input mode
  if (!aliasInputMode.has(user.telegram_id)) {
    return next();
  }

  const text = ctx.message.text;

  // Skip if it's a command
  if (text.startsWith("/")) {
    return next();
  }

  // Validate alias
  const validation = validateAlias(text);
  if (!validation.valid) {
    await ctx.reply(`❌ ${validation.error}\n\nPlease try another alias:`);
    return;
  }

  // Check if alias is taken
  const taken = await isAliasTaken(text, user.id);
  if (taken) {
    await ctx.reply(
      `❌ The alias "${text}" is already taken.\n\nPlease choose a different alias:`
    );
    return;
  }

  // Set alias
  try {
    // Check if user already had an alias (changing vs first-time setting)
    const isChangingAlias = user.alias !== null;

    await setUserAlias(user.id, text);
    aliasInputMode.delete(user.telegram_id);

    const rankEmoji = getRankEmoji(user.reputation);

    // Different messages for first-time vs changing alias
    if (isChangingAlias) {
      // User is changing their existing alias
      await ctx.reply(
        `✅ <b>Alias Changed!</b>\n\n` +
          `Your new alias: ${rankEmoji} ${escapeHtml(text)}\n\n` +
          `Your alias has been successfully updated. Everyone in the lobby will now see your new alias.`,
        { parse_mode: "HTML" }
      );
      logger.info(`User ${user.telegram_id} changed alias`);
    } else {
      // User is setting alias for the first time
      await ctx.reply(
        `✅ <b>Alias Set!</b>\n\n` +
          `Your alias: ${rankEmoji} ${escapeHtml(text)}\n\n` +
          `<b>Next Steps:</b>\n` +
          `📸 Send ${config.initialMediaRequirement} media items within the next ${config.initialMediaWindowMinutes} minutes to fully join the lobby.\n\n` +
          `Media can be:\n` +
          `• Photos 🖼️\n` +
          `• Videos 🎥\n` +
          `• Documents 📄\n` +
          `• Audio 🎵\n` +
          `• Voice messages 🎤\n` +
          `• Animations 🎞️\n\n` +
          `After that, you'll need to send ${config.weeklyMediaRequirement} media per week to stay active.\n\n` +
          `Type /help for more information!`,
        { parse_mode: "HTML" }
      );
      logger.info(`User ${user.telegram_id} set alias`);
    }
  } catch (error) {
    logger.error("Error setting alias", { error, userId: user.id });
    await ctx.reply("❌ An error occurred. Please try again.");
  }
});

/**
 * /version command - display bot version
 */
commandsHandler.command("version", async (ctx) => {
  // Dynamic import to avoid TypeScript compilation issues with JSON modules
  const { readFile } = await import("fs/promises");
  const { join } = await import("path");

  try {
    const packageJsonPath = join(__dirname, "../../../package.json");
    const packageJsonContent = await readFile(packageJsonPath, "utf-8");
    const packageJson = JSON.parse(packageJsonContent);
    const version = packageJson.version;
    const name = packageJson.name;

    await ctx.reply(
      `🤖 <b>${config.lobbyName} Bot</b>\n\n` +
        `<b>Version:</b> ${version}\n` +
        `<b>Package:</b> ${name}\n\n` +
        `<i>Running smoothly! 🚀</i>`,
      { parse_mode: "HTML" }
    );
  } catch (error) {
    logger.error("Error reading package.json", { error });
    await ctx.reply(
      `🤖 <b>${config.lobbyName} Bot</b>\n\n` +
        `<i>Version information unavailable</i>`,
      { parse_mode: "HTML" }
    );
  }
});

/**
 * /leave command - permanently leave the lobby
 */
commandsHandler.command("leave", async (ctx) => {
  const user = ctx.dbUser!;

  if (!user.alias) {
    await ctx.reply("❌ You haven't joined the lobby yet. Use /start to join.");
    return;
  }

  // Import Markup for inline keyboard
  const { Markup } = await import("telegraf");

  // Send confirmation message with inline buttons
  await ctx.reply(
    `⚠️ <b>Leave ${config.lobbyName}</b>\n\n` +
      `Are you sure you want to permanently leave the lobby?\n\n` +
      `<b>This action will:</b>\n` +
      `• Delete your account and all your data\n` +
      `• Remove all your messages from the lobby\n` +
      `• Clear your reputation and statistics\n` +
      `• Cannot be undone\n\n` +
      `You can always rejoin later by using /start again.`,
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("✅ Yes, Leave", "confirm_leave"),
          Markup.button.callback("❌ Cancel", "cancel_leave"),
        ],
      ]).reply_markup,
    }
  );
});
