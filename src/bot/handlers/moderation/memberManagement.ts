import { Composer } from "telegraf";
import { BotContext } from "../../middleware/auth";
import {
  getUserByAlias,
  getAllUsers,
  getActiveMembersForList,
  getInactiveMembersForList,
  getBannedMembers,
  findSimilarAliases,
} from "../../services/user";
import { getUserInfoForMod } from "../../services/statsService";
import {
  createUserInfoKeyboard,
  createMemberListKeyboard,
  escapeHtml,
} from "../../../utils/telegram";
import { logger } from "../../../utils/logger";
import { auditAdminAction, logCriticalError } from "../../../utils/auditLog";
import {
  createProgressBar,
  shouldUpdateProgress,
} from "../../../utils/progressBar";
import { isMod, isAdmin, getAliasFromReply } from "./shared";

export const memberManagementHandler = new Composer<BotContext>();

/**
 * Helper function to get member counts for all tabs
 */
async function getMemberCounts(): Promise<{
  active: number;
  inactive: number;
  banned: number;
}> {
  const [activeMembers, inactiveMembers, bannedMembers] = await Promise.all([
    getActiveMembersForList(),
    getInactiveMembersForList(),
    getBannedMembers(),
  ]);

  return {
    active: activeMembers.length,
    inactive: inactiveMembers.length,
    banned: bannedMembers.length,
  };
}

/**
 * Helper function to get members by tab type
 */
async function getMembersByTab(
  tab: "active" | "inactive" | "banned"
): Promise<Array<{ id: number; alias: string }>> {
  let members;
  switch (tab) {
    case "active":
      members = await getActiveMembersForList();
      break;
    case "inactive":
      members = await getInactiveMembersForList();
      break;
    case "banned":
      members = await getBannedMembers();
      break;
  }

  return members
    .filter((u) => u.alias !== null)
    .map((u) => ({ id: u.id, alias: u.alias! }))
    .sort((a, b) => a.alias.localeCompare(b.alias)); // Sort alphabetically
}

/**
 * Helper function to create tab buttons for members list
 */
async function createTabButtons(
  currentTab: "active" | "inactive" | "banned"
): Promise<ReturnType<typeof import("telegraf").Markup.button.callback>[]> {
  const { Markup } = await import("telegraf");
  const counts = await getMemberCounts();

  return [
    Markup.button.callback(
      `${currentTab === "active" ? "●" : "○"} Active (${counts.active})`,
      `members_tab:active:0`
    ),
    Markup.button.callback(
      `${currentTab === "inactive" ? "●" : "○"} Inactive (${counts.inactive})`,
      `members_tab:inactive:0`
    ),
    Markup.button.callback(
      `${currentTab === "banned" ? "●" : "○"} Banned (${counts.banned})`,
      `members_tab:banned:0`
    ),
  ];
}

/**
 * Helper function to get letter range groups for quick navigation
 */
function getLetterGroups(
  users: Array<{ alias: string }>
): Array<{ label: string; page: number }> {
  // Define letter ranges
  const ranges = [
    { label: "A-E", start: "A", end: "E" },
    { label: "F-J", start: "F", end: "J" },
    { label: "K-O", start: "K", end: "O" },
    { label: "P-T", start: "P", end: "T" },
    { label: "U-Z", start: "U", end: "Z" },
  ];

  const rangeGroups: Array<{ label: string; page: number }> = [];

  ranges.forEach((range) => {
    // Find the first user whose alias starts with a letter in this range
    for (let i = 0; i < users.length; i++) {
      const firstLetter = users[i].alias[0].toUpperCase();
      if (firstLetter >= range.start && firstLetter <= range.end) {
        rangeGroups.push({
          label: range.label,
          page: Math.floor(i / 10),
        });
        break; // Only add the first occurrence of this range
      }
    }
  });

  return rangeGroups;
}

/**
 * /user command - Show detailed information about a user
 */
