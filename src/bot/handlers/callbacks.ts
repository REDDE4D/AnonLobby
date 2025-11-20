import { Composer } from "telegraf";
import { BotContext } from "../middleware/auth";
import {
  auditApprovalAction,
  auditModAction,
  logCriticalError,
} from "../../utils/auditLog";
import { delay } from "../../utils/time";
import { config } from "../../utils/config";
import {
  getUserByAlias,
  getAllUsers,
  getUserById,
  getActiveMembersForList,
  getInactiveMembersForList,
  getBannedMembers,
  findSimilarAliases,
} from "../services/userService";
import {
  issueWarning,
  issueKick,
  issueBan,
  deleteLastWarning,
  deleteLastKick,
  deleteLastBan,
} from "../services/moderationService";
import { toggleBlock } from "../services/blockService";
import { getUserInfoForMod } from "../services/statsService";
import {
  createUserInfoKeyboard,
  createMemberListKeyboard,
  escapeHtml,
} from "../../utils/telegram";
import { logger, logModAction } from "../../utils/logger";
import {
  getPendingApproval,
  updateApprovalStatus,
} from "../services/approvalService";
import { sendMessageRateLimited } from "../services/rateLimitService";
import { LRUCache } from "../../utils/lruCache";

// Timing constants for rate limiting
const MEDIA_GROUP_BATCH_DELAY_MS = 500; // Delay between media group batches
const INDIVIDUAL_MEDIA_DELAY_MS = 300; // Delay between individual media items
const DELETION_BATCH_DELAY_MS = 100; // Delay every 10 message deletions

export const callbacksHandler = new Composer<BotContext>();

/**
 * Check if user has moderation permissions (mod or admin)
 * Returns true if authorized, false otherwise
 */
function hasModerationPermission(user: any): boolean {
  return user.role === "mod" || user.role === "admin";
}

/**
 * Check if user has admin permissions
 * Returns true if authorized, false otherwise
 */
function hasAdminPermission(user: any): boolean {
  return user.role === "admin";
}

/**
 * Send a moderation notification to all lobby members
 */
async function sendLobbyNotification(
  telegram: any,
  message: string
): Promise<void> {
  try {
    const allUsers = await getAllUsers();
    const activeUsers = allUsers.filter((u) => u.alias && !u.is_banned);

    for (const recipient of activeUsers) {
      try {
        await sendMessageRateLimited(telegram, recipient.telegram_id, message, {
          parse_mode: "HTML",
        });
      } catch (error) {
        logger.error("Failed to send lobby notification", {
          error,
          recipientId: recipient.id,
        });
      }
    }
  } catch (error) {
    logger.error("Failed to send lobby notifications", { error });
  }
}

// Session storage for rule editing (icon selection + text input)
// Using LRU cache with 15-minute TTL to prevent memory leaks
interface RuleEditSession {
  icon: string;
  ruleId?: number; // undefined for new rules
}
const ruleEditSessions = new LRUCache<number, RuleEditSession>({
  maxSize: 1000,
  ttlMs: 15 * 60 * 1000, // 15 minutes
});

// Session storage for custom warning reasons from flags
// Using LRU cache with 15-minute TTL to prevent memory leaks
interface FlagWarningSession {
  alias: string;
  flagId: number;
}
const flagWarningSessionsMap = new LRUCache<number, FlagWarningSession>({
  maxSize: 1000,
  ttlMs: 15 * 60 * 1000, // 15 minutes
});

// Storage for approval media message IDs (for cleanup after decision)
// Key: approvalId -> array of message IDs sent to admin group
// Using LRU cache with 24-hour TTL
const approvalMediaMessages = new LRUCache<number, number[]>({
  maxSize: 5000,
  ttlMs: 24 * 60 * 60 * 1000, // 24 hours
});

// Session storage for member search
// Using LRU cache with 15-minute TTL for search sessions
const memberSearchSessions = new LRUCache<number, boolean>({
  maxSize: 1000,
  ttlMs: 15 * 60 * 1000, // 15 minutes
});

// Start automatic cleanup for all session caches
ruleEditSessions.startAutoCleanup();
flagWarningSessionsMap.startAutoCleanup();
approvalMediaMessages.startAutoCleanup();
memberSearchSessions.startAutoCleanup();

/**
 * Safely answer a callback query, handling timeout errors gracefully
 * Telegram callback queries expire after a certain time, and attempting to answer
 * an expired query will throw a "query is too old" error
 */
async function safeAnswerCallback(
  ctx: BotContext,
  text?: string,
  showAlert = false
): Promise<void> {
  try {
    await ctx.answerCbQuery(text, { show_alert: showAlert });
  } catch (error) {
    // Check if this is a "query is too old" error
    const errorMessage = error instanceof Error ? error.message : String(error);
    if (
      errorMessage.includes("query is too old") ||
      errorMessage.includes("query ID is invalid")
    ) {
      logger.debug("Callback query expired, skipping answer", {
        text,
        userId: ctx.from?.id,
      });
      return; // Silently ignore expired queries
    }
    // Re-throw other errors
    throw error;
  }
}

/**
 * Handle leave confirmation callback
 */
callbacksHandler.action("confirm_leave", async (ctx) => {
  const user = ctx.dbUser!;

  if (!user.alias) {
    await safeAnswerCallback(ctx, "You haven't joined yet");
    return;
  }

  try {
    // Import deleteUser function
    const { deleteUser } = await import("../services/userService");

    // Delete the user and all their data
    const deleted = await deleteUser(user.id);

    if (!deleted) {
      await safeAnswerCallback(ctx, "❌ Failed to leave", true);
      await ctx.editMessageText(
        `❌ <b>Error</b>\n\n` +
          `An error occurred while trying to leave. Please try again or contact an admin.`,
        { parse_mode: "HTML" }
      );
      return;
    }

    await safeAnswerCallback(ctx, "You have left the lobby");

    // Edit the original message to confirm
    await ctx.editMessageText(
      `👋 <b>Goodbye!</b>\n\n` +
        `You have successfully left ${config.lobbyName}.\n\n` +
        `All your data has been permanently deleted:\n` +
        `• Your account and alias\n` +
        `• All your messages\n` +
        `• Your reputation and statistics\n\n` +
        `You can always rejoin by using /start again.\n\n` +
        `Thank you for being part of the lobby! 💫`,
      { parse_mode: "HTML" }
    );

    logger.info(`User ${user.telegram_id} (${user.alias}) left the lobby`);
  } catch (error) {
    logger.error("Error processing leave request", {
      error,
      userId: user.id,
    });
    await safeAnswerCallback(ctx, "❌ An error occurred", true);
    await ctx.editMessageText(
      `❌ <b>Error</b>\n\n` +
        `An unexpected error occurred. Please try again later.`,
      { parse_mode: "HTML" }
    );
  }
});

/**
 * Handle leave cancellation callback
 */
callbacksHandler.action("cancel_leave", async (ctx) => {
  await safeAnswerCallback(ctx, "Leave cancelled");

  await ctx.editMessageText(
    `✅ <b>Cancelled</b>\n\n` + `You're still a member of ${config.lobbyName}!`,
    { parse_mode: "HTML" }
  );
});

/**
 * Handle warn callback
 */
callbacksHandler.action(/^warn:(\d+)$/, async (ctx) => {
  const userId = parseInt(ctx.match[1], 10);
  const user = ctx.dbUser!;

  // Authorization check: only mods and admins can issue warnings
  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized: moderator access required");
    logger.warn("Unauthorized warn attempt", {
      userId: user.id,
      role: user.role,
      targetUserId: userId,
    });
    return;
  }

  if (isNaN(userId)) {
    await safeAnswerCallback(ctx, "Invalid user ID");
    return;
  }

  const targetUser = await getUserById(userId);
  if (!targetUser) {
    await safeAnswerCallback(ctx, "User not found");
    return;
  }

  const alias = targetUser.alias || "Unknown";

  // Prompt for reason (simplified - just use default)
  const reason = "Warning issued via moderation panel";

  try {
    const result = await issueWarning(targetUser.id, user.id, reason);
    const { getUserWarnings } = await import("../services/moderationService");
    const warningCount = await getUserWarnings(targetUser.id);

    // Notify target
    try {
      await sendMessageRateLimited(
        ctx.telegram,
        targetUser.telegram_id,
        `⚠️ <b>Warning Issued</b>\n\n` +
          `Reason: ${reason}\n\n` +
          `Warnings: ${warningCount.length}/3\n\n` +
          (result.autoBanned
            ? `🚫 You have been automatically banned for 24 hours for accumulating 3 warnings. You may return after the ban expires.\n\n`
            : ``) +
          `Please review the rules with /rules`,
        { parse_mode: "HTML" }
      );
    } catch (e) {
      // User may have blocked bot
    }

    // Send notification to lobby
    await sendLobbyNotification(
      ctx.telegram,
      `⚠️ <b>Moderation Action</b>\n\n` +
        `User: ${escapeHtml(alias)}\n` +
        `Action: Warning issued\n` +
        `Reason: ${escapeHtml(reason)}\n` +
        `Warnings: ${warningCount.length}/3` +
        (result.autoBanned
          ? `\n\n🚫 User was automatically banned for 24 hours for accumulating 3 warnings.`
          : ``)
    );

    await safeAnswerCallback(
      ctx,
      `✅ Warning issued to ${alias}` +
        (result.autoBanned ? `. User was auto-banned for 24h for 3 warnings.` : ``)
    );
    logModAction(user.telegram_id, targetUser.telegram_id, "warn", reason);
  } catch (error) {
    logger.error("Error in warn callback", { error });
    await logCriticalError(`Failed to issue warning via callback to ${alias}`, {
      moderator: user.alias,
      targetAlias: alias,
      reason,
      error: error instanceof Error ? error.message : String(error),
    }).catch(() => {});
    await safeAnswerCallback(ctx, "❌ Error issuing warning");
  }
});

/**
 * Handle kick callback
 */
callbacksHandler.action(/^kick:(\d+)$/, async (ctx) => {
  const userId = parseInt(ctx.match[1], 10);
  const user = ctx.dbUser!;

  // Authorization check: only mods and admins can kick users
  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized: moderator access required");
    logger.warn("Unauthorized kick attempt", {
      userId: user.id,
      role: user.role,
      targetUserId: userId,
    });
    return;
  }

  if (isNaN(userId)) {
    await safeAnswerCallback(ctx, "Invalid user ID");
    return;
  }

  const targetUser = await getUserById(userId);
  if (!targetUser) {
    await safeAnswerCallback(ctx, "User not found");
    return;
  }

  const alias = targetUser.alias || "Unknown";

  const reason = "Kicked via moderation panel";

  try {
    await issueKick(targetUser.id, user.id, reason);

    // Notify target
    try {
      await sendMessageRateLimited(
        ctx.telegram,
        targetUser.telegram_id,
        `👢 <b>You Have Been Kicked</b>\n\n` +
          `Reason: ${reason}\n\n` +
          `You can rejoin by sending /start`,
        { parse_mode: "HTML" }
      );
    } catch (e) {
      // Ignore
    }

    // Send notification to lobby
    await sendLobbyNotification(
      ctx.telegram,
      `👢 <b>Moderation Action</b>\n\n` +
        `User: ${escapeHtml(alias)}\n` +
        `Action: Kicked\n` +
        `Reason: ${escapeHtml(reason)}`
    );

    await safeAnswerCallback(ctx, `✅ ${alias} has been kicked`);
    logModAction(user.telegram_id, targetUser.telegram_id, "kick", reason);
  } catch (error) {
    logger.error("Error in kick callback", { error });
    await logCriticalError(`Failed to kick user via callback: ${alias}`, {
      moderator: user.alias,
      targetAlias: alias,
      reason,
      error: error instanceof Error ? error.message : String(error),
    }).catch(() => {});
    await safeAnswerCallback(ctx, "❌ Error issuing kick");
  }
});

