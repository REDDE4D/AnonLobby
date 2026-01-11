import { Composer } from "telegraf";
import { BotContext } from "../../middleware/auth";
import { canChangeAlias } from "../../services/user";
import { getUserStats, formatStats } from "../../services/statsService";
import {
  getRankEmoji,
  getAllRanks,
  getRankPerks,
} from "../../services/rankService";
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

      // Validate base64url format and length
      if (
        !encodedData ||
        encodedData.length > 100 ||
        !/^[A-Za-z0-9_-]+$/.test(encodedData)
      ) {
        logger.warn("Invalid deep link format", {
          encodedData,
          userId: user.id,
        });
        await ctx.reply(
          "❌ Invalid message link format. Please ask an admin for a new link.",
          { parse_mode: "HTML" }
        );
        return;
      }

      const linkData = Buffer.from(encodedData, "base64url").toString("utf-8");
      const parts = linkData.split(":");

      // Validate structure
      if (parts.length !== 2) {
        logger.warn("Invalid deep link structure", {
          linkData,
          userId: user.id,
        });
        await ctx.reply(
          "❌ Invalid message link structure. Please ask an admin for a new link.",
          { parse_mode: "HTML" }
        );
        return;
      }

      const messageId = parseInt(parts[0], 10);
      const userId = parseInt(parts[1], 10);

      // Validate parsed values
      if (isNaN(messageId) || isNaN(userId) || messageId <= 0 || userId <= 0) {
        logger.warn("Invalid deep link values", {
          messageId,
          userId: user.id,
          linkData,
        });
        await ctx.reply(
          "❌ Invalid message link data. Please ask an admin for a new link.",
          { parse_mode: "HTML" }
        );
        return;
      }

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

  // Check if user needs re-approval (e.g., after being kicked)
  if (user.needs_reapproval) {
    const approvalMode = settingsManager.getApprovalMode();
    const { query } = await import("../../../db");
    const { createPendingApprovalEnhanced } = await import(
      "../../services/approvalService"
    );

    // Reset the flag
    await query(`UPDATE users SET needs_reapproval = FALSE WHERE id = $1`, [
      user.id,
    ]);

    if (approvalMode === "instant") {
      // Instant approval - create and auto-approve
      const pending = await createPendingApprovalEnhanced({
        userId: user.id,
        messageIds: [],
        approvalMode: "instant",
      });

      if (pending) {
        const { updateApprovalStatus } = await import(
          "../../services/approvalService"
        );
        await updateApprovalStatus(pending.id, "approved");
      }

      const rankEmoji = getRankEmoji(user.reputation);
      await ctx.reply(
        `✅ <b>Welcome back to ${
          config.lobbyName
        }</b>, ${rankEmoji} ${escapeHtml(user.alias!)}!\n\n` +
          `You have been re-approved and can now send messages to the lobby.`,
        { parse_mode: "HTML" }
      );
    } else if (approvalMode === "media") {
      // Set initial window for media submission
      const initialWindowMinutes =
        settingsManager.getInitialMediaWindowMinutes();
      await query(
        `UPDATE users SET initial_window_expires_at = NOW() + INTERVAL '${initialWindowMinutes} minutes' WHERE id = $1`,
        [user.id]
      );

      const rankEmoji = getRankEmoji(user.reputation);
      const initialRequirement = settingsManager.getInitialMediaRequirement();
      await ctx.reply(
        `👋 <b>Welcome back</b>, ${rankEmoji} ${escapeHtml(user.alias!)}!\n\n` +
          `📸 <b>Re-Approval Required</b>\n\n` +
          `Please submit <b>${initialRequirement} media items</b> within the next <b>${initialWindowMinutes} minutes</b> to request re-approval.\n\n` +
          `Once submitted, the admins will review your request.`,
        { parse_mode: "HTML" }
      );
    } else if (approvalMode === "text") {
      const rankEmoji = getRankEmoji(user.reputation);
      await ctx.reply(
        `👋 <b>Welcome back</b>, ${rankEmoji} ${escapeHtml(user.alias!)}!\n\n` +
          `📝 <b>Re-Approval Required</b>\n\n` +
          `Please send a text introduction to request re-approval.\n\n` +
          `Tell us a bit about yourself or why you'd like to rejoin the lobby.`,
        { parse_mode: "HTML" }
      );
    } else {
      // hybrid mode
      const initialWindowMinutes =
        settingsManager.getInitialMediaWindowMinutes();
      await query(
        `UPDATE users SET initial_window_expires_at = NOW() + INTERVAL '${initialWindowMinutes} minutes' WHERE id = $1`,
        [user.id]
      );

      const rankEmoji = getRankEmoji(user.reputation);
      const initialRequirement = settingsManager.getInitialMediaRequirement();
      await ctx.reply(
        `👋 <b>Welcome back</b>, ${rankEmoji} ${escapeHtml(user.alias!)}!\n\n` +
          `📋 <b>Re-Approval Required</b>\n\n` +
          `Please submit:\n` +
          `• <b>${initialRequirement} media items</b> within <b>${initialWindowMinutes} minutes</b>\n` +
          `• <b>A text introduction</b> about yourself\n\n` +
          `Once you've submitted both, the admins will review your request.`,
        { parse_mode: "HTML" }
      );
    }

    return;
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
    `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
    `💬 <b>HOW IT WORKS</b>\n` +
    `• Messages are relayed anonymously to all members\n` +
    `• Your alias and rank emoji are shown instead of your name\n` +
    `• Rank-based quotas and perks reward active members\n\n` +
    `⚡ <b>BASIC COMMANDS</b>\n` +
    `/start - Start or restart the bot\n` +
    `/help - Show this help message\n` +
    `/stats - View your statistics and rank progress\n` +
    `/perks - View all rank tiers and benefits\n` +
    `/leaderboard - View top contributors\n` +
    `/alias - Change your display name\n` +
    `/welcome - View welcome message\n` +
    `/version - Show bot version\n\n` +
    `👥 <b>SOCIAL COMMANDS</b>\n` +
    `/block &lt;alias&gt; - Block/unblock a user\n` +
    `/flag - Report content (reply to message)\n\n` +
    `🎫 <b>SUPPORT</b>\n` +
    `/ticket - Open a support ticket\n` +
    `/mytickets - View your tickets\n\n` +
    `📋 <b>RULES & INFO</b>\n` +
    `/rules - View lobby rules\n` +
    `/leave - Leave the lobby permanently\n\n` +
    `📊 <b>QUOTAS</b>\n` +
    `• Initial: ${settingsManager.getInitialMediaRequirement()} media in ${settingsManager.getInitialMediaWindowMinutes()} minutes\n` +
    `• Weekly: Rank-based (use /stats to see yours)\n\n` +
    `🏆 <b>RANK SYSTEM (12 TIERS)</b>\n` +
    `🔰 Newcomer → 📗 Regular → 🥉 Bronze → 🥈 Silver\n` +
    `🥇 Gold → 🏆 Platinum → 💎 Diamond → 👑 Master\n` +
    `⭐ Legend → 🌟 Mythic → 💫 Divine → ♾️ Immortal\n\n` +
    `<b>🎁 Unlock Perks:</b> Badges, discounts, cooldowns, quota reductions\n` +
    `<i>💡 Use /perks to see detailed benefits for each rank!</i>`;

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
 * /perks command - View all rank tiers and benefits
 */
userCommands.command("perks", async (ctx) => {
  const user = ctx.dbUser!;

  if (!user.alias) {
    await ctx.reply("Please set your alias first with /start");
    return;
  }

  const allRanks = getAllRanks();

  const lines = [
    `🏆 <b>${config.lobbyName} Rank System</b>`,
    `━━━━━━━━━━━━━━━━━━━━━━`,
    "",
    `<i>Earn reputation by sending media and unlock progressive perks!</i>`,
    "",
    `<b>📊 12 Rank Tiers:</b>`,
    "",
  ];

  // Display all ranks with their thresholds and key perks
  for (const rank of allRanks) {
    const perks = getRankPerks(rank.minReputation);
    const isCurrentRank =
      user.reputation >= rank.minReputation &&
      user.reputation <= rank.maxReputation;

    // Format reputation range
    const repRange =
      rank.maxReputation === Infinity
        ? `${rank.minReputation}+`
        : `${rank.minReputation}-${rank.maxReputation}`;

    // Highlight current rank
    const prefix = isCurrentRank ? "➤ " : "  ";
    const nameBold = isCurrentRank ? `<b>${rank.name}</b>` : rank.name;

    lines.push(`${prefix}${rank.emoji} ${nameBold} (${repRange} rep)`);

    // Show key perks for this rank
    const rankPerks = [];

    if (perks.weeklyMediaRequirement === 0) {
      rankPerks.push("Quota exempt");
    } else if (perks.weeklyMediaRequirement < 25) {
      rankPerks.push(`${perks.weeklyMediaRequirement} media/week`);
    }

    if (perks.archiveDiscountPercent > 0) {
      rankPerks.push(`${perks.archiveDiscountPercent}% discount`);
    }

    if (perks.badge) {
      rankPerks.push(`${perks.badge} badge`);
    }

    if (perks.aliasCooldownHours === 0) {
      rankPerks.push("Instant alias");
    } else if (perks.aliasCooldownHours < 168) {
      const days = Math.floor(perks.aliasCooldownHours / 24);
      if (days > 0) {
        rankPerks.push(`${days}d cooldown`);
      }
    }

    if (perks.maxPinsPerWeek > 0 && rank.tier >= 4) {
      rankPerks.push(`Pin ${perks.maxPinsPerWeek}/week`);
    }

    if (perks.hasFollowerSystem && rank.tier >= 6) {
      rankPerks.push("Followers");
    }

    if (perks.hasProfileCustomization && rank.tier >= 7) {
      rankPerks.push("Custom bio");
    }

    if (perks.muteImmune) {
      rankPerks.push("Mute immune");
    }

    if (rankPerks.length > 0) {
      lines.push(`    ${rankPerks.slice(0, 3).join(", ")}`);
    }

    lines.push("");
  }

  lines.push(`<b>🎁 Perk Categories:</b>`);
  lines.push(`• <b>Quota Benefits</b> - Reduced weekly requirements`);
  lines.push(`• <b>Cosmetic Perks</b> - Badges, colors, effects`);
  lines.push(`• <b>Social Features</b> - Followers, pins, blocks`);
  lines.push(`• <b>Practical Benefits</b> - Cooldowns, discounts`);
  lines.push("");
  lines.push(
    `<i>💡 Tip: Use /stats to see your current perks and progress</i>`
  );

  await ctx.reply(lines.join("\n"), { parse_mode: "HTML" });
});

/**
 * /leaderboard command - View leaderboard with filters
 */
userCommands.command("leaderboard", async (ctx) => {
  const user = ctx.dbUser!;

  if (!user.alias) {
    await ctx.reply("Please set your alias first with /start");
    return;
  }

  try {
    const {
      getLeaderboardWithCache,
      formatLeaderboardMessage,
      createLeaderboardKeyboard,
    } = await import("../../services/leaderboardService");

    // Default: Daily All Media, page 0
    const result = await getLeaderboardWithCache("daily", "all_media", 100);
    const message = formatLeaderboardMessage(
      result.entries,
      "daily",
      "all_media",
      0
    );
    const keyboard = createLeaderboardKeyboard(
      "daily",
      "all_media",
      0,
      result.totalUsers
    );

    await ctx.reply(message, {
      parse_mode: "HTML",
      reply_markup: keyboard.reply_markup,
    });
  } catch (error) {
    logger.error("Error in /leaderboard command", { error, userId: user.id });
    await ctx.reply("❌ Could not load leaderboard. Please try again later.");
  }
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
    `🎫 <b>Create Support Ticket</b>\n\n` +
      `Select a category for your ticket:`,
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
      const status = ticket.status === "assigned" ? "👤 Assigned" : "🆕 Open";
      message += `\n${category.icon} #${ticket.ticket_number} - ${category.label}\n`;
      message += `   Status: ${status}\n`;
      message += `   Created: ${new Date(
        ticket.created_at
      ).toLocaleDateString()}\n`;
    }
  }

  if (closedTickets.length > 0) {
    message += `\n<b>📁 Closed Tickets (${closedTickets.length}):</b>\n`;
    // Show last 5 closed tickets
    for (const ticket of closedTickets.slice(0, 5)) {
      const category = TICKET_CATEGORIES[ticket.category];
      message += `\n${category.icon} #${ticket.ticket_number} - ${category.label}\n`;
      message += `   Closed: ${new Date(
        ticket.closed_at!
      ).toLocaleDateString()}\n`;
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
    // Calculate days remaining and available date
    const lastChanged = user.alias_changed_at
      ? new Date(user.alias_changed_at)
      : new Date();
    const availableAt = new Date(
      lastChanged.getTime() + 7 * 24 * 60 * 60 * 1000
    );
    const daysRemaining = Math.ceil(
      (availableAt.getTime() - Date.now()) / (24 * 60 * 60 * 1000)
    );

    await ctx.reply(
      `⏳ <b>Alias Change Cooldown</b>\n\n` +
        `You can only change your alias every 7 days.\n\n` +
        `<b>Current alias:</b> ${escapeHtml(user.alias)}\n` +
        `<b>Last changed:</b> ${lastChanged.toLocaleDateString()}\n` +
        `<b>Available on:</b> ${availableAt.toLocaleDateString()} (${daysRemaining} day${
          daysRemaining === 1 ? "" : "s"
        } remaining)`,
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

/**
 * /purchases command - View purchase history
 */
userCommands.command("purchases", async (ctx) => {
  const user = ctx.dbUser!;

  if (!user.alias) {
    await ctx.reply("Please set your alias first with /start");
    return;
  }

  try {
    const { queryMany } = await import("../../../db");

    // Get all purchases for this user
    const purchases = await queryMany<any>(
      `SELECT * FROM archive_purchases
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT 20`,
      [user.id]
    );

    if (purchases.length === 0) {
      await ctx.reply(
        "📁 <b>Purchase History</b>\n\n" +
          "You haven't made any archive purchases yet.\n\n" +
          "Use /archive to view available files and pricing.",
        { parse_mode: "HTML" }
      );
      return;
    }

    // Build message
    let message = "📁 <b>Purchase History</b>\n\n";
    message += `Total purchases: ${purchases.length}\n\n`;

    for (const purchase of purchases.slice(0, 10)) {
      const purchaseDate = new Date(purchase.created_at);
      const fileCounts = JSON.parse(purchase.file_counts);
      const totalFiles = Object.values(fileCounts).reduce(
        (a: any, b: any) => a + b,
        0
      );

      // Status emoji
      const statusEmoji =
        purchase.delivery_status === "completed"
          ? "✅"
          : purchase.delivery_status === "failed"
          ? "❌"
          : purchase.delivery_status === "delivering"
          ? "⏳"
          : "⏸️";

      // Purchase type
      const typeLabel =
        purchase.purchase_type === "full" ? "Full Archive" : "Incremental";

      message += `${statusEmoji} <b>${typeLabel}</b>\n`;
      message += `📅 ${purchaseDate.toLocaleDateString()} ${purchaseDate.toLocaleTimeString()}\n`;
      message += `💰 ${purchase.total_stars} ⭐ | 📦 ${totalFiles} files\n`;

      if (purchase.delivery_status === "failed" && purchase.delivery_error) {
        message += `⚠️ Error: ${purchase.delivery_error}\n`;
      }

      message += `\n`;
    }

    if (purchases.length > 10) {
      message += `<i>Showing 10 of ${purchases.length} purchases</i>\n\n`;
    }

    message += `\n<i>💡 Use /archive to purchase more files</i>`;

    await ctx.reply(message, { parse_mode: "HTML" });

    logger.info(`User ${user.alias} viewed purchase history`, {
      userId: user.id,
      totalPurchases: purchases.length,
    });
  } catch (error) {
    logger.error("Error in /purchases command", { error, userId: user.id });
    await ctx.reply(
      "❌ An error occurred while retrieving your purchase history. Please try again later."
    );
  }
});

/**
 * /archive command - Purchase and download lobby archive (user version)
 */
userCommands.command("archive", async (ctx) => {
  const user = ctx.dbUser!;

  // Check if archive payments feature is enabled
  if (!config.archivePaymentsEnabled) {
    await ctx.reply("❌ The archive purchase feature is currently disabled.", {
      parse_mode: "HTML",
    });
    return;
  }

  if (!user.alias) {
    await ctx.reply("Please set your alias first with /start");
    return;
  }

  try {
    const { getArchiveFileCounts } = await import(
      "../../services/archiveService"
    );
    const {
      calculateArchivePrice,
      getLastArchivePurchase,
      getArchiveFileCountsSince,
    } = await import("../../services/paymentService");
    const { Markup } = await import("telegraf");

    // Get total file counts
    const allCounts = await getArchiveFileCounts();
    const totalFiles = Object.values(allCounts).reduce((a, b) => a + b, 0);

    if (totalFiles === 0) {
      await ctx.reply(
        "📁 <b>Archive Empty</b>\n\n" +
          "No media files have been sent to the lobby yet.",
        { parse_mode: "HTML" }
      );
      return;
    }

    // Check for previous purchase
    const lastPurchase = await getLastArchivePurchase(user.id);

    // Calculate full archive price
    const fullPrice = calculateArchivePrice(allCounts);

    // Build message
    let message = "📁 <b>Lobby Archive</b>\n\n";
    message += "<b>📊 Available Files:</b>\n\n";
    message += `📸 Photos: ${allCounts.photo || 0}\n`;
    message += `🎥 Videos: ${allCounts.video || 0}\n`;
    message += `📄 Documents: ${allCounts.document || 0}\n`;
    message += `🎵 Audio: ${allCounts.audio || 0}\n`;
    message += `🎙️ Voice: ${allCounts.voice || 0}\n`;
    message += `🎬 GIFs: ${allCounts.animation || 0}\n`;
    message += `📹 Video Notes: ${allCounts.video_note || 0}\n`;
    message += `🎨 Stickers: ${allCounts.sticker || 0}\n\n`;
    message += `━━━━━━━━━━━━━━━━━━━━\n`;
    message += `<b>Total Files:</b> ${totalFiles}\n\n`;

    // Pricing breakdown
    message += "<b>💰 Full Archive Price:</b>\n";
    for (const [type, price] of Object.entries(fullPrice.breakdown)) {
      message += `  • ${type}: ${price} ⭐\n`;
    }
    message += `\n<b>Total:</b> ${fullPrice.total} ⭐ Telegram Stars\n\n`;

    // Buttons array
    const buttons: any[][] = [];

    // Full archive button
    buttons.push([
      Markup.button.callback(
        `💎 Buy Full Archive (${fullPrice.total} ⭐)`,
        `buy_archive:full`
      ),
    ]);

    // Category buttons - show each category with files
    const categoryButtons: any[][] = [];
    const categoryLabels: Record<string, string> = {
      photo: "📸 Photos",
      video: "🎥 Videos",
      document: "📄 Documents",
      audio: "🎵 Audio",
      voice: "🎙️ Voice",
      animation: "🎬 GIFs",
      video_note: "📹 Video Notes",
      sticker: "🎨 Stickers",
    };

    for (const [type, count] of Object.entries(allCounts)) {
      if (count > 0) {
        const categoryPrice = calculateArchivePrice({ [type]: count });
        const label = categoryLabels[type] || type;
        categoryButtons.push([
          Markup.button.callback(
            `${label} (${count}) - ${categoryPrice.total} ⭐`,
            `buy_archive:category:${type}`
          ),
        ]);
      }
    }

    buttons.push(...categoryButtons);

    // Incremental option if user has previous purchase
    if (lastPurchase) {
      const lastPurchaseDate = new Date(lastPurchase.created_at);
      const newCounts = await getArchiveFileCountsSince(lastPurchaseDate);
      const newTotal = Object.values(newCounts).reduce((a, b) => a + b, 0);

      if (newTotal > 0) {
        const incrementalPrice = calculateArchivePrice(newCounts);

        message += `\n<b>🔄 New Since Last Purchase:</b>\n`;
        message += `Last purchase: ${lastPurchaseDate.toLocaleDateString()}\n`;
        message += `New files: ${newTotal}\n`;
        message += `Price: ${incrementalPrice.total} ⭐\n\n`;

        buttons.push([
          Markup.button.callback(
            `📥 Buy Incremental (${incrementalPrice.total} ⭐)`,
            `buy_archive:incremental`
          ),
        ]);
      } else {
        message += `\n<i>ℹ️ No new files since your last purchase (${lastPurchaseDate.toLocaleDateString()})</i>\n\n`;
      }
    }

    // Add voucher redemption button
    buttons.push([
      Markup.button.callback("🎟️ Have a voucher code?", "voucher:enter"),
    ]);

    message += `\n<i>💡 One-time download. Each purchase requires a new payment.</i>`;

    await ctx.reply(message, {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
    });

    logger.info(`User ${user.alias} viewed archive pricing`, {
      userId: user.id,
      totalFiles,
      fullPrice: fullPrice.total,
    });
  } catch (error) {
    logger.error("Error in /archive command", { error, userId: user.id });
    await ctx.reply(
      "❌ An error occurred while retrieving archive information. Please try again later."
    );
  }
});
