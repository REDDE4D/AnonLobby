/**
 * Inactive Users Callbacks
 * Handlers for removing inactive users who missed their weekly quota
 */

import { Composer, Markup } from "telegraf";
import { BotContext } from "../../../middleware/auth";
import { logger } from "../../../../utils/logger";
import {
  safeAnswerCallback,
  safeEditMessageText,
  hasAdminPermission,
} from "../shared/helpers";
import { auditAdminAction } from "../../../../utils/auditLog";
import { escapeHtml } from "../../../../utils/telegram";
import {
  getInactiveUsersWithMissedQuota,
  getUserById,
  deleteUserWithReason,
} from "../../../services/user";
import { getRankEmoji } from "../../../services/rankService";
import { settingsManager } from "../../../../utils/settingsManager";

export const inactiveCallbacks = new Composer<BotContext>();

/**
 * Remove single inactive user
 */
inactiveCallbacks.action(/^inactive:remove:(\d+)$/, async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const match = ctx.match;
  const targetUserId = parseInt(match[1], 10);

  try {
    const targetUser = await getUserById(targetUserId);

    if (!targetUser) {
      await safeAnswerCallback(ctx, "❌ User not found (may already be removed)");
      return;
    }

    // Double-check the user is still eligible for removal
    if (targetUser.role !== "user") {
      await safeAnswerCallback(ctx, "❌ Cannot remove mods/admins");
      return;
    }

    if (targetUser.is_whitelisted) {
      await safeAnswerCallback(ctx, "❌ Cannot remove whitelisted users");
      return;
    }

    const alias = targetUser.alias || "Unknown";

    // Delete the user with reason
    await deleteUserWithReason(targetUserId, "admin_manual", user.id);

    // Audit log
    await auditAdminAction(
      user.alias!,
      `Removed inactive user: ${alias}`,
      `Reason: Inactive with missed quota`
    );

    logger.info(`Removed inactive user ${alias} by ${user.alias}`, {
      targetUserId,
      adminId: user.id,
    });

    await safeAnswerCallback(ctx, `✅ Removed ${alias}`);

    // Refresh the list with default 7 days
    await refreshInactiveList(ctx, 7);
  } catch (error) {
    logger.error("Error removing inactive user", { error, targetUserId });
    await safeAnswerCallback(ctx, "❌ Error removing user");
  }
});

/**
 * Remove all inactive users (bulk operation)
 */
inactiveCallbacks.action(/^inactive:removeall:(\d+)$/, async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const match = ctx.match;
  const inactiveDays = parseInt(match[1], 10);

  try {
    const inactiveUsers = await getInactiveUsersWithMissedQuota(inactiveDays);

    if (inactiveUsers.length === 0) {
      await safeAnswerCallback(ctx, "✅ No users to remove");
      return;
    }

    await safeAnswerCallback(ctx, `Removing ${inactiveUsers.length} users...`);

    // Update message to show progress
    await safeEditMessageText(
      ctx,
      `⏳ <b>Removing ${inactiveUsers.length} inactive users...</b>\n\nPlease wait...`,
      { parse_mode: "HTML" }
    );

    let removedCount = 0;
    const failedUsers: string[] = [];

    for (const inactiveUser of inactiveUsers) {
      try {
        await deleteUserWithReason(inactiveUser.id, "admin_manual", user.id);
        removedCount++;
      } catch (error) {
        logger.error(`Failed to remove inactive user ${inactiveUser.alias}`, { error });
        failedUsers.push(inactiveUser.alias || "Unknown");
      }
    }

    // Audit log
    await auditAdminAction(
      user.alias!,
      `Bulk removed ${removedCount} inactive users`,
      `Days inactive: ${inactiveDays}+, Failed: ${failedUsers.length}`
    );

    logger.info(`Bulk removed ${removedCount} inactive users by ${user.alias}`, {
      removedCount,
      failedCount: failedUsers.length,
      adminId: user.id,
    });

    // Show result
    let message = `✅ <b>Bulk Removal Complete</b>\n\n`;
    message += `Removed: ${removedCount} users\n`;

    if (failedUsers.length > 0) {
      message += `Failed: ${failedUsers.length} users\n`;
      if (failedUsers.length <= 5) {
        message += `\n<i>Failed users: ${failedUsers.map(escapeHtml).join(", ")}</i>`;
      }
    }

    await safeEditMessageText(ctx, message, {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [Markup.button.callback("🔄 Refresh", `inactive:refresh:${inactiveDays}`)],
        [Markup.button.callback("❌ Close", "admin_action:close")],
      ]).reply_markup,
    });
  } catch (error) {
    logger.error("Error in bulk removal of inactive users", { error });
    await safeEditMessageText(
      ctx,
      "❌ An error occurred during bulk removal.",
      { parse_mode: "HTML" }
    );
  }
});