/**
 * Handle ban callback
 */
callbacksHandler.action(/^ban:(\d+)$/, async (ctx) => {
  const userId = parseInt(ctx.match[1], 10);
  const user = ctx.dbUser!;

  // Authorization check: only mods and admins can ban users
  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized: moderator access required");
    logger.warn("Unauthorized ban attempt", {
      userId: user.id,
      role: user.role,
      targetUserId: userId,
    });
    return;
  }

  if (isNaN(userId)) {
    await safeAnswerCallback(ctx, "Invalid user ID");
    return;
  }

  const targetUser = await getUserById(userId);
  if (!targetUser) {
    await safeAnswerCallback(ctx, "User not found");
    return;
  }

  const alias = targetUser.alias || "Unknown";

  const reason = "Banned via moderation panel";

  try {
    await issueBan(targetUser.id, user.id, reason);

    // Notify target
    try {
      await sendMessageRateLimited(
        ctx.telegram,
        targetUser.telegram_id,
        `🚫 <b>You Have Been Banned</b>\n\n` + `Reason: ${reason}`,
        { parse_mode: "HTML" }
      );
    } catch (e) {
      // Ignore
    }

    // Send notification to lobby
    await sendLobbyNotification(
      ctx.telegram,
      `🚫 <b>Moderation Action</b>\n\n` +
        `User: ${escapeHtml(alias)}\n` +
        `Action: Banned\n` +
        `Reason: ${escapeHtml(reason)}`
    );

    await safeAnswerCallback(ctx, `✅ ${alias} has been banned`);
    logModAction(user.telegram_id, targetUser.telegram_id, "ban", reason);
  } catch (error) {
    logger.error("Error in ban callback", { error });
    await logCriticalError(`Failed to ban user via callback: ${alias}`, {
      moderator: user.alias,
      targetAlias: alias,
      reason,
      error: error instanceof Error ? error.message : String(error),
    }).catch(() => {});
    await safeAnswerCallback(ctx, "❌ Error issuing ban");
  }
});

/**
 * Handle mute callback - prompts for duration and reason
 */
callbacksHandler.action(/^mute:(\d+)$/, async (ctx) => {
  const userId = parseInt(ctx.match[1], 10);
  const user = ctx.dbUser!;

  // Authorization check: only mods and admins can mute users
  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized: moderator access required");
    logger.warn("Unauthorized mute attempt", {
      userId: user.id,
      role: user.role,
      targetUserId: userId,
    });
    return;
  }

  if (isNaN(userId)) {
    await safeAnswerCallback(ctx, "Invalid user ID");
    return;
  }

  const targetUser = await getUserById(userId);
  if (!targetUser) {
    await safeAnswerCallback(ctx, "User not found");
    return;
  }

  const alias = targetUser.alias || "Unknown";

  await ctx.answerCbQuery();

  await ctx.reply(
    `🔇 <b>Mute User: ${alias}</b>\n\n` +
      `Please use the command:\n` +
      `<code>/mute ${alias} &lt;duration&gt; [reason]</code>\n\n` +
      `Duration examples:\n` +
      `• <code>/mute ${alias} 5m spam</code>\n` +
      `• <code>/mute ${alias} 2h harassment</code>\n` +
      `• <code>/mute ${alias} 1d inappropriate content</code>\n` +
      `• <code>/mute ${alias} 1w repeated violations</code>`,
    { parse_mode: "HTML" }
  );
});

/**
 * Handle unmute callback
 */
callbacksHandler.action(/^unmute:(\d+)$/, async (ctx) => {
  const userId = parseInt(ctx.match[1], 10);
  const user = ctx.dbUser!;

  // Authorization check: only mods and admins can unmute users
  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized: moderator access required");
    logger.warn("Unauthorized unmute attempt", {
      userId: user.id,
      role: user.role,
      targetUserId: userId,
    });
    return;
  }

  if (isNaN(userId)) {
    await safeAnswerCallback(ctx, "Invalid user ID");
    return;
  }

  const targetUser = await getUserById(userId);
  if (!targetUser) {
    await safeAnswerCallback(ctx, "User not found");
    return;
  }

  const alias = targetUser.alias || "Unknown";

  try {
    const { getUserActiveMute, unmuteUser } = await import(
      "../services/moderationService"
    );

    // Check if user is muted
    const activeMute = await getUserActiveMute(targetUser.id);
    if (!activeMute) {
      await safeAnswerCallback(ctx, `${alias} is not currently muted`);
      return;
    }

    const success = await unmuteUser(targetUser.id);

    if (success) {
      // Notify target user
      try {
        await sendMessageRateLimited(
          ctx.telegram,
          targetUser.telegram_id,
          `🔊 <b>You Have Been Unmuted</b>\n\n` +
            `You can now send messages to the lobby again.`,
          { parse_mode: "HTML" }
        );
      } catch (e) {
        // Ignore
      }

      // Send notification to lobby
      await sendLobbyNotification(
        ctx.telegram,
        `🔊 <b>Moderation Action</b>\n\n` +
          `User: ${escapeHtml(alias)}\n` +
          `Action: Unmuted\n` +
          `User can now send messages again`
      );

      await safeAnswerCallback(ctx, `✅ ${alias} has been unmuted`);
      logModAction(user.telegram_id, targetUser.telegram_id, "unmute");
      await auditModAction(
        user.alias!,
        alias,
        "User Unmuted",
        "Mute removed via callback"
      );
    } else {
      await safeAnswerCallback(ctx, `❌ Failed to unmute ${alias}`);
    }
  } catch (error) {
    logger.error("Error in unmute callback", { error });
    await logCriticalError(`Failed to unmute user via callback: ${alias}`, {
      moderator: user.alias,
      targetAlias: alias,
      error: error instanceof Error ? error.message : String(error),
    }).catch(() => {});
    await safeAnswerCallback(ctx, "❌ Error unmuting user");
  }
});

/**
 * Handle block/unblock callback
 */
callbacksHandler.action(/^block:(\d+)$/, async (ctx) => {
  const userId = parseInt(ctx.match[1], 10);
  const user = ctx.dbUser!;

  if (isNaN(userId)) {
    await safeAnswerCallback(ctx, "Invalid user ID");
    return;
  }

  const targetUser = await getUserById(userId);
  if (!targetUser) {
    await safeAnswerCallback(ctx, "User not found");
    return;
  }

  const alias = targetUser.alias || "Unknown";

  if (targetUser.id === user.id) {
    await safeAnswerCallback(ctx, "❌ Cannot block yourself");
    return;
  }

  try {
    const nowBlocked = await toggleBlock(user.id, targetUser.id);

    if (nowBlocked) {
      await safeAnswerCallback(ctx, `🚷 Blocked ${alias}`);
    } else {
      await safeAnswerCallback(ctx, `✅ Unblocked ${alias}`);
    }
  } catch (error) {
    logger.error("Error in block callback", { error });
    await logCriticalError(`Failed to toggle block via callback for ${alias}`, {
      user: user.alias,
      targetAlias: alias,
      error: error instanceof Error ? error.message : String(error),
    }).catch(() => {});
    await safeAnswerCallback(ctx, "❌ Error toggling block");
  }
});

/**
 * Handle delete warning callback
 */
callbacksHandler.action(/^delwarn:(.+)$/, async (ctx) => {
  const alias = ctx.match[1];

  const targetUser = await getUserByAlias(alias);
  if (!targetUser) {
    await safeAnswerCallback(ctx, "User not found");
    return;
  }

  try {
    const success = await deleteLastWarning(targetUser.id);

    if (success) {
      await safeAnswerCallback(ctx, `✅ Warning deleted for ${alias}`);
    } else {
      await safeAnswerCallback(ctx, `❌ No warnings found for ${alias}`);
    }
  } catch (error) {
    logger.error("Error in delwarn callback", { error });
    await safeAnswerCallback(ctx, "❌ Error deleting warning");
  }
});

/**
 * Handle delete kick callback
 */
callbacksHandler.action(/^delkick:(.+)$/, async (ctx) => {
  const alias = ctx.match[1];

  const targetUser = await getUserByAlias(alias);
  if (!targetUser) {
    await safeAnswerCallback(ctx, "User not found");
    return;
  }

  try {
    const success = await deleteLastKick(targetUser.id);

    if (success) {
      await safeAnswerCallback(ctx, `✅ Kick deleted for ${alias}`);
    } else {
      await safeAnswerCallback(ctx, `❌ No kicks found for ${alias}`);
    }
  } catch (error) {
    logger.error("Error in delkick callback", { error });
    await safeAnswerCallback(ctx, "❌ Error deleting kick");
  }
});

/**
 * Handle delete ban callback
 */
callbacksHandler.action(/^delban:(.+)$/, async (ctx) => {
  const alias = ctx.match[1];

  const targetUser = await getUserByAlias(alias);
  if (!targetUser) {
    await safeAnswerCallback(ctx, "User not found");
    return;
  }

  try {
    const success = await deleteLastBan(targetUser.id);

    if (success) {
      await safeAnswerCallback(ctx, `✅ Ban deleted for ${alias}`);
    } else {
      await safeAnswerCallback(ctx, `❌ No bans found for ${alias}`);
    }
  } catch (error) {
    logger.error("Error in delban callback", { error });
    await safeAnswerCallback(ctx, "❌ Error deleting ban");
  }
});

/**
 * Handle user info callback (from member list)
 */
callbacksHandler.action(/^userinfo:(.+)$/, async (ctx) => {
  const alias = ctx.match[1];

  const targetUser = await getUserByAlias(alias);
  if (!targetUser) {
    await safeAnswerCallback(ctx, "User not found");
    return;
  }

  const userInfo = await getUserInfoForMod(targetUser.id);
  if (!userInfo) {
    await safeAnswerCallback(ctx, "Error retrieving user info");
    return;
  }

  try {
    await ctx.editMessageText(userInfo, {
      parse_mode: "HTML",
      reply_markup: createUserInfoKeyboard(targetUser.id).reply_markup,
    });
    await safeAnswerCallback(ctx);
  } catch (error) {
    logger.error("Error in userinfo callback", { error });
    await safeAnswerCallback(ctx, "Error displaying user info");
  }
});

/**
 * Handle user info callback from member list (with back button)
 */
callbacksHandler.action(/^userinfo_from_list:(.+):(\d+):(.+)$/, async (ctx) => {
  const alias = ctx.match[1];
  const page = parseInt(ctx.match[2]);
  const currentTab = ctx.match[3] as "active" | "inactive" | "banned";

  const targetUser = await getUserByAlias(alias);
  if (!targetUser) {
    await safeAnswerCallback(ctx, "User not found");
    return;
  }

  const userInfo = await getUserInfoForMod(targetUser.id);
  if (!userInfo) {
    await safeAnswerCallback(ctx, "Error retrieving user info");
    return;
  }

  try {
    await ctx.editMessageText(userInfo, {
      parse_mode: "HTML",
      reply_markup: createUserInfoKeyboard(targetUser.id, false, true, page, currentTab)
        .reply_markup,
    });
    await safeAnswerCallback(ctx);
  } catch (error) {
    logger.error("Error in userinfo_from_list callback", { error });
    await safeAnswerCallback(ctx, "Error displaying user info");
  }
});

/**
 * Handle back to members callback
 */
