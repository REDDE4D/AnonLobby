import { Composer } from "telegraf";
import { BotContext } from "../../middleware/auth";
import { canChangeAlias } from "../../services/user";
import { getUserStats, formatStats } from "../../services/statsService";
import { getRankEmoji } from "../../services/rankService";
import { config } from "../../../utils/config";
import { settingsManager } from "../../../utils/settingsManager";
import { logger } from "../../../utils/logger";
import { escapeHtml } from "../../../utils/telegram";
import { getAliasInputMode } from "./aliasHandler";

export const userCommands = new Composer<BotContext>();

/**
 * /start command - onboarding flow
 */
userCommands.command("start", async (ctx) => {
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
      const { getMessageById } = await import("../../services/mediaService");
      const message = await getMessageById(messageId);

      if (!message) {
        await ctx.reply("❌ Message not found. It may have been deleted.", {
          parse_mode: "HTML",
        });
        return;
      }

      // Get the relayed message ID for this user
      const { getRelayedMessageId } = await import(
        "../../middleware/relay/messageMapper"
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
      const { getUserById } = await import("../../services/user");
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
    "../../services/rulesService"
  );

  const rules = await getActiveRules();
  const rulesMessage = formatRulesMessage(rules);

  // Send rules
  await ctx.reply(rulesMessage, { parse_mode: "HTML" });

  // New user - ask for alias
  const aliasInputMode = getAliasInputMode();
  aliasInputMode.set(user.telegram_id, true);

  // Get approval configuration to show correct join requirements
  const approvalConfig = settingsManager.getApprovalConfiguration();

  // Build requirements message based on approval mode
  let requirementsText = "";

  if (!approvalConfig.enabled) {
    // No approval required
    requirementsText =
      `<b>Getting Started:</b>\n` +
      `1️⃣ Choose an alias (display name)\n` +
      `2️⃣ Start chatting right away!\n` +
      `3️⃣ Send ${settingsManager.getWeeklyMediaRequirement()} media items per week to stay active\n\n`;
  } else {
    // Approval required - show requirements based on mode
    switch (approvalConfig.mode) {
      case "media":
        requirementsText =
          `<b>Getting Started:</b>\n` +
          `1️⃣ Choose an alias (display name)\n` +
          `2️⃣ 📸 Send ${approvalConfig.mediaRequirement} media items within ${approvalConfig.mediaWindowMinutes} minutes for approval\n` +
          `3️⃣ ⏳ Wait for admin approval to start chatting\n` +
          `4️⃣ Send ${settingsManager.getWeeklyMediaRequirement()} media items per week to stay active\n\n`;
        break;

      case "text":
        requirementsText =
          `<b>Getting Started:</b>\n` +
          `1️⃣ Choose an alias (display name)\n` +
          `2️⃣ ✍️ Write an introduction (${approvalConfig.textMinLength}-${approvalConfig.textMaxLength} characters) with /intro\n` +
          `3️⃣ ⏳ Wait for admin approval to start chatting\n` +
          `4️⃣ Send ${settingsManager.getWeeklyMediaRequirement()} media items per week to stay active\n\n`;
        break;

      case "instant":
        requirementsText =
          `<b>Getting Started:</b>\n` +
          `1️⃣ Choose an alias (display name)\n` +
          `2️⃣ ⚡ Your approval request will be sent immediately\n` +
          `3️⃣ ⏳ Wait for admin approval to start chatting\n` +
          `4️⃣ Send ${settingsManager.getWeeklyMediaRequirement()} media items per week to stay active\n\n`;
        break;

      case "hybrid":
        if (approvalConfig.hybridRequireBoth) {
          // Both required (AND logic)
          requirementsText =
            `<b>Getting Started:</b>\n` +
            `1️⃣ Choose an alias (display name)\n` +
            `2️⃣ 🔀 Complete BOTH requirements:\n` +
            `   📸 Send ${approvalConfig.mediaRequirement} media items within ${approvalConfig.mediaWindowMinutes} minutes\n` +
            `   ✍️ Write an introduction (${approvalConfig.textMinLength}-${approvalConfig.textMaxLength} chars) with /intro\n` +
            `3️⃣ ⏳ Wait for admin approval to start chatting\n` +
            `4️⃣ Send ${settingsManager.getWeeklyMediaRequirement()} media items per week to stay active\n\n`;
        } else {
          // Either required (OR logic)
          requirementsText =
            `<b>Getting Started:</b>\n` +
            `1️⃣ Choose an alias (display name)\n` +
            `2️⃣ 🔀 Complete EITHER requirement:\n` +
            `   📸 Send ${approvalConfig.mediaRequirement} media items within ${approvalConfig.mediaWindowMinutes} minutes, OR\n` +
            `   ✍️ Write an introduction (${approvalConfig.textMinLength}-${approvalConfig.textMaxLength} chars) with /intro\n` +
            `3️⃣ ⏳ Wait for admin approval to start chatting\n` +
            `4️⃣ Send ${settingsManager.getWeeklyMediaRequirement()} media items per week to stay active\n\n`;
        }
        break;
    }
  }

  await ctx.reply(
    `🎭 Welcome to <b>${config.lobbyName}</b>!\n\n` +
      `This is an anonymous lobby where you chat with others using an alias.\n\n` +
      requirementsText +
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
userCommands.command("help", async (ctx) => {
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
    `  /ticket - Create a support ticket\n` +
    `  /mytickets - View your support tickets\n` +
    `  /block &lt;alias&gt; - Block/unblock user\n` +
    `  /flag - Flag inappropriate content\n` +
    `  /rules - View lobby rules\n` +
    `  /welcome - View welcome message\n` +
    `  /leave - Leave the lobby permanently\n` +
    `  /version - Show bot version\n\n` +
    `<b>📊 Quotas</b>\n` +
    `  • Initial: ${settingsManager.getInitialMediaRequirement()} media in ${settingsManager.getInitialMediaWindowMinutes()} minutes\n` +
    `  • Weekly: ${settingsManager.getWeeklyMediaRequirement()} media per week\n\n` +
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
    `  • Flag inappropriate content\n` +
    `  • Create support tickets for help\n\n` +
    `<i>Earn reputation by sending media and rise through the ranks!</i>`;

  const { Markup } = await import("telegraf");
  if (isAdmin) {
    await ctx.reply(helpText, {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [Markup.button.callback("🔧 Admin Commands", "admin_help")],
      ]).reply_markup,
    });
  } else {
    await ctx.reply(helpText, {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [Markup.button.callback("🎫 Create Support Ticket", "ticket_start")],
      ]).reply_markup,
    });
  }
});

