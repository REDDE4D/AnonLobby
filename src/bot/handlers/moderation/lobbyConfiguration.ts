import { Composer } from "telegraf";
import { BotContext } from "../../middleware/auth";
import { getAllUsers } from "../../services/user";
import { logger } from "../../../utils/logger";
import { auditAdminAction } from "../../../utils/auditLog";
import { config } from "../../../utils/config";
import { sendMessageRateLimited } from "../../services/rateLimit";
import {
  createProgressBar,
  shouldUpdateProgress,
} from "../../../utils/progressBar";
import { isAdmin } from "./shared";

export const lobbyConfigurationHandler = new Composer<BotContext>();

/**
 * /announce command - send announcement to all users (admin only)
 */
lobbyConfigurationHandler.command("announce", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply("❌ This command is only available to admins.");
    return;
  }

  const user = ctx.dbUser!;

  const parts = ctx.message.text.split(" ").slice(1);

  if (parts.length === 0) {
    await ctx.reply(
      "❓ <b>Announce</b>\n\n" +
        "Usage: `/announce <message>`\n\n" +
        "Sends an announcement to all active lobby members.\n" +
        "The message will be formatted beautifully and pinned in each user's chat.",
      { parse_mode: "HTML" }
    );
    return;
  }

  const announcement = parts.join(" ");
  // Only get users with aliases (active lobby members)
  const users = await getAllUsers();
  const activeUsers = users.filter((u) => u.alias && !u.is_banned);

  let sentCount = 0;
  let failCount = 0;
  let pinnedCount = 0;

  // Send initial status message
  const statusMsg = await ctx.reply(
    "📢 <b>Sending Announcement...</b>\n\n" +
      "This may take a moment. Please wait...",
    { parse_mode: "HTML" }
  );

  try {
    // Create visually attractive announcement message
    const formattedAnnouncement =
      `╔════════════════════════╗\n` +
      `   🔔 <b>ANNOUNCEMENT</b> 🔔\n` +
      `╚════════════════════════╝\n\n` +
      `<b>📣 From: ${config.lobbyName}</b>\n` +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n` +
      `${announcement}\n\n` +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
      `<i>📌 This message has been pinned for your attention</i>`;

    let lastUpdate = 0;
    const startTime = Date.now();

    for (const u of activeUsers) {
      try {
        const sentMessage = await sendMessageRateLimited(
          ctx.telegram,
          u.telegram_id,
          formattedAnnouncement,
          { parse_mode: "HTML" }
        );
        sentCount++;

        // Update progress with visual progress bar
        if (shouldUpdateProgress(sentCount, activeUsers.length, lastUpdate)) {
          lastUpdate = sentCount;
          try {
            const progressBar = createProgressBar(
              sentCount,
              activeUsers.length,
              20,
              true,
              startTime
            );

            await ctx.telegram.editMessageText(
              ctx.chat!.id,
              statusMsg.message_id,
              undefined,
              `📢 <b>Sending Announcement...</b>\n\n` +
                `${progressBar}\n\n` +
                `📊 <b>Statistics:</b>\n` +
                `  ✓ Sent: ${sentCount}\n` +
                `  📌 Pinned: ${pinnedCount}\n` +
                `  ✗ Failed: ${failCount}`,
              { parse_mode: "HTML" }
            );
          } catch (error) {
            // Ignore edit errors (message might be too old)
          }
        }

        // Try to pin the message in the user's chat
        try {
          await ctx.telegram.pinChatMessage(
            u.telegram_id,
            sentMessage.message_id,
            { disable_notification: true }
          );
          pinnedCount++;
        } catch (pinError) {
          // Pinning may fail if user hasn't started chat with bot or disabled notifications
          logger.debug(`Could not pin message for user ${u.id}`, { pinError });
        }
      } catch (error) {
        failCount++;
        logger.debug(`Failed to send announcement to user ${u.id}`, { error });
      }
    }

    // Update status message with final results
    await ctx.telegram.editMessageText(
      ctx.chat!.id,
      statusMsg.message_id,
      undefined,
      `✅ <b>Announcement Delivered!</b>\n\n` +
        `📊 <b>Statistics:</b>\n` +
        `  • Total active users: ${activeUsers.length}\n` +
        `  • Successfully sent: ${sentCount}\n` +
        `  • Pinned in chats: ${pinnedCount}\n` +
        `  • Failed: ${failCount}`,
      { parse_mode: "HTML" }
    );

    await auditAdminAction(
      user.alias!,
      "Announcement Sent",
      announcement.substring(0, 100) + (announcement.length > 100 ? "..." : "")
    );

    logger.info(`Announcement sent by ${user.telegram_id}`, {
      sentCount,
      pinnedCount,
      failCount,
      activeUsers: activeUsers.length,
    });
  } catch (error) {
    logger.error("Error sending announcement", { error });
    await ctx.reply("❌ An error occurred while sending the announcement.");
  }
});

/**
 * /editrules command - Manage lobby rules (admin only)
 */
lobbyConfigurationHandler.command("editrules", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply("❌ This command is only available to admins.");
    return;
  }

  const { getAllRules } = await import("../../services/rulesService");
  const { Markup } = await import("telegraf");

  const rules = await getAllRules();

  let message = "📜 <b>Edit Lobby Rules</b>\n\n";
  message += "Click on a rule to edit it, or add a new rule:\n\n";

  const buttons = [];

  for (const rule of rules) {
    const status = rule.is_active ? "✅" : "❌";
    buttons.push([
      Markup.button.callback(
        `${status} ${rule.icon} ${rule.title}`,
        `edit_rule:${rule.id}`
      ),
    ]);
  }

  buttons.push([Markup.button.callback("➕ Add New Rule", "add_rule")]);

  await ctx.reply(message, {
    parse_mode: "HTML",
    reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
  });
});

/**
 * /editwelcome command - Manage welcome message (admin only)
 */
lobbyConfigurationHandler.command("editwelcome", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply("❌ This command is only available to admins.");
    return;
  }

  const { getActiveWelcomeMessage } = await import(
    "../../services/welcomeService"
  );
  const { Markup } = await import("telegraf");

  const welcomeMessage = await getActiveWelcomeMessage();

  let message = "👋 <b>Edit Welcome Message</b>\n\n";

  if (welcomeMessage) {
    message += `<b>Current Welcome Message:</b>\n${welcomeMessage.message}\n\n`;
    message += "Click below to edit the welcome message:";
  } else {
    message +=
      "No welcome message configured yet.\n\nClick below to create one:";
  }

  const buttons = [];

  if (welcomeMessage) {
    buttons.push([
      Markup.button.callback(
        "✏️ Edit Message",
        `edit_welcome:${welcomeMessage.id}`
      ),
    ]);
  } else {
    buttons.push([
      Markup.button.callback("➕ Add Welcome Message", "add_welcome"),
    ]);
  }

  await ctx.reply(message, {
    parse_mode: "HTML",
    reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
  });
});