/**
 * Refresh inactive users list
 */
inactiveCallbacks.action(/^inactive:refresh:(\d+)$/, async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const match = ctx.match;
  const inactiveDays = parseInt(match[1], 10);

  await safeAnswerCallback(ctx, "Refreshing...");
  await refreshInactiveList(ctx, inactiveDays);
});

/**
 * Helper: Refresh the inactive users list
 */
async function refreshInactiveList(ctx: BotContext, inactiveDays: number): Promise<void> {
  try {
    const inactiveUsers = await getInactiveUsersWithMissedQuota(inactiveDays);
    const weeklyRequirement = settingsManager.getWeeklyMediaRequirement();

    if (inactiveUsers.length === 0) {
      await safeEditMessageText(
        ctx,
        `✅ <b>No inactive users found</b>\n\n` +
          `No users are inactive for ${inactiveDays}+ days with missed quota (below ${weeklyRequirement} media).`,
        {
          parse_mode: "HTML",
          reply_markup: Markup.inlineKeyboard([
            [Markup.button.callback("🔄 Refresh", `inactive:refresh:${inactiveDays}`)],
            [Markup.button.callback("❌ Close", "admin_action:close")],
          ]).reply_markup,
        }
      );
      return;
    }

    // Build message with user list
    let message = `📋 <b>Inactive Users (${inactiveDays}+ days, missed quota)</b>\n\n`;
    message += `<i>Users with &lt;${weeklyRequirement} media who haven't been active in ${inactiveDays}+ days</i>\n`;
    message += `<i>Excludes: Admins, Mods, Whitelisted</i>\n\n`;

    // Display up to 15 users inline
    const displayLimit = 15;
    const usersToShow = inactiveUsers.slice(0, displayLimit);

    for (const u of usersToShow) {
      const rankEmoji = getRankEmoji(u.reputation);
      const daysAgo = Math.floor(
        (Date.now() - new Date(u.last_active_at).getTime()) / (1000 * 60 * 60 * 24)
      );
      message += `${rankEmoji} <b>${escapeHtml(u.alias || "Unknown")}</b>\n`;
      message += `   Last active: ${daysAgo} days ago | Media: ${u.weekly_media_count}/${weeklyRequirement}\n`;
    }

    if (inactiveUsers.length > displayLimit) {
      message += `\n<i>...and ${inactiveUsers.length - displayLimit} more users</i>\n`;
    }

    message += `\n<b>Total: ${inactiveUsers.length} user${inactiveUsers.length !== 1 ? "s" : ""}</b>`;

    // Create inline buttons for actions
    const buttons: any[][] = [];

    // Individual remove buttons for first 5 users
    const buttonLimit = 5;
    for (let i = 0; i < Math.min(usersToShow.length, buttonLimit); i++) {
      const u = usersToShow[i];
      buttons.push([
        Markup.button.callback(
          `🗑️ Remove ${escapeHtml(u.alias || "Unknown").substring(0, 20)}`,
          `inactive:remove:${u.id}`
        ),
      ]);
    }

    // Bulk action buttons
    buttons.push([
      Markup.button.callback(
        `🗑️ Remove All (${inactiveUsers.length})`,
        `inactive:removeall:${inactiveDays}`
      ),
      Markup.button.callback("🔄 Refresh", `inactive:refresh:${inactiveDays}`),
    ]);

    await safeEditMessageText(ctx, message, {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
    });
  } catch (error) {
    logger.error("Error refreshing inactive users list", { error });
    await safeEditMessageText(
      ctx,
      "❌ An error occurred while refreshing the list.",
      { parse_mode: "HTML" }
    );
  }
}