callbacksHandler.action(/^back_to_members:(.+):(\d+)$/, async (ctx) => {
  const currentTab = ctx.match[1] as "active" | "inactive" | "banned";
  const page = parseInt(ctx.match[2]);

  try {
    // Get counts for all tabs
    const counts = await getMemberCountsForCallbacks();

    // Get members for current tab
    const users = await getMembersByTabForCallbacks(currentTab);

    const totalPages = Math.ceil(users.length / 10);

    const { Markup } = await import("telegraf");
    const keyboard = createMemberListKeyboard(
      users,
      page,
      totalPages,
      currentTab
    );

    // Create tab buttons
    const tabButtons = [
      Markup.button.callback(
        `${currentTab === "active" ? "●" : "○"} Active (${counts.active})`,
        `members_tab:active:0`
      ),
      Markup.button.callback(
        `${currentTab === "inactive" ? "●" : "○"} Inactive (${
          counts.inactive
        })`,
        `members_tab:inactive:0`
      ),
      Markup.button.callback(
        `${currentTab === "banned" ? "●" : "○"} Banned (${counts.banned})`,
        `members_tab:banned:0`
      ),
    ];

    // Create letter range buttons (all in one row since we have at most 5)
    const letterGroups = getLetterGroupsForCallbacks(users);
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

    await ctx.editMessageText(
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
    await safeAnswerCallback(ctx);
  } catch (error) {
    logger.error("Error in back_to_members callback", { error });
    await safeAnswerCallback(ctx, "Error returning to members list");
  }
});

/**
 * Handle member list pagination
 */
callbacksHandler.action(/^members:(.+):(\d+)$/, async (ctx) => {
  const currentTab = ctx.match[1] as "active" | "inactive" | "banned";
  const page = parseInt(ctx.match[2]);

  try {
    // Get counts for all tabs
    const counts = await getMemberCountsForCallbacks();

    // Get members for current tab
    const users = await getMembersByTabForCallbacks(currentTab);
    const totalPages = Math.ceil(users.length / 10);

    const { Markup } = await import("telegraf");
    const keyboard = createMemberListKeyboard(
      users,
      page,
      totalPages,
      currentTab
    );

    // Create tab buttons
    const tabButtons = [
      Markup.button.callback(
        `${currentTab === "active" ? "●" : "○"} Active (${counts.active})`,
        `members_tab:active:0`
      ),
      Markup.button.callback(
        `${currentTab === "inactive" ? "●" : "○"} Inactive (${
          counts.inactive
        })`,
        `members_tab:inactive:0`
      ),
      Markup.button.callback(
        `${currentTab === "banned" ? "●" : "○"} Banned (${counts.banned})`,
        `members_tab:banned:0`
      ),
    ];

    // Create letter range buttons (all in one row since we have at most 5)
    const letterGroups = getLetterGroupsForCallbacks(users);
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

    // Add all buttons together
    const allButtons = [
      tabButtons,
      ...letterButtons,
      ...keyboard.reply_markup.inline_keyboard,
      [Markup.button.callback("🔍 Search Members", "search_members")],
    ];

    await ctx.editMessageReplyMarkup({
      inline_keyboard: allButtons,
    });
    await safeAnswerCallback(ctx, `Page ${page + 1}/${totalPages}`);
  } catch (error) {
    logger.error("Error in members pagination", { error });
    await safeAnswerCallback(ctx, "Error loading page");
  }
});

/**
 * Handle jump to letter callback
 */
callbacksHandler.action(/^jump_to_letter:(.+):(\d+)$/, async (ctx) => {
  const currentTab = ctx.match[1] as "active" | "inactive" | "banned";
  const page = parseInt(ctx.match[2]);

  try {
    // Get counts for all tabs
    const counts = await getMemberCountsForCallbacks();

    // Get members for current tab
    const users = await getMembersByTabForCallbacks(currentTab);
    const totalPages = Math.ceil(users.length / 10);

    const { Markup } = await import("telegraf");
    const keyboard = createMemberListKeyboard(
      users,
      page,
      totalPages,
      currentTab
    );

    // Create tab buttons
    const tabButtons = [
      Markup.button.callback(
        `${currentTab === "active" ? "●" : "○"} Active (${counts.active})`,
        `members_tab:active:0`
      ),
      Markup.button.callback(
        `${currentTab === "inactive" ? "●" : "○"} Inactive (${
          counts.inactive
        })`,
        `members_tab:inactive:0`
      ),
      Markup.button.callback(
        `${currentTab === "banned" ? "●" : "○"} Banned (${counts.banned})`,
        `members_tab:banned:0`
      ),
    ];

    // Create letter range buttons (all in one row since we have at most 5)
    const letterGroups = getLetterGroupsForCallbacks(users);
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

    // Add all buttons together
    const allButtons = [
      tabButtons,
      ...letterButtons,
      ...keyboard.reply_markup.inline_keyboard,
      [Markup.button.callback("🔍 Search Members", "search_members")],
    ];

    await ctx.editMessageReplyMarkup({
      inline_keyboard: allButtons,
    });
    await safeAnswerCallback(ctx, `Jumped to page ${page + 1}`);
  } catch (error) {
    logger.error("Error in jump_to_letter callback", { error });
    await safeAnswerCallback(ctx, "Error jumping to letter");
  }
});

/**
 * Handle tab switching in members list
 */
callbacksHandler.action(
  /^members_tab:(active|inactive|banned):(\d+)$/,
  async (ctx) => {
    const currentTab = ctx.match[1] as "active" | "inactive" | "banned";
    const page = parseInt(ctx.match[2]);

    try {
      // Get counts for all tabs
      const counts = await getMemberCountsForCallbacks();

      // Get members for current tab
      const users = await getMembersByTabForCallbacks(currentTab);

      const totalPages = Math.ceil(users.length / 10);

      if (users.length === 0) {
        await safeAnswerCallback(ctx, "No members in this category");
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
      const tabButtons = [
        Markup.button.callback(
          `${currentTab === "active" ? "●" : "○"} Active (${counts.active})`,
          `members_tab:active:0`
        ),
        Markup.button.callback(
          `${currentTab === "inactive" ? "●" : "○"} Inactive (${
            counts.inactive
          })`,
          `members_tab:inactive:0`
        ),
        Markup.button.callback(
          `${currentTab === "banned" ? "●" : "○"} Banned (${counts.banned})`,
          `members_tab:banned:0`
        ),
      ];

      // Create letter range buttons (all in one row since we have at most 5)
      const letterGroups = getLetterGroupsForCallbacks(users);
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

      await ctx.editMessageText(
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
      await safeAnswerCallback(ctx, `Switched to ${tabLabel}`);
    } catch (error) {
      logger.error("Error in members_tab callback", { error });
      await safeAnswerCallback(ctx, "Error switching tabs");
    }
  }
);

/**
 * Helper function to get letter range groups for callbacks
 */
function getLetterGroupsForCallbacks(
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
 * Helper function to get member counts for all tabs
 */
async function getMemberCountsForCallbacks(): Promise<{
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
async function getMembersByTabForCallbacks(
  tab: "active" | "inactive" | "banned"
) {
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
    .map((u) => ({ alias: u.alias! }))
    .sort((a, b) => a.alias.localeCompare(b.alias));
}

/**
 * Handle search members button
 */
callbacksHandler.action("search_members", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin" && user.role !== "mod") {
    await safeAnswerCallback(ctx, "❌ Mod/Admin only");
    return;
  }

  const userId = ctx.from?.id;
  if (userId) {
    memberSearchSessions.set(userId, true);
  }

  await safeAnswerCallback(ctx, "🔍 Enter search term");
  await ctx.reply(
    `🔍 <b>Search Members</b>\n` +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n` +
      `Send the alias or part of it to search.\n\n` +
      `Type /cancel to cancel.`,
    { parse_mode: "HTML" }
  );
});

/**
 * Handle view media callback
 */
callbacksHandler.action(/^viewmedia:(\d+):(\d+)$/, async (ctx) => {
  const userId = parseInt(ctx.match[1]);
  const approvalId = parseInt(ctx.match[2]);

  logger.debug(
    `View media callback triggered: userId=${userId}, approvalId=${approvalId}`
  );

  try {
    const approval = await getPendingApproval(approvalId);
    if (!approval) {
      await safeAnswerCallback(ctx, "❌ Approval request not found");
      return;
    }

    const user = await getUserById(userId);
    if (!user) {
      await safeAnswerCallback(ctx, "❌ User not found");
      return;
    }

    const messageIds = JSON.parse(approval.message_ids) as number[];
    logger.debug(`Fetching ${messageIds.length} messages for viewing`);

    await safeAnswerCallback(
      ctx,
      `📱 Viewing ${messageIds.length} media items from ${user.alias}`
    );

    // Get the actual messages from the database
    const { getMessagesByIds } = await import("../services/mediaService");
    const messages = await getMessagesByIds(messageIds);

    if (messages.length === 0) {
      await ctx.telegram.sendMessage(
        ctx.chat!.id,
        `❌ <b>No Media Found</b>\n\n` +
          `Could not retrieve media for user ${user.alias}.\n` +
          `User ID: ${user.id}`,
        { parse_mode: "HTML" }
      );
      return;
    }

    // Send header message
    const sendOptions: { parse_mode: "HTML"; message_thread_id?: number } = {
      parse_mode: "HTML",
    };
    const message = ctx.callbackQuery?.message;
    const threadId =
      message && "message_thread_id" in message
        ? (message as any).message_thread_id
        : undefined;
    if (threadId) {
      sendOptions.message_thread_id = threadId;
    }

    const headerMsg = await ctx.telegram.sendMessage(
      ctx.chat!.id,
      `📱 <b>Initial Media from ${escapeHtml(user.alias!)}</b>\n\n` +
        `👤 User ID: ${user.id}\n` +
        `📊 Total items: ${messages.length}\n` +
        `📅 Submitted: ${new Date(
          messages[0].created_at
        ).toLocaleString()}\n\n` +
        `⬇️ <i>Media files below:</i>`,
      sendOptions
    );

    // Track message IDs for cleanup
    const sentMessageIds: number[] = [headerMsg.message_id];

    // Group messages that can be sent as media groups
    const mediaGroupTypes = ["photo", "video", "document"];
    const groupableMessages = messages.filter((m) =>
      mediaGroupTypes.includes(m.type)
    );
    const otherMessages = messages.filter(
      (m) => !mediaGroupTypes.includes(m.type)
    );

    // Send groupable media in batches of 10 (Telegram's limit)
    for (let i = 0; i < groupableMessages.length; i += 10) {
      const batch = groupableMessages.slice(i, i + 10);

      if (batch.length === 0) continue;

      try {
        // Build media group
        type MediaGroupItem = {
          type: "photo" | "video" | "document";
          media: string;
          caption?: string;
          parse_mode?: "HTML";
        };
        const mediaGroup: MediaGroupItem[] = [];
        for (let j = 0; j < batch.length; j++) {
          const message = batch[j];

          if (!message.file_data) {
            logger.warn(`Message ${message.id} has no file_data`);
            continue;
          }

          const fileData =
            typeof message.file_data === "string"
              ? JSON.parse(message.file_data)
              : message.file_data;

          const fileId = fileData.file_id;
          if (!fileId) {
            logger.warn(`Message ${message.id} has no file_id in file_data`);
            continue;
          }

          // Add caption to first item only
          const caption =
            j === 0 && message.caption ? message.caption : undefined;

          if (message.type === "photo") {
            mediaGroup.push({
              type: "photo" as const,
              media: fileId,
              caption,
              parse_mode: "HTML" as const,
            });
          } else if (message.type === "video") {
            mediaGroup.push({
              type: "video" as const,
              media: fileId,
              caption,
              parse_mode: "HTML" as const,
            });
          } else if (message.type === "document") {
            mediaGroup.push({
              type: "document" as const,
              media: fileId,
              caption,
              parse_mode: "HTML" as const,
            });
          }
        }

        if (mediaGroup.length > 0) {
          const mediaOptions: { message_thread_id?: number } = {};
          if (threadId) {
            mediaOptions.message_thread_id = threadId;
          }

          const sentMessages = await ctx.telegram.sendMediaGroup(
            ctx.chat!.id,
            mediaGroup as any, // Telegraf typing issue - this is correct
            mediaOptions
          );

          // Track all sent message IDs
          sentMessageIds.push(...sentMessages.map((m) => m.message_id));
          logger.debug(`Sent media group of ${mediaGroup.length} items`);

          // Add delay between batches to prevent rate limiting
          await delay(MEDIA_GROUP_BATCH_DELAY_MS);
        }
      } catch (error) {
        logger.error(`Failed to send media group batch`, {
          error: error instanceof Error ? error.message : error,
          batchSize: batch.length,
        });
      }
    }

    // Send non-groupable media individually (audio, voice, animation, video_note)
    for (const message of otherMessages) {
      if (!message.file_data) {
        logger.warn(`Message ${message.id} has no file_data`);
        continue;
      }

      const fileData =
        typeof message.file_data === "string"
          ? JSON.parse(message.file_data)
          : message.file_data;

      const fileId = fileData.file_id;
      if (!fileId) {
        logger.warn(`Message ${message.id} has no file_id in file_data`);
        continue;
      }

      try {
        const caption = message.caption || undefined;
        const mediaOptions: any = { caption };
        if (threadId) {
          mediaOptions.message_thread_id = threadId;
        }

        let sentMsg;
        switch (message.type) {
          case "audio":
            sentMsg = await ctx.telegram.sendAudio(
              ctx.chat!.id,
              fileId,
              mediaOptions
            );
            break;
          case "voice":
            sentMsg = await ctx.telegram.sendVoice(
              ctx.chat!.id,
              fileId,
              mediaOptions
            );
            break;
          case "animation":
            sentMsg = await ctx.telegram.sendAnimation(
              ctx.chat!.id,
              fileId,
              mediaOptions
            );
            break;
          case "video_note":
            sentMsg = await ctx.telegram.sendVideoNote(
              ctx.chat!.id,
              fileId,
              mediaOptions
            );
            break;
          default:
            logger.warn(`Unknown message type: ${message.type}`);
        }

        if (sentMsg) {
          sentMessageIds.push(sentMsg.message_id);
          logger.debug(`Sent ${message.type} file for message ${message.id}`);

          // Add delay between individual media items to prevent rate limiting
          await delay(INDIVIDUAL_MEDIA_DELAY_MS);
        }
      } catch (error) {
        logger.error(`Failed to send media file for message ${message.id}`, {
          error: error instanceof Error ? error.message : error,
          messageType: message.type,
        });
      }
    }

    // Store message IDs for cleanup after decision
    approvalMediaMessages.set(approvalId, sentMessageIds);

    logger.info(
      `Displayed ${messages.length} media files for approval ${approvalId} (${sentMessageIds.length} messages sent)`
    );
  } catch (error) {
    logger.error("Error in viewmedia callback", {
      error: error instanceof Error ? error.message : error,
      stack: error instanceof Error ? error.stack : undefined,
    });
    await safeAnswerCallback(ctx, "❌ Error viewing media");
  }
});

/**
 * Handle view flag content callback
 */
callbacksHandler.action(/^view_flag:(\d+)$/, async (ctx) => {
  const flagId = parseInt(ctx.match[1]);
  const user = ctx.dbUser!;

  if (user.role !== "admin" && user.role !== "mod") {
    await safeAnswerCallback(ctx, "❌ Admin/Mod only");
    return;
  }

  try {
    const { getFlagById } = await import("../services/flagService");
    const { getMessageById } = await import("../services/mediaService");
    const { getUserById } = await import("../services/userService");

    const flag = await getFlagById(flagId);
    if (!flag) {
      await safeAnswerCallback(ctx, "❌ Flag not found");
      return;
    }

    const message = await getMessageById(flag.message_id);
    if (!message) {
      await safeAnswerCallback(ctx, "❌ Flagged message not found");
      return;
    }

    const sender = await getUserById(message.sender_user_id);
    const flagger = await getUserById(flag.flagged_by_user_id);

    // Build header with flag details
    let header = `📋 <b>Flagged Content</b>\n\n`;
    header += `<b>Flag ID:</b> #${flag.id}\n`;
    header += `<b>Flagged by:</b> ${escapeHtml(flagger?.alias || "Unknown")}\n`;
    header += `<b>Sender:</b> ${escapeHtml(sender?.alias || "Unknown")}\n`;
    header += `<b>Type:</b> ${message.type}\n`;
    header += `<b>Date:</b> ${new Date(message.created_at).toLocaleString()}\n`;
    header += `<b>Reason:</b> ${escapeHtml(
      flag.reason || "No reason provided"
    )}`;

    const sendOptions: any = { parse_mode: "HTML" };
    const threadId = (ctx.callbackQuery?.message as any)?.message_thread_id;
    if (threadId) {
      sendOptions.message_thread_id = threadId;
    }

    // If it's a text message, send as text
    if (message.type === "text") {
      const fullMessage =
        header + `\n\n<b>Message:</b>\n${message.caption || "No text"}`;
      await ctx.telegram.sendMessage(ctx.chat!.id, fullMessage, sendOptions);
      await safeAnswerCallback(ctx, "✅ Content displayed");
      return;
    }

    // For media messages, send the actual media file
    if (message.file_data) {
      const fileData =
        typeof message.file_data === "string"
          ? JSON.parse(message.file_data)
          : message.file_data;

      const fileId = fileData.file_id;
      if (!fileId) {
        await ctx.telegram.sendMessage(
          ctx.chat!.id,
          header + `\n\n<i>Media file not available</i>`,
          sendOptions
        );
        await safeAnswerCallback(ctx, "⚠️ Media file not found");
        return;
      }

      // Add caption to the media
      const caption =
        header +
        (message.caption ? `\n\n<b>Caption:</b>\n${message.caption}` : "");
      const mediaOptions: any = { caption, parse_mode: "HTML" };
      if (threadId) {
        mediaOptions.message_thread_id = threadId;
      }

      // Send the appropriate media type
      try {
        switch (message.type) {
          case "photo":
            await ctx.telegram.sendPhoto(ctx.chat!.id, fileId, mediaOptions);
            break;
          case "video":
            await ctx.telegram.sendVideo(ctx.chat!.id, fileId, mediaOptions);
            break;
          case "document":
            await ctx.telegram.sendDocument(ctx.chat!.id, fileId, mediaOptions);
            break;
          case "audio":
            await ctx.telegram.sendAudio(ctx.chat!.id, fileId, mediaOptions);
            break;
          case "voice":
            await ctx.telegram.sendVoice(ctx.chat!.id, fileId, mediaOptions);
            break;
          case "animation":
            await ctx.telegram.sendAnimation(
              ctx.chat!.id,
              fileId,
              mediaOptions
            );
            break;
          case "video_note":
            await ctx.telegram.sendVideoNote(
              ctx.chat!.id,
              fileId,
              mediaOptions
            );
            break;
          default:
            await ctx.telegram.sendMessage(
              ctx.chat!.id,
              header + `\n\n<i>Unsupported media type: ${message.type}</i>`,
              sendOptions
            );
        }
        await safeAnswerCallback(ctx, "✅ Content displayed");
      } catch (error) {
        logger.error("Failed to send media file", {
          error,
          messageType: message.type,
        });
        await ctx.telegram.sendMessage(
          ctx.chat!.id,
          header + `\n\n<i>Failed to load media file</i>`,
          sendOptions
        );
        await safeAnswerCallback(ctx, "⚠️ Failed to load media");
      }
    } else {
      // No file data available
      await ctx.telegram.sendMessage(
        ctx.chat!.id,
        header + `\n\n<i>No media file data available</i>`,
        sendOptions
      );
      await safeAnswerCallback(ctx, "⚠️ No media data");
    }
  } catch (error) {
    logger.error("Error viewing flag content", { error, flagId });
    await safeAnswerCallback(ctx, "❌ Error viewing content");
  }
});

/**
 * Handle dismiss flag callback
 */
callbacksHandler.action(/^dismiss_flag:(\d+)$/, async (ctx) => {
  const flagId = parseInt(ctx.match[1]);
  const user = ctx.dbUser!;

  if (user.role !== "admin" && user.role !== "mod") {
    await safeAnswerCallback(ctx, "❌ Admin/Mod only");
    return;
  }

  try {
    const { updateFlagStatus } = await import("../services/flagService");
    await updateFlagStatus(flagId, "dismissed");

    await ctx.editMessageText(
      (ctx.callbackQuery?.message as any)?.text + "\n\n✅ <b>Dismissed</b>",
      { parse_mode: "HTML" }
    );
    await safeAnswerCallback(ctx, "✅ Flag dismissed");
    logger.info(`Flag ${flagId} dismissed by ${user.alias}`);
  } catch (error) {
    logger.error("Error dismissing flag", { error, flagId });
    await safeAnswerCallback(ctx, "❌ Error dismissing flag");
  }
});

/**
 * Handle warn from flag callback
 */
callbacksHandler.action(/^warn_from_flag:(\d+):(\d+)$/, async (ctx) => {
  const userId = parseInt(ctx.match[1], 10);
  const flagId = parseInt(ctx.match[2], 10);
  const user = ctx.dbUser!;

  // Authorization check: only mods and admins can perform moderation actions from flags
  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized: moderator access required");
    logger.warn("Unauthorized moderation from flag attempt", {
      userId: user.id,
      role: user.role,
      targetUserId: userId,
      flagId,
    });
    return;
  }

  if (isNaN(userId) || isNaN(flagId)) {
    await safeAnswerCallback(ctx, "Invalid callback data");
    return;
  }

  const targetUser = await getUserById(userId);
  if (!targetUser) {
    await safeAnswerCallback(ctx, "User not found");
    return;
  }

  const alias = targetUser.alias || "Unknown";
  const reason = "Content flagged as inappropriate";

  try {
    await issueWarning(targetUser.id, user.id, reason);

    // Update flag status
    const { updateFlagStatus } = await import("../services/flagService");
    await updateFlagStatus(flagId, "resolved");

    // Notify target
    try {
      await ctx.telegram.sendMessage(
        targetUser.telegram_id,
        `⚠️ <b>Warning Issued</b>\n\n` +
          `Reason: ${reason}\n\n` +
          `Please review the rules with /rules`,
        { parse_mode: "HTML" }
      );
    } catch (e) {
      // User may have blocked bot
    }

    await ctx.editMessageText(
      (ctx.callbackQuery?.message as any)?.text +
        `\n\n⚠️ <b>Warning issued to ${alias}</b>`,
      { parse_mode: "HTML" }
    );
    await safeAnswerCallback(ctx, `✅ Warning issued to ${alias}`);
    logModAction(user.telegram_id, targetUser.telegram_id, "warn", reason);
    logger.info(`Flag ${flagId} resolved - warning issued to ${alias}`);
  } catch (error) {
    logger.error("Error issuing warning from flag", { error });
    await safeAnswerCallback(ctx, "❌ Error issuing warning");
  }
});

/**
 * Handle custom warning from flag callback (asks for reason)
 */
callbacksHandler.action(/^warn_custom_flag:(\d+):(\d+)$/, async (ctx) => {
  const userId = parseInt(ctx.match[1], 10);
  const flagId = parseInt(ctx.match[2], 10);
  const user = ctx.dbUser!;

  // Authorization check: only mods and admins can perform moderation actions from flags
  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized: moderator access required");
    logger.warn("Unauthorized moderation from flag attempt", {
      userId: user.id,
      role: user.role,
      targetUserId: userId,
      flagId,
    });
    return;
  }

  if (isNaN(userId) || isNaN(flagId)) {
    await safeAnswerCallback(ctx, "Invalid callback data");
    return;
  }

  const targetUser = await getUserById(userId);
  if (!targetUser) {
    await safeAnswerCallback(ctx, "User not found");
    return;
  }

  const alias = targetUser.alias || "Unknown";

  // Store session for this moderator
  const moderatorId = ctx.from?.id;
  if (moderatorId) {
    flagWarningSessionsMap.set(moderatorId, { alias, flagId });
  }

  await safeAnswerCallback(ctx, "✏️ Send warning reason as your next message");

  // Send instruction message
  const sendOptions: any = { parse_mode: "HTML" };
  const threadId = (ctx.callbackQuery?.message as any)?.message_thread_id;
  if (threadId) {
    sendOptions.message_thread_id = threadId;
  }

  await ctx.telegram.sendMessage(
    ctx.chat!.id,
    `⚠️ <b>Custom Warning for ${escapeHtml(alias)}</b>\n\n` +
      `Please send the warning reason as your next message.\n\n` +
      `Type /cancel to cancel.`,
    sendOptions
  );
});

/**
 * Handle ban from flag callback
 */
callbacksHandler.action(/^ban_from_flag:(\d+):(\d+)$/, async (ctx) => {
  const userId = parseInt(ctx.match[1], 10);
  const flagId = parseInt(ctx.match[2], 10);
  const user = ctx.dbUser!;

  // Authorization check: only mods and admins can perform moderation actions from flags
  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized: moderator access required");
    logger.warn("Unauthorized moderation from flag attempt", {
      userId: user.id,
      role: user.role,
      targetUserId: userId,
      flagId,
    });
    return;
  }

  if (isNaN(userId) || isNaN(flagId)) {
    await safeAnswerCallback(ctx, "Invalid callback data");
    return;
  }

  const targetUser = await getUserById(userId);
  if (!targetUser) {
    await safeAnswerCallback(ctx, "User not found");
    return;
  }

  const alias = targetUser.alias || "Unknown";

  const reason = "Banned for flagged content";

  try {
    await issueBan(targetUser.id, user.id, reason);

    // Update flag status
    const { updateFlagStatus } = await import("../services/flagService");
    await updateFlagStatus(flagId, "resolved");

    // Notify target
    try {
      await ctx.telegram.sendMessage(
        targetUser.telegram_id,
        `🚫 <b>You Have Been Banned</b>\n\n` + `Reason: ${reason}`,
        { parse_mode: "HTML" }
      );
    } catch (e) {
      // Ignore
    }

    await ctx.editMessageText(
      (ctx.callbackQuery?.message as any)?.text +
        `\n\n🚫 <b>${alias} has been banned</b>`,
      { parse_mode: "HTML" }
    );
    await safeAnswerCallback(ctx, `✅ ${alias} has been banned`);
    logModAction(user.telegram_id, targetUser.telegram_id, "ban", reason);
    logger.info(`Flag ${flagId} resolved - ${alias} banned`);
  } catch (error) {
    logger.error("Error banning user from flag", { error });
    await safeAnswerCallback(ctx, "❌ Error issuing ban");
  }
});

