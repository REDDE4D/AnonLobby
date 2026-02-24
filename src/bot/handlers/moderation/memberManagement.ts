import { Composer } from "telegraf";
import { BotContext } from "../../middleware/auth";
import {
  getUserByAlias,
  getActiveMembersForList,
  getInactiveMembersForList,
  getBannedMembers,
  getTotalBannedCount,
  findSimilarAliases,
} from "../../services/user";
import { getUserInfoForMod } from "../../services/statsService";
import {
  createUserInfoKeyboard,
  createMemberListKeyboard,
  escapeHtml,
} from "../../../utils/telegram";
import { logger } from "../../../utils/logger";
import { logCriticalError } from "../../../utils/auditLog";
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
  const [activeMembers, inactiveMembers, bannedCount] = await Promise.all([
    getActiveMembersForList(),
    getInactiveMembersForList(),
    getTotalBannedCount(),
  ]);

  return {
    active: activeMembers.length,
    inactive: inactiveMembers.length,
    banned: bannedCount,
  };
}

/**
 * Helper function to get members by tab type
 */
async function getMembersByTab(
  tab: "active" | "inactive" | "banned"
): Promise<
  Array<{
    id: number;
    alias: string;
    role: import("../../../types/database").UserRole;
    is_whitelisted: boolean;
  }>
> {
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
    .map((u) => ({
      id: u.id,
      alias: u.alias!,
      role: u.role,
      is_whitelisted: u.is_whitelisted,
    }))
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
      `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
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
 * /checkblocked command - Check for blocked/deleted users (queued)
 */
memberManagementHandler.command("checkblocked", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply("❌ This command is only available to admins.");
    return;
  }

  const user = ctx.dbUser!;

  try {
    // Enqueue the admin operation job
    const { enqueueAdminOpsJob } = await import("../../../queue");

    const result = await enqueueAdminOpsJob({
      adminUserId: user.id,
      adminChatId: ctx.chat!.id,
      adminAlias: user.alias!,
      operation: "checkBlocked",
      createdAt: Date.now(),
    });

    if (result.success) {
      await ctx.reply(
        "✅ <b>Check Blocked Users - Job Queued</b>\n\n" +
          `Your request has been queued for processing.\n\n` +
          `Job ID: <code>${result.jobId}</code>\n\n` +
          `You will receive the results shortly. The bot will remain responsive while this processes in the background.`,
        { parse_mode: "HTML" }
      );

      logger.info(`Admin ${user.alias} queued checkBlocked operation`, {
        jobId: result.jobId,
      });
    } else {
      throw new Error(result.error || "Failed to enqueue job");
    }
  } catch (error) {
    logger.error("Error enqueueing checkBlocked job", { error });
    await logCriticalError("Failed to enqueue checkBlocked job", {
      admin: user.alias,
      error: error instanceof Error ? error.message : String(error),
    }).catch(() => {});

    await ctx.reply(
      "❌ An error occurred while queueing the operation. Check the logs for details.",
      { parse_mode: "HTML" }
    );
  }
});