memberManagementHandler.command("user", async (ctx) => {
  if (!isMod(ctx)) {
    await ctx.reply(
      "❌ This command is only available to moderators and admins."
    );
    return;
  }

  const args = ctx.message.text.split(" ").slice(1);

  // Check if this is a reply to a message
  let targetAlias: string | null = null;
  if (args.length === 0) {
    const replyResult = await getAliasFromReply(ctx);
    if (replyResult.alias) {
      targetAlias = replyResult.alias;
    } else if (replyResult.errorMessage) {
      await ctx.reply(replyResult.errorMessage, { parse_mode: "HTML" });
      return;
    }
  } else {
    targetAlias = args.join(" ");
  }

  if (!targetAlias) {
    await ctx.reply(
      "❓ <b>User Info</b>\n\n" +
        "Usage: `/user <alias>` or reply to a message with `/user`\n\n" +
        "Shows detailed information about a user with moderation actions.",
      { parse_mode: "HTML" }
    );
    return;
  }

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

  const userInfo = await getUserInfoForMod(targetUser.id);
  if (!userInfo) {
    await ctx.reply("❌ Could not retrieve user information.");
    return;
  }

  await ctx.reply(userInfo, {
    parse_mode: "HTML",
    reply_markup: createUserInfoKeyboard(targetUser.id).reply_markup,
  });
});

/**
 * /members command - paginated member list with tabs (admin only)
 */