/**
 * Handle noop (for display-only buttons)
 */
callbacksHandler.action("noop", async (ctx) => {
  await safeAnswerCallback(ctx);
});

/**
 * Handle admin help button
 */
callbacksHandler.action("admin_help", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin" && user.role !== "mod") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const adminHelpText =
    `🔧 <b>Admin & Moderator Commands</b>\n` +
    `━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n` +
    `<b>👥 User Management</b>\n` +
    `  /user &lt;alias&gt; - View user info + mod actions\n` +
    `  /warn &lt;alias&gt; [reason] - Issue warning\n` +
    `  /kick &lt;alias&gt; [reason] - Kick user\n` +
    `  /mute &lt;alias&gt; &lt;duration&gt; [reason] - Mute user\n` +
    `  /unmute &lt;alias&gt; - Unmute user\n` +
    `  /ban &lt;alias&gt; [reason] - Ban user\n` +
    `  /unban &lt;alias&gt; - Unban user\n\n` +
    `<b>🔇 Mute Durations</b>\n` +
    `  • 5m, 10m, 30m - Minutes\n` +
    `  • 1h, 2h, 12h - Hours\n` +
    `  • 1d, 3d, 7d - Days\n` +
    `  • 1w, 2w - Weeks\n\n` +
    `<b>🗑️ Action Management</b>\n` +
    `  /delwarn &lt;alias&gt; - Delete last warning\n` +
    `  /delkick &lt;alias&gt; - Delete last kick\n` +
    `  /delban &lt;alias&gt; - Delete last ban\n` +
    `  <i>Note: Use these in reply or with alias</i>\n\n` +
    `<b>🏛️ Lobby Management</b>\n` +
    `  /members - View all members (search available)\n` +
    `  /flags - View all open flags\n` +
    `  /announce &lt;message&gt; - Send pinned announcement to active users${
      user.role === "admin"
        ? "\n  /promote &lt;alias&gt; &lt;role&gt; - Change user role\n" +
          "  /whitelist &lt;alias&gt; - Add to whitelist\n" +
          "  /unwhitelist &lt;alias&gt; - Remove from whitelist\n" +
          "  /editrules - Manage lobby rules\n" +
          "  /editwelcome - Manage welcome message\n" +
          "  /delete - Delete a message (reply to msg)\n" +
          "  /msglink &lt;alias&gt; - Generate clickable link to message\n" +
          "  /checkblocked - Check for blocked/deleted users\n\n" +
          "<b>🧹 Topic Management (Admin Only)</b>\n" +
          "  /clearbotlog - Clear bot log topic\n" +
          "  /clearapprovals - Clear approvals topic\n" +
          "  /clearaudit - Clear audit log topic\n" +
          "  /clearflag - Clear flag topic"
        : ""
    }\n\n` +
    `<b>💡 Tips</b>\n` +
    `  • Use inline buttons for quick actions\n` +
    `  • Use search in /members to find users\n` +
    `  • All actions are logged automatically`;

  await ctx.editMessageText(adminHelpText, { parse_mode: "HTML" });
  await safeAnswerCallback(ctx);
});