/**
 * /stats command
 */
userCommands.command("stats", async (ctx) => {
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
 * /ticket command - Create support ticket
 */
userCommands.command("ticket", async (ctx) => {
  const user = ctx.dbUser!;

  if (!user.alias) {
    await ctx.reply("Please set your alias first with /start");
    return;
  }

  // Check if user has existing open tickets
  const { getUserActiveTickets } = await import("../../services/ticketService");
  const activeTickets = await getUserActiveTickets(user.id);

  // Limit: Max 3 open tickets per user
  if (activeTickets.length >= 3) {
    await ctx.reply(
      `⚠️ <b>Ticket Limit Reached</b>\n\n` +
        `You already have ${activeTickets.length} open ticket(s).\n` +
        `Please wait for a response or close existing tickets before creating a new one.\n\n` +
        `Use /mytickets to view your tickets.`,
      { parse_mode: "HTML" }
    );
    return;
  }

  // Display category selection
  const { Markup } = await import("telegraf");
  const { TICKET_CATEGORIES } = await import("../../../types/ticket");

  const buttons = Object.entries(TICKET_CATEGORIES).map(([key, cat]) => [
    Markup.button.callback(`${cat.icon} ${cat.label}`, `ticket_create:${key}`),
  ]);

  buttons.push([Markup.button.callback("❌ Cancel", "ticket_cancel")]);

  await ctx.reply(
    `🎫 <b>Create Support Ticket</b>\n\n` + `Select a category for your ticket:`,
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
    }
  );
});

/**
 * /mytickets or /tickets command - View user's tickets
 */
userCommands.command(["mytickets", "tickets"], async (ctx) => {
  const user = ctx.dbUser!;

  if (!user.alias) {
    await ctx.reply("Please set your alias first with /start");
    return;
  }

  const { getUserTickets } = await import("../../services/ticketService");
  const { TICKET_CATEGORIES } = await import("../../../types/ticket");
  const tickets = await getUserTickets(user.id);

  if (tickets.length === 0) {
    await ctx.reply(
      `📭 <b>No Support Tickets</b>\n\n` +
        `You don't have any support tickets.\n\n` +
        `Create one with /ticket`,
      { parse_mode: "HTML" }
    );
    return;
  }

  // Group by status
  const openTickets = tickets.filter(
    (t) => t.status === "open" || t.status === "assigned"
  );
  const closedTickets = tickets.filter(
    (t) => t.status === "closed" || t.status === "resolved"
  );

  let message = `🎫 <b>Your Support Tickets</b>\n\n`;

  if (openTickets.length > 0) {
    message += `<b>📂 Active Tickets (${openTickets.length}):</b>\n`;
    for (const ticket of openTickets) {
      const category = TICKET_CATEGORIES[ticket.category];
      const status =
        ticket.status === "assigned" ? "👤 Assigned" : "🆕 Open";
      message += `\n${category.icon} #${ticket.ticket_number} - ${category.label}\n`;
      message += `   Status: ${status}\n`;
      message += `   Created: ${new Date(ticket.created_at).toLocaleDateString()}\n`;
    }
  }

  if (closedTickets.length > 0) {
    message += `\n<b>📁 Closed Tickets (${closedTickets.length}):</b>\n`;
    // Show last 5 closed tickets
    for (const ticket of closedTickets.slice(0, 5)) {
      const category = TICKET_CATEGORIES[ticket.category];
      message += `\n${category.icon} #${ticket.ticket_number} - ${category.label}\n`;
      message += `   Closed: ${new Date(ticket.closed_at!).toLocaleDateString()}\n`;
    }
  }

  // Add buttons to view/continue tickets
  const { Markup } = await import("telegraf");
  const buttons = openTickets.map((ticket) => [
    Markup.button.callback(
      `📝 Continue #${ticket.ticket_number}`,
      `ticket_continue:${ticket.id}`
    ),
  ]);

  if (buttons.length === 0) {
    await ctx.reply(message, { parse_mode: "HTML" });
  } else {
    await ctx.reply(message, {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
    });
  }
});

/**
 * /alias command
 */
userCommands.command("alias", async (ctx) => {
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

  const aliasInputMode = getAliasInputMode();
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