memberManagementHandler.command("members", async (ctx) => {
  if (!isMod(ctx)) {
    await ctx.reply(
      "❌ This command is only available to moderators and admins."
    );
    return;
  }

  const currentTab: "active" | "inactive" | "banned" = "active"; // Default tab
  const page = 0;

  // Get members for current tab
  const users = await getMembersByTab(currentTab);

  const totalPages = Math.ceil(users.length / 10);

  if (users.length === 0) {
    await ctx.reply("No members found in this category.");
    return;
  }

  const { Markup } = await import("telegraf");
  const keyboard = createMemberListKeyboard(
    users,
    page,
    totalPages,
    currentTab
  );

  // Create tab buttons
  const tabButtons = await createTabButtons(currentTab);

  // Create letter range buttons (all in one row since we have at most 5)
  const letterGroups = getLetterGroups(users);
  const letterButtons =
    letterGroups.length > 0
      ? [
          letterGroups.map((lg) =>
            Markup.button.callback(
              lg.label,
              `jump_to_letter:${currentTab}:${lg.page}`
            )
          ),
        ]
      : [];

  // Tab label for header
  const tabLabel = currentTab.charAt(0).toUpperCase() + currentTab.slice(1);

  // Add all buttons together
  const allButtons = [
    tabButtons,
    ...letterButtons,
    ...keyboard.reply_markup.inline_keyboard,
    [Markup.button.callback("🔍 Search Members", "search_members")],
  ];

  await ctx.reply(
    `👥 <b>Lobby Members - ${tabLabel}</b>\n` +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n` +
      `Total: <b>${users.length}</b> members (sorted A-Z)\n\n` +
      `Quick jump by letter or click an alias:`,
    {
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: allButtons,
      },
    }
  );
});

/**
 * /checkblocked command - Check for blocked/deleted users
 */
memberManagementHandler.command("checkblocked", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply("❌ This command is only available to admins.");
    return;
  }

  const user = ctx.dbUser!;

  // Send initial status message
  const statusMsg = await ctx.reply(
    "🔍 <b>Checking for Blocked/Deleted Users...</b>\n\n" +
      "This may take a moment. Please wait...",
    { parse_mode: "HTML" }
  );

  try {
    const allUsers = await getAllUsers();
    const blockedOrDeleted: Array<{
      name: string;
      username: string | null;
      telegramId: number;
      alias: string | null;
      status: "blocked" | "deleted" | "deactivated" | "unreachable";
    }> = [];

    let checked = 0;
    let lastUpdate = 0;
    const startTime = Date.now();

    // Test each user
    for (const testUser of allUsers) {
      checked++;

      // Update progress with visual progress bar
      if (shouldUpdateProgress(checked, allUsers.length, lastUpdate)) {
        lastUpdate = checked;
        try {
          const progressBar = createProgressBar(
            checked,
            allUsers.length,
            15,
            true,
            startTime
          );

          await ctx.telegram.editMessageText(
            ctx.chat!.id,
            statusMsg.message_id,
            undefined,
            `🔍 <b>Checking for Blocked/Deleted Users...</b>\n\n` +
              `${progressBar}\n` +
              `Found: ${blockedOrDeleted.length} inaccessible`,
            { parse_mode: "HTML" }
          );
        } catch (error) {
          // Ignore edit errors (message might be too old)
        }
      }

      try {
        // Try to send a test message (chat action) - this catches more issues than getChat()
        // Use sendChatAction as it's lightweight and reveals delivery issues
        await ctx.telegram.sendChatAction(testUser.telegram_id, "typing");

        // Small delay after successful test to avoid rate limits
        await new Promise((resolve) => setTimeout(resolve, 50));
      } catch (error: unknown) {
        // Determine the type of error
        let status: "blocked" | "deleted" | "deactivated" | "unreachable" =
          "blocked";

        const errorMsg = (
          error instanceof Error ? error.message : String(error)
        ).toLowerCase();
        const errorDescription = (
          error &&
          typeof error === "object" &&
          "response" in error &&
          error.response &&
          typeof error.response === "object" &&
          "description" in error.response
            ? String(error.response.description)
            : ""
        ).toLowerCase();

        if (
          errorMsg.includes("user is deactivated") ||
          errorDescription.includes("user is deactivated")
        ) {
          status = "deactivated";
        } else if (
          errorMsg.includes("user not found") ||
          errorMsg.includes("chat not found") ||
          errorDescription.includes("user not found") ||
          errorDescription.includes("chat not found")
        ) {
          status = "deleted";
        } else if (
          errorMsg.includes("bot was blocked") ||
          errorMsg.includes("user is deactivated") ||
          errorDescription.includes("bot was blocked")
        ) {
          status = "blocked";
        } else {
          // Other delivery failures (network, privacy settings, etc.)
          status = "unreachable";
        }

        // Construct name from available data
        const nameParts = [];
        if (testUser.first_name) nameParts.push(testUser.first_name);
        if (testUser.last_name) nameParts.push(testUser.last_name);
        const name = nameParts.length > 0 ? nameParts.join(" ") : "Unknown";

        blockedOrDeleted.push({
          name,
          username: testUser.username || null,
          telegramId: testUser.telegram_id,
          alias: testUser.alias,
          status,
        });

        logger.info(`Found ${status} user`, {
          telegramId: testUser.telegram_id,
          name,
          alias: testUser.alias,
          error: errorMsg || errorDescription,
        });
      }

      // Small delay to avoid rate limits
      if (checked % 20 === 0) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }

    // Generate report
    let report = `🔍 <b>Blocked/Deleted Users Report</b>\n`;
    report += `━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n`;
    report += `Checked: ${allUsers.length} users\n`;
    report += `Found: ${blockedOrDeleted.length} inaccessible\n\n`;

    if (blockedOrDeleted.length === 0) {
      report += `✅ All users are accessible!`;
    } else {
      // Group by status
      const blocked = blockedOrDeleted.filter((u) => u.status === "blocked");
      const deleted = blockedOrDeleted.filter((u) => u.status === "deleted");
      const deactivated = blockedOrDeleted.filter(
        (u) => u.status === "deactivated"
      );
      const unreachable = blockedOrDeleted.filter(
        (u) => u.status === "unreachable"
      );

      if (blocked.length > 0) {
        report += `🚫 <b>Blocked Bot (${blocked.length})</b>\n`;
        blocked.forEach((u) => {
          const usernameStr = u.username ? `@${u.username}` : "No username";
          const aliasStr = u.alias ? ` (${escapeHtml(u.alias)})` : "";
          report += `• ${escapeHtml(u.name)} - ${usernameStr}${aliasStr}\n`;
          report += `  ID: <code>${u.telegramId}</code>\n`;
        });
        report += `\n`;
      }

      if (deleted.length > 0) {
        report += `❌ <b>Deleted Account (${deleted.length})</b>\n`;
        deleted.forEach((u) => {
          const usernameStr = u.username ? `@${u.username}` : "No username";
          const aliasStr = u.alias ? ` (${escapeHtml(u.alias)})` : "";
          report += `• ${escapeHtml(u.name)} - ${usernameStr}${aliasStr}\n`;
          report += `  ID: <code>${u.telegramId}</code>\n`;
        });
        report += `\n`;
      }

      if (deactivated.length > 0) {
        report += `⚠️ <b>Deactivated Account (${deactivated.length})</b>\n`;
        deactivated.forEach((u) => {
          const usernameStr = u.username ? `@${u.username}` : "No username";
          const aliasStr = u.alias ? ` (${escapeHtml(u.alias)})` : "";
          report += `• ${escapeHtml(u.name)} - ${usernameStr}${aliasStr}\n`;
          report += `  ID: <code>${u.telegramId}</code>\n`;
        });
        report += `\n`;
      }

      if (unreachable.length > 0) {
        report += `📵 <b>Unreachable (${unreachable.length})</b>\n`;
        report += `<i>Privacy settings, network issues, or other delivery problems</i>\n`;
        unreachable.forEach((u) => {
          const usernameStr = u.username ? `@${u.username}` : "No username";
          const aliasStr = u.alias ? ` (${escapeHtml(u.alias)})` : "";
          report += `• ${escapeHtml(u.name)} - ${usernameStr}${aliasStr}\n`;
          report += `  ID: <code>${u.telegramId}</code>\n`;
        });
      }
    }

    // Delete status message and send final report
    try {
      await ctx.telegram.deleteMessage(ctx.chat!.id, statusMsg.message_id);
    } catch (error) {
      // Ignore delete errors
    }

    // Store scan results in cache for deletion callbacks
    const { storeCheckBlockedResults } = await import(
      "../callbacks/checkBlockedCallbacks"
    );
    const scanId = await storeCheckBlockedResults(
      user.telegram_id,
      blockedOrDeleted
    );

    // Create inline keyboard with delete options
    const { Markup } = await import("telegraf");
    const buttons: any[][] = [];

    // Group counts
    const blocked = blockedOrDeleted.filter((u) => u.status === "blocked");
    const deleted = blockedOrDeleted.filter((u) => u.status === "deleted");
    const deactivated = blockedOrDeleted.filter(
      (u) => u.status === "deactivated"
    );
    const unreachable = blockedOrDeleted.filter(
      (u) => u.status === "unreachable"
    );

    if (blockedOrDeleted.length > 0) {
      // Individual category buttons
      if (blocked.length > 0) {
        buttons.push([
          Markup.button.callback(
            `🗑️ Delete Blocked (${blocked.length})`,
            `delete_blocked:${scanId}:blocked`
          ),
        ]);
      }
      if (deleted.length > 0) {
        buttons.push([
          Markup.button.callback(
            `🗑️ Delete Deleted (${deleted.length})`,
            `delete_blocked:${scanId}:deleted`
          ),
        ]);
      }
      if (deactivated.length > 0) {
        buttons.push([
          Markup.button.callback(
            `🗑️ Delete Deactivated (${deactivated.length})`,
            `delete_blocked:${scanId}:deactivated`
          ),
        ]);
      }
      if (unreachable.length > 0) {
        buttons.push([
          Markup.button.callback(
            `🗑️ Delete Unreachable (${unreachable.length})`,
            `delete_blocked:${scanId}:unreachable`
          ),
        ]);
      }

      // Delete all button
      buttons.push([
        Markup.button.callback(
          `🗑️ Delete All Inaccessible (${blockedOrDeleted.length})`,
          `delete_blocked:${scanId}:all`
        ),
      ]);
    }

    // Split report if it's too long (Telegram has a 4096 character limit)
    if (report.length > 4000) {
      const parts = [];
      let currentPart = "";
      const lines = report.split("\n");

      for (const line of lines) {
        if (currentPart.length + line.length + 1 > 4000) {
          parts.push(currentPart);
          currentPart = line + "\n";
        } else {
          currentPart += line + "\n";
        }
      }
      if (currentPart) parts.push(currentPart);

      // Send each part (only add buttons to last part)
      for (let i = 0; i < parts.length; i++) {
        const isLastPart = i === parts.length - 1;
        await ctx.reply(
          i === 0
            ? parts[i]
            : `<b>Blocked/Deleted Users (continued ${i + 1}/${
                parts.length
              })</b>\n\n${parts[i]}`,
          {
            parse_mode: "HTML",
            ...(isLastPart && buttons.length > 0
              ? { reply_markup: Markup.inlineKeyboard(buttons).reply_markup }
              : {}),
          }
        );
      }
    } else {
      await ctx.reply(report, {
        parse_mode: "HTML",
        ...(buttons.length > 0
          ? { reply_markup: Markup.inlineKeyboard(buttons).reply_markup }
          : {}),
      });
    }

    // Log the action
    await auditAdminAction(
      user.alias!,
      "Checked Blocked/Deleted Users",
      `Found ${blockedOrDeleted.length} inaccessible out of ${allUsers.length} users`
    );

    logger.info(`Admin ${user.alias} checked for blocked/deleted users`, {
      totalUsers: allUsers.length,
      blockedOrDeletedCount: blockedOrDeleted.length,
    });
  } catch (error) {
    logger.error("Error checking blocked/deleted users", { error });
    await logCriticalError("Failed to check blocked/deleted users", {
      admin: user.alias,
      error: error instanceof Error ? error.message : String(error),
    }).catch(() => {});

    await ctx.reply(
      "❌ An error occurred while checking users. Check the logs for details.",
      { parse_mode: "HTML" }
    );
  }
});