/**
 * Helper function to cleanup approval media messages
 */
async function cleanupApprovalMedia(
  ctx: any,
  approvalId: number,
  chatId: number
): Promise<void> {
  const messageIds = approvalMediaMessages.get(approvalId);
  if (!messageIds || messageIds.length === 0) {
    logger.debug(`No media messages to cleanup for approval ${approvalId}`);
    return;
  }

  logger.debug(
    `Cleaning up ${messageIds.length} media messages for approval ${approvalId}`
  );

  // Delete all media messages
  for (const messageId of messageIds) {
    try {
      await ctx.telegram.deleteMessage(chatId, messageId);
    } catch (error) {
      // Ignore errors (message might already be deleted or too old)
      logger.debug(
        `Could not delete message ${messageId}: ${
          error instanceof Error ? error.message : error
        }`
      );
    }
  }

  // Remove from tracking
  approvalMediaMessages.delete(approvalId);
  logger.info(
    `Cleaned up ${messageIds.length} media messages for approval ${approvalId}`
  );
}

/**
 * Handle approve user callback
 * Format: approve:approvalId
 */
callbacksHandler.action(/^approve:(\d+)$/, async (ctx) => {
  const approvalId = parseInt(ctx.match[1]);
  const user = ctx.dbUser!;

  // Authorization check: only admins can approve users
  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized: admin access required");
    logger.warn("Unauthorized approval attempt", {
      userId: user.id,
      role: user.role,
      approvalId,
    });
    return;
  }

  logger.debug(
    `Approve callback triggered: approvalId=${approvalId}, user=${ctx.from?.id}`
  );

  try {
    // Get approval record
    const approval = await getPendingApproval(approvalId);
    if (!approval) {
      logger.warn(`Approval ${approvalId} not found`);
      await safeAnswerCallback(ctx, "❌ Approval request not found");
      return;
    }

    if (approval.status !== "pending") {
      logger.warn(`Approval ${approvalId} already ${approval.status}`);
      await safeAnswerCallback(ctx, `Already ${approval.status}`);
      return;
    }

    // Get user
    const user = await getUserById(approval.user_id);
    if (!user) {
      logger.warn(
        `User ${approval.user_id} not found for approval ${approvalId}`
      );
      await safeAnswerCallback(ctx, "❌ User not found");
      return;
    }

    logger.info(`Processing approval for user ${user.id} (${user.alias})`);

    // Update approval status with optimistic locking (race condition protection)
    const updatedApproval = await updateApprovalStatus(approvalId, "approved");
    if (!updatedApproval) {
      // Approval was already processed by another admin (race condition)
      logger.warn(
        `Approval ${approvalId} was already processed (race condition detected)`
      );
      await safeAnswerCallback(ctx, "⚠️ Already processed by another admin");
      return;
    }
    logger.debug(`Updated approval ${approvalId} status to approved`);

    // Log audit
    const adminAlias =
      ctx.dbUser?.alias || ctx.from?.username || `User ${ctx.from?.id}`;
    await auditApprovalAction(
      adminAlias,
      user.id,
      "approved",
      user.alias || undefined,
      user.telegram_id
    );

    // Update the message IMMEDIATELY (before relaying media)
    try {
      logger.debug(
        `Editing approval message, chat=${ctx.chat?.id}, message=${ctx.callbackQuery?.message?.message_id}`
      );

      await ctx.editMessageText(
        `✅ <b>Approved</b>\n\n` +
          `👤 User: ${escapeHtml(user.alias || "Not set")}\n` +
          `🆔 User ID: ${user.id}\n` +
          `📱 Telegram ID: ${user.telegram_id}\n\n` +
          `Approved by: @${ctx.from?.username || ctx.from?.id}\n\n` +
          `<i>Relaying initial media to lobby...</i>`,
        { parse_mode: "HTML" }
      );
      logger.debug(`Successfully edited approval message`);
    } catch (e) {
      logger.error("Failed to edit approval message", {
        error: e instanceof Error ? e.message : e,
        errorType: e instanceof Error ? e.constructor.name : typeof e,
        chatId: ctx.chat?.id,
        messageId: ctx.callbackQuery?.message?.message_id,
      });
    }

    // Answer callback IMMEDIATELY
    await safeAnswerCallback(ctx, "✅ User approved");
    logger.info(
      `✅ User ${user.id} (${user.alias}) approved by ${
        ctx.from?.username || ctx.from?.id
      }`
    );

    // Cleanup media messages
    if (ctx.chat?.id) {
      await cleanupApprovalMedia(ctx, approvalId, ctx.chat.id);
    }

    // Notify user and relay media ASYNCHRONOUSLY (don't block the callback response)
    // This allows the next approval to be processed immediately
    (async () => {
      try {
        // Notify user with welcome message and rules
        try {
          const { getActiveRules, formatRulesMessage } = await import(
            "../services/rulesService"
          );
          const { getActiveWelcomeMessage, formatWelcomeMessage } =
            await import("../services/welcomeService");
          const rules = await getActiveRules();
          const rulesText = formatRulesMessage(rules);
          const welcomeMessage = await getActiveWelcomeMessage();
          const welcomeText = formatWelcomeMessage(welcomeMessage);

          await ctx.telegram.sendMessage(
            user.telegram_id,
            `✅ <b>Welcome to the Lobby!</b>\n\n` +
              `Your initial media submissions have been approved.\n\n` +
              `Your initial media is being relayed to the lobby now!\n\n` +
              `━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n` +
              welcomeText +
              `\n\n━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n` +
              rulesText,
            { parse_mode: "HTML" }
          );
          logger.debug(
            `Notified user ${user.id} of approval with welcome message and rules`
          );
        } catch (e) {
          logger.error("Failed to notify approved user", {
            userId: user.id,
            error: e instanceof Error ? e.message : e,
          });
        }

        // Relay user's initial media to the lobby
        const { getMessagesByIds } = await import("../services/mediaService");
        const { getRecipientsForRelay } = await import(
          "../services/userService"
        );
        const { getRankEmoji } = await import("../services/rankService");
        const { formatMediaCaption } = await import("../../utils/telegram");

        const messageIds = JSON.parse(approval.message_ids) as number[];
        const messages = await getMessagesByIds(messageIds);

        if (messages.length > 0) {
          const recipients = await getRecipientsForRelay(user.id);
          const rankEmoji = getRankEmoji(user.reputation);
          const alias = user.alias!;

          logger.info(
            `Relaying ${messages.length} initial media to ${recipients.length} recipients for approved user ${user.alias}`
          );

          // Group messages that can be sent as media groups
          const mediaGroupTypes = ["photo", "video", "document"];
          const groupableMessages = messages.filter((m) =>
            mediaGroupTypes.includes(m.type)
          );
          const otherMessages = messages.filter(
            (m) => !mediaGroupTypes.includes(m.type)
          );

          // Relay groupable media in batches of 10 to all recipients (including sender)
          const allRecipients = [...recipients, user];

          for (const recipient of allRecipients) {
            // Send groupable media in batches
            for (let i = 0; i < groupableMessages.length; i += 10) {
              const batch = groupableMessages.slice(i, i + 10);
              if (batch.length === 0) continue;

              try {
                const mediaGroup: any[] = [];
                for (let j = 0; j < batch.length; j++) {
                  const message = batch[j];
                  if (!message.file_data) continue;

                  const fileData =
                    typeof message.file_data === "string"
                      ? JSON.parse(message.file_data)
                      : message.file_data;

                  const fileId = fileData.file_id;
                  if (!fileId) continue;

                  // Add caption to first item only
                  const caption =
                    j === 0
                      ? formatMediaCaption(
                          rankEmoji,
                          alias,
                          batch[j].caption || undefined,
                          undefined,
                          user.role
                        )
                      : undefined;

                  if (message.type === "photo") {
                    mediaGroup.push({
                      type: "photo" as const,
                      media: fileId,
                      caption,
                      parse_mode: "HTML" as const,
                    });
                  } else if (message.type === "video") {
                    mediaGroup.push({
                      type: "video" as const,
                      media: fileId,
                      caption,
                      parse_mode: "HTML" as const,
                    });
                  } else if (message.type === "document") {
                    mediaGroup.push({
                      type: "document" as const,
                      media: fileId,
                      caption,
                      parse_mode: "HTML" as const,
                    });
                  }
                }

                if (mediaGroup.length > 0) {
                  await ctx.telegram.sendMediaGroup(
                    recipient.telegram_id,
                    mediaGroup as any
                  );
                }
              } catch (error) {
                logger.error(
                  `Failed to relay media group to ${recipient.telegram_id}`,
                  { error }
                );
              }
            }

            // Send non-groupable media individually
            for (const message of otherMessages) {
              if (!message.file_data) continue;

              const fileData =
                typeof message.file_data === "string"
                  ? JSON.parse(message.file_data)
                  : message.file_data;

              const fileId = fileData.file_id;
              if (!fileId) continue;

              try {
                const caption = formatMediaCaption(
                  rankEmoji,
                  alias,
                  message.caption || undefined,
                  undefined,
                  user.role
                );

                switch (message.type) {
                  case "audio":
                    await ctx.telegram.sendAudio(
                      recipient.telegram_id,
                      fileId,
                      {
                        caption,
                        parse_mode: "HTML",
                      }
                    );
                    break;
                  case "voice":
                    await ctx.telegram.sendVoice(
                      recipient.telegram_id,
                      fileId,
                      {
                        caption,
                        parse_mode: "HTML",
                      }
                    );
                    break;
                  case "animation":
                    await ctx.telegram.sendAnimation(
                      recipient.telegram_id,
                      fileId,
                      { caption, parse_mode: "HTML" }
                    );
                    break;
                  case "video_note":
                    await ctx.telegram.sendVideoNote(
                      recipient.telegram_id,
                      fileId
                    );
                    break;
                }
              } catch (error) {
                logger.error(
                  `Failed to relay ${message.type} to ${recipient.telegram_id}`,
                  { error }
                );
              }
            }
          }

          logger.info(
            `Successfully relayed initial media for approved user ${user.alias}`
          );
        }
      } catch (error) {
        logger.error("Failed to relay initial media for approved user", {
          userId: user.id,
          error: error instanceof Error ? error.message : error,
        });
      }
    })().catch((error) => {
      logger.error("Uncaught error in async media relay", {
        error: error instanceof Error ? error.message : error,
        stack: error instanceof Error ? error.stack : undefined,
      });
    });
  } catch (error) {
    logger.error("Error in approve callback", {
      error: error instanceof Error ? error.message : error,
      stack: error instanceof Error ? error.stack : undefined,
      approvalId,
    });
    await safeAnswerCallback(ctx, "❌ Error approving user");
  }
});

/**
 * Handle reject user callback
 * Format: reject:approvalId
 */
callbacksHandler.action(/^reject:(\d+)$/, async (ctx) => {
  const approvalId = parseInt(ctx.match[1]);
  const user = ctx.dbUser!;

  // Authorization check: only admins can reject users
  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized: admin access required");
    logger.warn("Unauthorized rejection attempt", {
      userId: user.id,
      role: user.role,
      approvalId,
    });
    return;
  }

  logger.debug(
    `Reject callback triggered: approvalId=${approvalId}, user=${ctx.from?.id}`
  );

  try {
    // Get approval record
    const approval = await getPendingApproval(approvalId);
    if (!approval) {
      logger.warn(`Approval ${approvalId} not found`);
      await safeAnswerCallback(ctx, "❌ Approval request not found");
      return;
    }

    if (approval.status !== "pending") {
      logger.warn(`Approval ${approvalId} already ${approval.status}`);
      await safeAnswerCallback(ctx, `Already ${approval.status}`);
      return;
    }

    // Get user
    const user = await getUserById(approval.user_id);
    if (!user) {
      logger.warn(
        `User ${approval.user_id} not found for approval ${approvalId}`
      );
      await safeAnswerCallback(ctx, "❌ User not found");
      return;
    }

    logger.info(`Processing rejection for user ${user.id} (${user.alias})`);

    // Update approval status with optimistic locking (race condition protection)
    const updatedApproval = await updateApprovalStatus(approvalId, "rejected");
    if (!updatedApproval) {
      // Approval was already processed by another admin (race condition)
      logger.warn(
        `Approval ${approvalId} was already processed (race condition detected)`
      );
      await safeAnswerCallback(ctx, "⚠️ Already processed by another admin");
      return;
    }
    logger.debug(`Updated approval ${approvalId} status to rejected`);

    // Log audit
    const adminAlias =
      ctx.dbUser?.alias || ctx.from?.username || `User ${ctx.from?.id}`;
    await auditApprovalAction(
      adminAlias,
      user.id,
      "rejected",
      user.alias || undefined,
      user.telegram_id
    );

    // Notify user before deletion
    try {
      await ctx.telegram.sendMessage(
        user.telegram_id,
        `❌ <b>Application Rejected</b>\n\n` +
          `Your initial media submissions were rejected.\n` +
          `You can rejoin and try again by sending /start.`,
        { parse_mode: "HTML" }
      );
      logger.debug(`Notified user ${user.id} of rejection`);
    } catch (e) {
      logger.error("Failed to notify rejected user", {
        userId: user.id,
        error: e instanceof Error ? e.message : e,
      });
    }

    // Delete user from database
    const { deleteUser } = await import("../services/userService");
    try {
      await deleteUser(user.id);
      logger.info(`Deleted rejected user ${user.alias} (ID: ${user.id})`);
    } catch (e) {
      logger.error("Failed to delete rejected user", {
        userId: user.id,
        error: e instanceof Error ? e.message : e,
      });
    }

    // Update the message
    try {
      logger.debug(
        `Editing rejection message, chat=${ctx.chat?.id}, message=${ctx.callbackQuery?.message?.message_id}`
      );

      await ctx.editMessageText(
        `❌ <b>Rejected</b>\n\n` +
          `👤 User: ${escapeHtml(user.alias || "Not set")}\n` +
          `🆔 User ID: ${user.id}\n` +
          `📱 Telegram ID: ${user.telegram_id}\n\n` +
          `Rejected by: @${ctx.from?.username || ctx.from?.id}`,
        { parse_mode: "HTML" }
      );
      logger.debug(`Successfully edited rejection message`);
    } catch (e) {
      logger.error("Failed to edit rejection message", {
        error: e instanceof Error ? e.message : e,
        errorType: e instanceof Error ? e.constructor.name : typeof e,
        chatId: ctx.chat?.id,
        messageId: ctx.callbackQuery?.message?.message_id,
      });
    }

    // Cleanup media messages
    if (ctx.chat?.id) {
      await cleanupApprovalMedia(ctx, approvalId, ctx.chat.id);
    }

    await safeAnswerCallback(ctx, "❌ User rejected");
    logger.info(
      `❌ User ${user.id} (${user.alias}) rejected by ${
        ctx.from?.username || ctx.from?.id
      }`
    );
  } catch (error) {
    logger.error("Error in reject callback", {
      error: error instanceof Error ? error.message : error,
      stack: error instanceof Error ? error.stack : undefined,
      approvalId,
    });
    await safeAnswerCallback(ctx, "❌ Error rejecting user");
  }
});

/**
 * Handle edit rule callback
 */
callbacksHandler.action(/^edit_rule:(\d+)$/, async (ctx) => {
  const ruleId = parseInt(ctx.match[1]);
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const { getRuleById } = await import("../services/rulesService");
  const { Markup } = await import("telegraf");

  const rule = await getRuleById(ruleId);
  if (!rule) {
    await safeAnswerCallback(ctx, "❌ Rule not found");
    return;
  }

  const message =
    `<b>Edit Rule</b>\n\n` +
    `<b>Current:</b>\n` +
    `${rule.icon} <b>${rule.title}</b>\n` +
    `${rule.description}\n\n` +
    `Status: ${rule.is_active ? "✅ Active" : "❌ Inactive"}\n\n` +
    `What would you like to do?`;

  await ctx.editMessageText(message, {
    parse_mode: "HTML",
    reply_markup: Markup.inlineKeyboard([
      [
        Markup.button.callback("🎨 Change Icon", `rule_icon:${ruleId}`),
        Markup.button.callback("✏️ Edit Text", `rule_text:${ruleId}`),
      ],
      [
        Markup.button.callback(
          rule.is_active ? "❌ Disable" : "✅ Enable",
          `rule_toggle:${ruleId}`
        ),
        Markup.button.callback("🗑️ Delete", `rule_delete:${ruleId}`),
      ],
      [Markup.button.callback("⬅️ Back", "back_to_rules")],
    ]).reply_markup,
  });

  await safeAnswerCallback(ctx);
});

/**
 * Handle add new rule callback
 */
callbacksHandler.action("add_rule", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  await ctx.editMessageText(
    `<b>Add New Rule</b>\n\n` + `First, choose an icon for the rule:`,
    {
      parse_mode: "HTML",
      reply_markup: await createIconSelector(),
    }
  );

  await safeAnswerCallback(ctx);
});

/**
 * Handle rule icon selection
 */
callbacksHandler.action(/^rule_icon:(\d+)$/, async (ctx) => {
  const ruleId = parseInt(ctx.match[1]);

  await ctx.editMessageText(
    `<b>Choose New Icon</b>\n\nSelect an icon for the rule:`,
    {
      parse_mode: "HTML",
      reply_markup: await createIconSelector(ruleId),
    }
  );

  await safeAnswerCallback(ctx);
});

/**
 * Handle rule text edit
 */
callbacksHandler.action(/^rule_text:(\d+)$/, async (ctx) => {
  const ruleId = parseInt(ctx.match[1]);
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const { getRuleById } = await import("../services/rulesService");
  const rule = await getRuleById(ruleId);

  if (!rule) {
    await safeAnswerCallback(ctx, "❌ Rule not found");
    return;
  }

  // Set up session with existing icon
  const userId = ctx.from?.id;
  if (userId) {
    ruleEditSessions.set(userId, {
      icon: rule.icon,
      ruleId: ruleId,
    });
  }

  await ctx.editMessageText(
    `<b>Edit Rule Text</b>\n\n` +
      `Current:\n${rule.icon} <b>${rule.title}</b>\n${rule.description}\n\n` +
      `Send the new title and description in the format:\n\n` +
      `<code>Title | Description</code>\n\n` +
      `Example:\n<code>Be Respectful | No harassment or hate speech</code>`,
    { parse_mode: "HTML" }
  );

  await safeAnswerCallback(ctx);
});

/**
 * Handle icon choice
 */
callbacksHandler.action(/^icon:(.+):(\d+)$/, async (ctx) => {
  const icon = ctx.match[1];
  const ruleId = parseInt(ctx.match[2]);

  // Store in session
  const userId = ctx.from?.id;
  if (userId) {
    ruleEditSessions.set(userId, {
      icon,
      ruleId: ruleId === 0 ? undefined : ruleId,
    });
  }

  await safeAnswerCallback(ctx, `Icon selected: ${icon}`);

  await ctx.editMessageText(
    `<b>Icon Selected: ${icon}</b>\n\n` +
      `Now send the rule title and description in the format:\n\n` +
      `<code>Title | Description</code>\n\n` +
      `Example:\n<code>Be Respectful | No harassment or hate speech</code>`,
    { parse_mode: "HTML" }
  );
});

/**
 * Handle rule toggle (enable/disable)
 */
callbacksHandler.action(/^rule_toggle:(\d+)$/, async (ctx) => {
  const ruleId = parseInt(ctx.match[1]);

  const { toggleRuleStatus, getRuleById } = await import(
    "../services/rulesService"
  );
  const { Markup } = await import("telegraf");

  try {
    await toggleRuleStatus(ruleId);
    const rule = await getRuleById(ruleId);

    if (!rule) {
      await safeAnswerCallback(ctx, "❌ Rule not found");
      return;
    }

    const message =
      `<b>Edit Rule</b>\n\n` +
      `<b>Current:</b>\n` +
      `${rule.icon} <b>${rule.title}</b>\n` +
      `${rule.description}\n\n` +
      `Status: ${rule.is_active ? "✅ Active" : "❌ Inactive"}\n\n` +
      `What would you like to do?`;

    await ctx.editMessageText(message, {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("🎨 Change Icon", `rule_icon:${ruleId}`),
          Markup.button.callback("✏️ Edit Text", `rule_text:${ruleId}`),
        ],
        [
          Markup.button.callback(
            rule.is_active ? "❌ Disable" : "✅ Enable",
            `rule_toggle:${ruleId}`
          ),
          Markup.button.callback("🗑️ Delete", `rule_delete:${ruleId}`),
        ],
        [Markup.button.callback("⬅️ Back", "back_to_rules")],
      ]).reply_markup,
    });

    await safeAnswerCallback(
      ctx,
      `✅ Rule ${rule.is_active ? "enabled" : "disabled"}`
    );
  } catch (error) {
    logger.error("Error toggling rule", { error });
    await safeAnswerCallback(ctx, "❌ Error updating rule");
  }
});

/**
 * Handle rule delete
 */
callbacksHandler.action(/^rule_delete:(\d+)$/, async (ctx) => {
  const ruleId = parseInt(ctx.match[1]);

  const { Markup } = await import("telegraf");

  await ctx.editMessageText(
    `<b>⚠️ Confirm Delete</b>\n\n` +
      `Are you sure you want to delete this rule?\n` +
      `This action cannot be undone.`,
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback(
            "✅ Yes, Delete",
            `confirm_delete_rule:${ruleId}`
          ),
          Markup.button.callback("❌ Cancel", `edit_rule:${ruleId}`),
        ],
      ]).reply_markup,
    }
  );

  await safeAnswerCallback(ctx);
});

/**
 * Handle confirmed rule delete
 */
callbacksHandler.action(/^confirm_delete_rule:(\d+)$/, async (ctx) => {
  const ruleId = parseInt(ctx.match[1]);

  const { deleteRule } = await import("../services/rulesService");

  try {
    await deleteRule(ruleId);
    await safeAnswerCallback(ctx, "✅ Rule deleted");

    // Go back to rules list
    await handleBackToRules(ctx);
  } catch (error) {
    logger.error("Error deleting rule", { error });
    await safeAnswerCallback(ctx, "❌ Error deleting rule");
  }
});

/**
 * Handle back to rules list
 */
callbacksHandler.action("back_to_rules", async (ctx) => {
  await handleBackToRules(ctx);
  await safeAnswerCallback(ctx);
});

/**
 * Helper to show rules list
 */
async function handleBackToRules(ctx: any) {
  const { getAllRules } = await import("../services/rulesService");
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

  await ctx.editMessageText(message, {
    parse_mode: "HTML",
    reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
  });
}

/**
 * Helper to create icon selector keyboard
 */
async function createIconSelector(ruleId?: number) {
  const { Markup } = await import("telegraf");

  const icons = [
    "🤝",
    "🚫",
    "📊",
    "✅",
    "🔒",
    "⚠️",
    "📌",
    "💬",
    "🎯",
    "⭐",
    "🔔",
    "📢",
  ];
  const buttons = [];

  // Create rows of 4 icons each
  for (let i = 0; i < icons.length; i += 4) {
    const row = icons
      .slice(i, i + 4)
      .map((icon) =>
        Markup.button.callback(icon, `icon:${icon}:${ruleId || 0}`)
      );
    buttons.push(row);
  }

  buttons.push([
    Markup.button.callback(
      "⬅️ Back",
      ruleId ? `edit_rule:${ruleId}` : "back_to_rules"
    ),
  ]);

  return Markup.inlineKeyboard(buttons).reply_markup;
}

/**
 * Handle text input for rule editing, flag warning sessions, and member search
 */
callbacksHandler.on("text", async (ctx, next) => {
  const userId = ctx.from?.id;
  const user = ctx.dbUser!;

  // Check for member search session first
  if (userId && memberSearchSessions.has(userId)) {
    const text = ctx.message.text;

    // Check for cancel command
    if (text === "/cancel") {
      memberSearchSessions.delete(userId);
      await ctx.reply("❌ Search cancelled.");
      return;
    }

    const searchQuery = text.toLowerCase().trim();

    try {
      const allUsers = await getAllUsers();
      const users = allUsers
        .filter(
          (u) => u.alias !== null && u.alias.toLowerCase().includes(searchQuery)
        )
        .map((u) => ({ alias: u.alias! }));

      if (users.length === 0) {
        await ctx.reply(
          `❌ <b>No Results</b>\n\n` +
            `No members found matching "<code>${text}</code>".\n\n` +
            `Try a different search term or use /members to see all.`,
          { parse_mode: "HTML" }
        );
        memberSearchSessions.delete(userId);
        return;
      }

      const totalPages = Math.ceil(users.length / 10);
      const { Markup } = await import("telegraf");
      const keyboard = createMemberListKeyboard(users, 0, totalPages);

      // Add search button
      const buttonsWithSearch = [
        ...keyboard.reply_markup.inline_keyboard,
        [Markup.button.callback("🔍 Search Again", "search_members")],
      ];

      await ctx.reply(
        `🔍 <b>Search Results</b>\n` +
          `━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n` +
          `Found <b>${users.length}</b> member${
            users.length !== 1 ? "s" : ""
          } matching "<code>${text}</code>"\n\n` +
          `Click on an alias to view details:`,
        {
          parse_mode: "HTML",
          reply_markup: {
            inline_keyboard: buttonsWithSearch,
          },
        }
      );

      memberSearchSessions.delete(userId);
    } catch (error) {
      logger.error("Error in member search", { error });
      await ctx.reply("❌ An error occurred during search.");
      memberSearchSessions.delete(userId);
    }

    return; // Don't pass to next handler
  }

  // Check for flag warning session
  if (userId && flagWarningSessionsMap.has(userId)) {
    const session = flagWarningSessionsMap.get(userId)!;
    const text = ctx.message.text;

    // Check for cancel command
    if (text === "/cancel") {
      flagWarningSessionsMap.delete(userId);
      await ctx.reply("❌ Custom warning cancelled.");
      return;
    }

    // Process the warning
    const targetUser = await getUserByAlias(session.alias);
    if (!targetUser) {
      const suggestions = await findSimilarAliases(session.alias);
      let message = `❌ User "${escapeHtml(session.alias)}" not found.`;

      if (suggestions.length > 0) {
        message += `\n\n<b>Did you mean:</b>\n`;
        suggestions.forEach((alias) => {
          message += `• ${escapeHtml(alias)}\n`;
        });
      }

      await ctx.reply(message, { parse_mode: "HTML" });
      flagWarningSessionsMap.delete(userId);
      return;
    }

    try {
      await issueWarning(targetUser.id, user.id, text);

      // Update flag status
      const { updateFlagStatus } = await import("../services/flagService");
      await updateFlagStatus(session.flagId, "resolved");

      // Notify target
      try {
        await ctx.telegram.sendMessage(
          targetUser.telegram_id,
          `⚠️ <b>Warning Issued</b>\n\n` +
            `Reason: ${text}\n\n` +
            `Please review the rules with /rules`,
          { parse_mode: "HTML" }
        );
      } catch (e) {
        // User may have blocked bot
      }

      await ctx.reply(
        `✅ <b>Warning Issued</b>\n\n` +
          `User: ${session.alias}\n` +
          `Reason: ${text}\n` +
          `Flag #${session.flagId} resolved.`,
        { parse_mode: "HTML" }
      );

      logModAction(user.telegram_id, targetUser.telegram_id, "warn", text);
      logger.info(
        `Flag ${session.flagId} resolved - custom warning issued to ${session.alias}`
      );

      // Clean up session
      flagWarningSessionsMap.delete(userId);
    } catch (error) {
      logger.error("Error issuing custom warning from flag", { error });
      await ctx.reply("❌ Error issuing warning. Please try again.");
    }

    return; // Don't pass to next handler
  }

  // Check if user has a rule editing session
  if (!userId || !ruleEditSessions.has(userId)) {
    return next(); // Not editing a rule, pass to next handler
  }

  // Admin-only for rule editing
  if (user.role !== "admin") {
    await ctx.reply("❌ Only admins can edit rules.");
    ruleEditSessions.delete(userId);
    return;
  }

  const session = ruleEditSessions.get(userId)!;
  const text = ctx.message.text;

  // Parse format: "Title | Description"
  const parts = text.split("|").map((s) => s.trim());
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    await ctx.reply(
      `❌ <b>Invalid Format</b>\n\n` +
        `Please use the format: <code>Title | Description</code>\n\n` +
        `Example:\n<code>Be Respectful | No harassment or hate speech</code>`,
      { parse_mode: "HTML" }
    );
    return;
  }

  const [title, description] = parts;

  try {
    const { createRule, updateRule, getAllRules } = await import(
      "../services/rulesService"
    );

    if (session.ruleId) {
      // Update existing rule
      await updateRule(session.ruleId, session.icon, title, description);
      await ctx.reply(
        `✅ <b>Rule Updated</b>\n\n` +
          `${session.icon} <b>${title}</b>\n${description}`,
        { parse_mode: "HTML" }
      );
    } else {
      // Create new rule
      const existingRules = await getAllRules();
      const nextRuleNumber = existingRules.length + 1;
      await createRule(nextRuleNumber, session.icon, title, description);
      await ctx.reply(
        `✅ <b>Rule Created</b>\n\n` +
          `${session.icon} <b>${title}</b>\n${description}\n\n` +
          `Rule #${nextRuleNumber}`,
        { parse_mode: "HTML" }
      );
    }

    // Clean up session
    ruleEditSessions.delete(userId);
  } catch (error) {
    logger.error("Error saving rule", { error, userId });
    await ctx.reply("❌ Error saving rule. Please try again.");
  }
});

/**
 * Welcome message management callbacks
 */

// Track users in welcome edit mode
const welcomeEditSessions = new LRUCache<number, { id?: number }>({
  maxSize: 100,
  ttlMs: 30 * 60 * 1000, // 30 minutes
});

/**
 * Handle edit welcome message callback
 */
callbacksHandler.action(/^edit_welcome:(\d+)$/, async (ctx) => {
  const welcomeId = parseInt(ctx.match[1]);
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const { getActiveWelcomeMessage } = await import(
    "../services/welcomeService"
  );
  const welcomeMessage = await getActiveWelcomeMessage();

  if (!welcomeMessage) {
    await safeAnswerCallback(ctx, "❌ Welcome message not found");
    return;
  }

  await ctx.editMessageText(
    `<b>Edit Welcome Message</b>\n\n` +
      `<b>Current message:</b>\n${welcomeMessage.message}\n\n` +
      `Send me the new welcome message text:`,
    { parse_mode: "HTML" }
  );

  // Set session for text input
  welcomeEditSessions.set(user.telegram_id, { id: welcomeId });

  await safeAnswerCallback(ctx);
});

/**
 * Handle add welcome message callback
 */
callbacksHandler.action("add_welcome", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  await ctx.editMessageText(
    `<b>Add Welcome Message</b>\n\n` + `Send me the welcome message text:`,
    { parse_mode: "HTML" }
  );

  // Set session for text input (no ID for new message)
  welcomeEditSessions.set(user.telegram_id, {});

  await safeAnswerCallback(ctx);
});

/**
 * Handle welcome message text input
 */
callbacksHandler.on("text", async (ctx, next) => {
  const user = ctx.dbUser!;

  // Check if user is in welcome edit mode
  const session = welcomeEditSessions.get(user.telegram_id);
  if (!session) {
    return next();
  }

  const text = ctx.message.text;

  // Skip if it's a command
  if (text.startsWith("/")) {
    return next();
  }

  try {
    const { updateWelcomeMessage, createWelcomeMessage } = await import(
      "../services/welcomeService"
    );

    if (session.id) {
      // Update existing welcome message
      await updateWelcomeMessage(session.id, text);
      await ctx.reply(
        `✅ <b>Welcome Message Updated</b>\n\n` +
          `The welcome message has been successfully updated.\n\n` +
          `<b>New message:</b>\n${text}`,
        { parse_mode: "HTML" }
      );
      logger.info(`Admin ${user.id} updated welcome message ${session.id}`);
    } else {
      // Create new welcome message
      const welcomeMessage = await createWelcomeMessage(text);
      await ctx.reply(
        `✅ <b>Welcome Message Created</b>\n\n` +
          `A new welcome message has been created.\n\n` +
          `<b>Message:</b>\n${text}`,
        { parse_mode: "HTML" }
      );
      logger.info(
        `Admin ${user.id} created new welcome message ${welcomeMessage.id}`
      );
    }

    // Clean up session
    welcomeEditSessions.delete(user.telegram_id);
  } catch (error) {
    logger.error("Error saving welcome message", { error, userId: user.id });
    await ctx.reply("❌ Error saving welcome message. Please try again.");
  }
});

/**
 * Cancel clear topic action
 */
callbacksHandler.action("cancel_clear_topic", async (ctx) => {
  await ctx.editMessageText("❌ Operation cancelled.");
  await safeAnswerCallback(ctx, "Cancelled");
});

/**
 * Confirm clear bot log topic
 */
callbacksHandler.action("confirm_clear_botlog", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only", true);
    return;
  }

  await ctx.editMessageText("🔄 Clearing bot log topic...", {
    parse_mode: "HTML",
  });

  try {
    const deletedCount = await clearTopicMessages(ctx, config.botLogTopicId!);

    await ctx.editMessageText(
      `✅ <b>Bot Log Cleared</b>\n\n` +
        `Successfully deleted ${deletedCount} message(s) from the bot log topic.`,
      { parse_mode: "HTML" }
    );

    await safeAnswerCallback(ctx, "✅ Bot log cleared");
    logger.info(`Admin ${user.id} (${user.alias}) cleared bot log topic`, {
      deletedCount,
    });
  } catch (error) {
    logger.error("Error clearing bot log topic", { error, userId: user.id });
    await ctx.editMessageText(
      "❌ An error occurred while clearing the bot log topic.\n" +
        "Some messages may have been deleted.",
      { parse_mode: "HTML" }
    );
    await safeAnswerCallback(ctx, "❌ Error occurred");
  }
});

/**
 * Confirm clear approvals topic
 */
callbacksHandler.action("confirm_clear_approvals", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only", true);
    return;
  }

  await ctx.editMessageText("🔄 Clearing approvals topic...", {
    parse_mode: "HTML",
  });

  try {
    const deletedCount = await clearTopicMessages(ctx, config.approvalTopicId!);

    await ctx.editMessageText(
      `✅ <b>Approvals Topic Cleared</b>\n\n` +
        `Successfully deleted ${deletedCount} message(s) from the approvals topic.`,
      { parse_mode: "HTML" }
    );

    await safeAnswerCallback(ctx, "✅ Approvals cleared");
    logger.info(`Admin ${user.id} (${user.alias}) cleared approvals topic`, {
      deletedCount,
    });
  } catch (error) {
    logger.error("Error clearing approvals topic", { error, userId: user.id });
    await ctx.editMessageText(
      "❌ An error occurred while clearing the approvals topic.\n" +
        "Some messages may have been deleted.",
      { parse_mode: "HTML" }
    );
    await safeAnswerCallback(ctx, "❌ Error occurred");
  }
});

/**
 * Confirm clear audit log topic
 */
callbacksHandler.action("confirm_clear_audit", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only", true);
    return;
  }

  await ctx.editMessageText("🔄 Clearing audit log topic...", {
    parse_mode: "HTML",
  });

  try {
    const deletedCount = await clearTopicMessages(ctx, config.auditLogTopicId!);

    await ctx.editMessageText(
      `✅ <b>Audit Log Cleared</b>\n\n` +
        `Successfully deleted ${deletedCount} message(s) from the audit log topic.`,
      { parse_mode: "HTML" }
    );

    await safeAnswerCallback(ctx, "✅ Audit log cleared");
    logger.info(`Admin ${user.id} (${user.alias}) cleared audit log topic`, {
      deletedCount,
    });
  } catch (error) {
    logger.error("Error clearing audit log topic", { error, userId: user.id });
    await ctx.editMessageText(
      "❌ An error occurred while clearing the audit log topic.\n" +
        "Some messages may have been deleted.",
      { parse_mode: "HTML" }
    );
    await safeAnswerCallback(ctx, "❌ Error occurred");
  }
});

/**
 * Confirm clear flag topic
 */
callbacksHandler.action("confirm_clear_flag", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await safeAnswerCallback(ctx, "❌ Admin only", true);
    return;
  }

  await ctx.editMessageText("🔄 Clearing flag topic...", {
    parse_mode: "HTML",
  });

  try {
    const deletedCount = await clearTopicMessages(ctx, config.flagTopicId!);

    await ctx.editMessageText(
      `✅ <b>Flag Topic Cleared</b>\n\n` +
        `Successfully deleted ${deletedCount} message(s) from the flag topic.`,
      { parse_mode: "HTML" }
    );

    await safeAnswerCallback(ctx, "✅ Flags cleared");
    logger.info(`Admin ${user.id} (${user.alias}) cleared flag topic`, {
      deletedCount,
    });
  } catch (error) {
    logger.error("Error clearing flag topic", { error, userId: user.id });
    await ctx.editMessageText(
      "❌ An error occurred while clearing the flag topic.\n" +
        "Some messages may have been deleted.",
      { parse_mode: "HTML" }
    );
    await safeAnswerCallback(ctx, "❌ Error occurred");
  }
});

/**
 * Helper function to clear all messages in a topic
 * Uses database to track which messages belong to the topic
 * Can only delete messages less than 48 hours old
 */
async function clearTopicMessages(
  ctx: BotContext,
  topicId: number
): Promise<number> {
  const chatId = parseInt(config.adminGroupChatId, 10);
  let totalDeleted = 0;

  try {
    // Get chat to verify it's a forum
    const chat = await ctx.telegram.getChat(chatId);

    if (!("is_forum" in chat) || !chat.is_forum) {
      throw new Error("Admin group is not a forum/supergroup with topics");
    }

    // Import database functions
    const { getTopicMessages, deleteTopicMessages } = await import(
      "../../db/index"
    );

    // Get all message IDs from the database that are < 48 hours old
    const messageIds = await getTopicMessages(chatId, topicId);

    if (messageIds.length === 0) {
      logger.info("No messages found in topic or all messages are too old", {
        topicId,
      });
      return 0;
    }

    logger.info(
      `Found ${messageIds.length} messages in topic to attempt deletion`,
      { topicId }
    );

    // Send a status message
    const statusMsg = await ctx.telegram.sendMessage(
      chatId,
      `🧹 Deleting ${messageIds.length} messages from topic...\n\nNote: Only messages less than 48 hours old can be deleted.`,
      { message_thread_id: topicId }
    );

    const successfullyDeleted: number[] = [];
    const failedToDelete: number[] = [];

    // Attempt to delete each message
    for (const messageId of messageIds) {
      try {
        await ctx.telegram.deleteMessage(chatId, messageId);
        successfullyDeleted.push(messageId);
        totalDeleted++;

        // Small delay every 10 deletions to avoid rate limiting
        if (totalDeleted % 10 === 0) {
          await delay(DELETION_BATCH_DELAY_MS);
        }

        // Progress update every 50 successful deletions
        if (totalDeleted % 50 === 0) {
          try {
            await ctx.telegram.editMessageText(
              chatId,
              statusMsg.message_id,
              undefined,
              `🧹 Deleted ${totalDeleted}/${messageIds.length} messages...`
            );
          } catch {
            // Ignore edit errors
          }
        }
      } catch (error: any) {
        // Message deletion failed - could be too old, already deleted, or no permission
        failedToDelete.push(messageId);
      }

      // Small delay every 20 attempts to avoid rate limiting
      if ((successfullyDeleted.length + failedToDelete.length) % 20 === 0) {
        await delay(50);
      }
    }

    // Delete the status message
    await ctx.telegram.deleteMessage(chatId, statusMsg.message_id);

    // Remove successfully deleted messages from the database
    if (successfullyDeleted.length > 0) {
      await deleteTopicMessages(chatId, topicId, successfullyDeleted);
    }

    logger.info(
      `Cleared topic ${topicId}: deleted ${totalDeleted} messages, failed ${failedToDelete.length}`,
      {
        totalAttempted: messageIds.length,
        successful: totalDeleted,
        failed: failedToDelete.length,
      }
    );

    return totalDeleted;
  } catch (error) {
    logger.error("Error clearing topic messages", { error, topicId });
    throw error;
  }
}
