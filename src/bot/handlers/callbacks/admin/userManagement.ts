/**
 * User Management Callbacks
 * Interactive flows for promoting, whitelisting, and managing users
 */

import { Composer, Markup } from "telegraf";
import { BotContext } from "../../../middleware/auth";
import { logger } from "../../../../utils/logger";
import { LRUCache } from "../../../../utils/lruCache";
import {
  safeAnswerCallback,
  safeEditMessageText,
  hasAdminPermission,
  hasModerationPermission,
} from "../shared/helpers";
import { auditAdminAction } from "../../../../utils/auditLog";
import { escapeHtml } from "../../../../utils/telegram";
import {
  createProgressBar,
  shouldUpdateProgress,
} from "../../../../utils/progressBar";
import { query, queryOne, queryMany } from "../../../../db";
import { getRankEmoji } from "../../../services/rankService";

export const userManagementCallbacks = new Composer<BotContext>();

// Session storage for user management actions
export interface UserManagementSession {
  action: "promote" | "whitelist" | "unwhitelist";
  searchQuery?: string;
  page: number;
  selectedUserId?: number;
  selectedAlias?: string;
  awaitingRoleInput?: boolean; // For promote action
}

const userManagementSessions = new LRUCache<number, UserManagementSession>({
  maxSize: 1000,
  ttlMs: 15 * 60 * 1000, // 15 minutes
});

userManagementSessions.startAutoCleanup();

/**
 * Export session accessors for external use (text handler)
 */
export function getUserManagementSession(
  telegramId: number
): UserManagementSession | undefined {
  return userManagementSessions.get(telegramId);
}

export function clearUserManagementSession(telegramId: number): void {
  userManagementSessions.delete(telegramId);
}

export function setUserManagementSession(
  telegramId: number,
  session: UserManagementSession
): void {
  userManagementSessions.set(telegramId, session);
}

/**
 * User Management Main Menu
 */
userManagementCallbacks.action("admin_action:users", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  await safeEditMessageText(
    ctx,
    "🔧 Admin / 👥 User Management\n\n" +
      "Select an action:\n\n" +
      "• <b>Promote User</b> - Change user role (user/mod/admin)\n" +
      "• <b>Whitelist User</b> - Bypass quotas\n" +
      "• <b>Unwhitelist User</b> - Remove from whitelist\n" +
      "• <b>View Members</b> - Browse all lobby members\n" +
      "• <b>Check Blocked</b> - Find blocked/deleted/deactivated users",
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("👑 Promote User", "usermgmt:promote:pick"),
          Markup.button.callback("✅ Whitelist", "usermgmt:whitelist:pick"),
        ],
        [Markup.button.callback("❌ Unwhitelist", "usermgmt:unwhitelist:pick")],
        [
          Markup.button.callback("👥 View Members", "admin_action:members"),
          Markup.button.callback(
            "🔍 Check Blocked",
            "admin_action:checkblocked"
          ),
        ],
        [
          Markup.button.callback("⬅️ Back", "admin_action:back"),
          Markup.button.callback("❌ Close", "admin_action:close"),
        ],
      ]).reply_markup,
    }
  );

  await safeAnswerCallback(ctx);
});

/**
 * User Picker for Promote Action
 */
userManagementCallbacks.action(/^usermgmt:promote:pick(?::(\d+))?$/, async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const match = ctx.match;
  const page = match[1] ? parseInt(match[1], 10) : 0;

  // Create or update session
  const session: UserManagementSession = {
    action: "promote",
    page,
  };
  setUserManagementSession(user.telegram_id, session);

  await showUserPicker(ctx, session, "👑 Select user to promote:");
  await safeAnswerCallback(ctx);
});

/**
 * User Picker for Whitelist Action
 */
userManagementCallbacks.action(/^usermgmt:whitelist:pick(?::(\d+))?$/, async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Moderator/Admin only");
    return;
  }

  const match = ctx.match;
  const page = match[1] ? parseInt(match[1], 10) : 0;

  const session: UserManagementSession = {
    action: "whitelist",
    page,
  };
  setUserManagementSession(user.telegram_id, session);

  await showUserPicker(ctx, session, "✅ Select user to whitelist:");
  await safeAnswerCallback(ctx);
});

/**
 * User Picker for Unwhitelist Action
 */
userManagementCallbacks.action(/^usermgmt:unwhitelist:pick(?::(\d+))?$/, async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Moderator/Admin only");
    return;
  }

  const match = ctx.match;
  const page = match[1] ? parseInt(match[1], 10) : 0;

  const session: UserManagementSession = {
    action: "unwhitelist",
    page,
  };
  setUserManagementSession(user.telegram_id, session);

  // Show only whitelisted users
  await showWhitelistedUsers(ctx, session);
  await safeAnswerCallback(ctx);
});

/**
 * User Selection Handler
 */
userManagementCallbacks.action(/^usermgmt:select:(\d+)$/, async (ctx) => {
  const user = ctx.dbUser!;
  const match = ctx.match;
  const targetUserId = parseInt(match[1], 10);

  const session = getUserManagementSession(user.telegram_id);
  if (!session) {
    await safeAnswerCallback(ctx, "❌ Session expired");
    return;
  }

  // Get target user info
  const targetUser = await queryOne<any>(
    "SELECT id, alias, role, reputation, is_whitelisted FROM users WHERE id = $1",
    [targetUserId]
  );

  if (!targetUser) {
    await safeAnswerCallback(ctx, "❌ User not found");
    return;
  }

  session.selectedUserId = targetUserId;
  session.selectedAlias = targetUser.alias;
  setUserManagementSession(user.telegram_id, session);

  if (session.action === "promote") {
    // Show role selector
    await showRoleSelector(ctx, targetUser);
  } else if (session.action === "whitelist") {
    // Confirm whitelist
    await showWhitelistConfirm(ctx, targetUser);
  } else if (session.action === "unwhitelist") {
    // Confirm unwhitelist
    await showUnwhitelistConfirm(ctx, targetUser);
  }

  await safeAnswerCallback(ctx);
});

/**
 * Role Selector for Promote
 */
async function showRoleSelector(
  ctx: any,
  targetUser: any
) {
  const rankEmoji = getRankEmoji(targetUser.reputation || 0);
  const currentRoleEmoji =
    targetUser.role === "admin" ? "👑" : targetUser.role === "mod" ? "🛡️" : "👤";

  await safeEditMessageText(
    ctx,
    `🔧 Admin / 👥 User Mgmt / 👑 Promote\n\n` +
      `<b>User:</b> ${rankEmoji} ${escapeHtml(targetUser.alias)}\n` +
      `<b>Current role:</b> ${currentRoleEmoji} ${targetUser.role}\n\n` +
      `Select new role:`,
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("👤 User", `usermgmt:promote:role:user:${targetUser.id}`),
          Markup.button.callback("🛡️ Mod", `usermgmt:promote:role:mod:${targetUser.id}`),
        ],
        [Markup.button.callback("👑 Admin", `usermgmt:promote:role:admin:${targetUser.id}`)],
        [
          Markup.button.callback("« Back", "usermgmt:promote:pick"),
          Markup.button.callback("🔒 Cancel", "admin_action:users"),
        ],
      ]).reply_markup,
    }
  );
}

/**
 * Execute Promote Action
 */
userManagementCallbacks.action(/^usermgmt:promote:role:(user|mod|admin):(\d+)$/, async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  const match = ctx.match;
  const newRole = match[1] as "user" | "mod" | "admin";
  const targetUserId = parseInt(match[2], 10);

  const session = getUserManagementSession(user.telegram_id);
  if (!session || session.selectedUserId !== targetUserId) {
    await safeAnswerCallback(ctx, "❌ Session expired");
    return;
  }

  try {
    const targetUser = await queryOne<any>(
      "SELECT alias, role FROM users WHERE id = $1",
      [targetUserId]
    );

    if (!targetUser) {
      await safeAnswerCallback(ctx, "❌ User not found");
      return;
    }

    // Update role
    await query("UPDATE users SET role = $1 WHERE id = $2", [newRole, targetUserId]);

    // Audit log
    await auditAdminAction(
      user.alias!,
      `Promoted ${escapeHtml(targetUser.alias)} to ${newRole}`,
      `Previous role: ${targetUser.role}`
    );

    // Clear session
    clearUserManagementSession(user.telegram_id);

    await safeEditMessageText(
      ctx,
      `✅ <b>Promotion Successful</b>\n\n` +
        `${escapeHtml(targetUser.alias)} has been promoted to <b>${newRole}</b>.`,
      {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard([
          [
            Markup.button.callback("⬅️ Back", "admin_action:users"),
            Markup.button.callback("❌ Close", "admin_action:close"),
          ],
        ]).reply_markup,
      }
    );

    await safeAnswerCallback(ctx, `Promoted to ${newRole}`);
  } catch (error) {
    logger.error("Error promoting user", { error });
    await safeAnswerCallback(ctx, "❌ Error promoting user");
  }
});

/**
 * Show Whitelist Confirmation
 */
async function showWhitelistConfirm(
  ctx: any,
  targetUser: any
) {
  const rankEmoji = getRankEmoji(targetUser.reputation || 0);

  await safeEditMessageText(
    ctx,
    `🔧 Admin / 👥 User Mgmt / ✅ Whitelist\n\n` +
      `<b>User:</b> ${rankEmoji} ${escapeHtml(targetUser.alias)}\n` +
      `<b>Current status:</b> ${targetUser.is_whitelisted ? "✅ Whitelisted" : "⚪ Not whitelisted"}\n\n` +
      `Whitelisted users bypass all quota requirements.\n\n` +
      `Confirm whitelist?`,
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [Markup.button.callback("✅ Confirm", `usermgmt:whitelist:confirm:${targetUser.id}`)],
        [
          Markup.button.callback("« Back", "usermgmt:whitelist:pick"),
          Markup.button.callback("🔒 Cancel", "admin_action:users"),
        ],
      ]).reply_markup,
    }
  );
}

/**
 * Execute Whitelist Action
 */
userManagementCallbacks.action(/^usermgmt:whitelist:confirm:(\d+)$/, async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Moderator/Admin only");
    return;
  }

  const match = ctx.match;
  const targetUserId = parseInt(match[1], 10);

  try {
    const targetUser = await queryOne<any>(
      "SELECT alias, is_whitelisted FROM users WHERE id = $1",
      [targetUserId]
    );

    if (!targetUser) {
      await safeAnswerCallback(ctx, "❌ User not found");
      return;
    }

    if (targetUser.is_whitelisted) {
      await safeAnswerCallback(ctx, "⚠️ Already whitelisted");
      return;
    }

    // Whitelist user
    await query("UPDATE users SET is_whitelisted = true WHERE id = $1", [targetUserId]);

    // Audit log
    await auditAdminAction(
      user.alias!,
      `Whitelisted ${escapeHtml(targetUser.alias)}`
    );

    // Clear session
    clearUserManagementSession(user.telegram_id);

    await safeEditMessageText(
      ctx,
      `✅ <b>Whitelist Successful</b>\n\n` +
        `${escapeHtml(targetUser.alias)} has been whitelisted.`,
      {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard([
          [
            Markup.button.callback("⬅️ Back", "admin_action:users"),
            Markup.button.callback("❌ Close", "admin_action:close"),
          ],
        ]).reply_markup,
      }
    );

    await safeAnswerCallback(ctx, "Whitelisted");
  } catch (error) {
    logger.error("Error whitelisting user", { error });
    await safeAnswerCallback(ctx, "❌ Error whitelisting user");
  }
});

/**
 * Show Unwhitelist Confirmation
 */
async function showUnwhitelistConfirm(
  ctx: any,
  targetUser: any
) {
  const rankEmoji = getRankEmoji(targetUser.reputation || 0);

  await safeEditMessageText(
    ctx,
    `🔧 Admin / 👥 User Mgmt / ❌ Unwhitelist\n\n` +
      `<b>User:</b> ${rankEmoji} ${escapeHtml(targetUser.alias)}\n\n` +
      `User will be subject to quota requirements again.\n\n` +
      `Confirm unwhitelist?`,
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [Markup.button.callback("✅ Confirm", `usermgmt:unwhitelist:confirm:${targetUser.id}`)],
        [
          Markup.button.callback("« Back", "usermgmt:unwhitelist:pick"),
          Markup.button.callback("🔒 Cancel", "admin_action:users"),
        ],
      ]).reply_markup,
    }
  );
}

/**
 * Execute Unwhitelist Action
 */
userManagementCallbacks.action(/^usermgmt:unwhitelist:confirm:(\d+)$/, async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Moderator/Admin only");
    return;
  }

  const match = ctx.match;
  const targetUserId = parseInt(match[1], 10);

  try {
    const targetUser = await queryOne<any>(
      "SELECT alias, is_whitelisted FROM users WHERE id = $1",
      [targetUserId]
    );

    if (!targetUser) {
      await safeAnswerCallback(ctx, "❌ User not found");
      return;
    }

    if (!targetUser.is_whitelisted) {
      await safeAnswerCallback(ctx, "⚠️ Already not whitelisted");
      return;
    }

    // Unwhitelist user
    await query("UPDATE users SET is_whitelisted = false WHERE id = $1", [targetUserId]);

    // Audit log
    await auditAdminAction(
      user.alias!,
      `Unwhitelisted ${escapeHtml(targetUser.alias)}`
    );

    // Clear session
    clearUserManagementSession(user.telegram_id);

    await safeEditMessageText(
      ctx,
      `✅ <b>Unwhitelist Successful</b>\n\n` +
        `${escapeHtml(targetUser.alias)} has been removed from whitelist.`,
      {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard([
          [
            Markup.button.callback("⬅️ Back", "admin_action:users"),
            Markup.button.callback("❌ Close", "admin_action:close"),
          ],
        ]).reply_markup,
      }
    );

    await safeAnswerCallback(ctx, "Unwhitelisted");
  } catch (error) {
    logger.error("Error unwhitelisting user", { error });
    await safeAnswerCallback(ctx, "❌ Error unwhitelisting user");
  }
});

/**
 * Helper: Show User Picker
 */
async function showUserPicker(
  ctx: any,
  session: UserManagementSession,
  title: string
) {
  const pageSize = 10;
  const offset = session.page * pageSize;

  // Get users (exclude bots and banned)
  const users = await queryMany<any>(
    `SELECT id, alias, role, reputation
     FROM users
     WHERE alias IS NOT NULL
       AND is_banned = false
       AND joined_at IS NOT NULL
     ORDER BY alias ASC
     LIMIT $1 OFFSET $2`,
    [pageSize, offset]
  );

  const totalCount = await queryOne<any>(
    `SELECT COUNT(*) as count FROM users WHERE alias IS NOT NULL AND is_banned = false AND joined_at IS NOT NULL`
  );

  const total = totalCount?.count || 0;
  const totalPages = Math.ceil(total / pageSize);
  const currentPage = session.page + 1;

  let message = `${title}\n\n`;
  message += `<b>Page ${currentPage} of ${totalPages}</b> (${total} users)\n\n`;

  const buttons: any[] = [];

  for (const u of users) {
    const rankEmoji = getRankEmoji(u.reputation || 0);
    const roleEmoji =
      u.role === "admin" ? "👑" : u.role === "mod" ? "🛡️" : "👤";
    buttons.push([
      Markup.button.callback(
        `${rankEmoji} ${u.alias} ${roleEmoji}`,
        `usermgmt:select:${u.id}`
      ),
    ]);
  }

  // Pagination buttons
  const navButtons: any[] = [];
  if (session.page > 0) {
    navButtons.push(
      Markup.button.callback(
        "⬅️ Prev",
        `usermgmt:${session.action}:pick:${session.page - 1}`
      )
    );
  }
  if (currentPage < totalPages) {
    navButtons.push(
      Markup.button.callback(
        "Next ➡️",
        `usermgmt:${session.action}:pick:${session.page + 1}`
      )
    );
  }
  if (navButtons.length > 0) {
    buttons.push(navButtons);
  }

  buttons.push([
    Markup.button.callback("« Back", "admin_action:users"),
    Markup.button.callback("🔒 Cancel", "admin_action:close"),
  ]);

  await safeEditMessageText(ctx, message, {
    parse_mode: "HTML",
    reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
  });
}

/**
 * Helper: Show Whitelisted Users
 */
async function showWhitelistedUsers(
  ctx: any,
  session: UserManagementSession
) {
  const pageSize = 10;
  const offset = session.page * pageSize;

  // Get whitelisted users only
  const users = await queryMany<any>(
    `SELECT id, alias, role, reputation
     FROM users
     WHERE is_whitelisted = true
       AND alias IS NOT NULL
     ORDER BY alias ASC
     LIMIT $1 OFFSET $2`,
    [pageSize, offset]
  );

  const totalCount = await queryOne<any>(
    `SELECT COUNT(*) as count FROM users WHERE is_whitelisted = true AND alias IS NOT NULL`
  );

  const total = totalCount?.count || 0;
  const totalPages = Math.ceil(total / pageSize);
  const currentPage = session.page + 1;

  let message = `❌ <b>Select user to unwhitelist:</b>\n\n`;
  message += `<b>Page ${currentPage} of ${totalPages}</b> (${total} whitelisted)\n\n`;

  if (users.length === 0) {
    message += `<i>No whitelisted users found.</i>`;
  }

  const buttons: any[] = [];

  for (const u of users) {
    const rankEmoji = getRankEmoji(u.reputation || 0);
    const roleEmoji =
      u.role === "admin" ? "👑" : u.role === "mod" ? "🛡️" : "👤";
    buttons.push([
      Markup.button.callback(
        `${rankEmoji} ${u.alias} ${roleEmoji}`,
        `usermgmt:select:${u.id}`
      ),
    ]);
  }

  // Pagination buttons
  const navButtons: any[] = [];
  if (session.page > 0) {
    navButtons.push(
      Markup.button.callback(
        "⬅️ Prev",
        `usermgmt:unwhitelist:pick:${session.page - 1}`
      )
    );
  }
  if (currentPage < totalPages) {
    navButtons.push(
      Markup.button.callback(
        "Next ➡️",
        `usermgmt:unwhitelist:pick:${session.page + 1}`
      )
    );
  }
  if (navButtons.length > 0) {
    buttons.push(navButtons);
  }

  buttons.push([
    Markup.button.callback("« Back", "admin_action:users"),
    Markup.button.callback("🔒 Cancel", "admin_action:close"),
  ]);

  await safeEditMessageText(ctx, message, {
    parse_mode: "HTML",
    reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
  });
}

/**
 * View Members - shows statistics and /members command info
 */
userManagementCallbacks.action("admin_action:members", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Moderator/Admin only");
    return;
  }

  await safeAnswerCallback(ctx, "Loading members...");

  // Get member counts for display
  const activeCount = await queryOne<any>(
    "SELECT COUNT(*) as count FROM users WHERE joined_at IS NOT NULL AND is_banned = false"
  );
  const inactiveCount = await queryOne<any>(
    "SELECT COUNT(*) as count FROM users WHERE joined_at IS NULL"
  );
  const bannedCount = await queryOne<any>(
    "SELECT COUNT(*) as count FROM users WHERE is_banned = true"
  );

  await safeEditMessageText(
    ctx,
    `👥 <b>Member Management</b>\n\n` +
      `<b>Member Statistics:</b>\n` +
      `• Active members: ${activeCount?.count || 0}\n` +
      `• Inactive members: ${inactiveCount?.count || 0}\n` +
      `• Banned members: ${bannedCount?.count || 0}\n\n` +
      `To view the full interactive member list with search and pagination, use:\n` +
      `<code>/members</code>`,
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [
          Markup.button.callback("⬅️ Back", "admin_action:users"),
          Markup.button.callback("❌ Close", "admin_action:close"),
        ],
      ]).reply_markup,
    }
  );
});

/**
 * Check Blocked Users - scan for blocked/deleted/deactivated users
 */
userManagementCallbacks.action("admin_action:checkblocked", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  await safeAnswerCallback(ctx, "Starting check...");

  // Update message to show progress
  await safeEditMessageText(
    ctx,
    "🔍 <b>Checking for Blocked/Deleted Users...</b>\n\nLoading users...",
    { parse_mode: "HTML" }
  );

  // Run the check blocked users logic
  const users = await queryMany<any>(
    "SELECT id, telegram_id, alias, first_name, last_name, username FROM users WHERE joined_at IS NOT NULL ORDER BY id"
  );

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

  for (const checkUser of users) {
    checked++;

    // Update progress with visual progress bar
    if (shouldUpdateProgress(checked, users.length, lastUpdate)) {
      lastUpdate = checked;
      try {
        const progressBar = createProgressBar(
          checked,
          users.length,
          15,
          true,
          startTime
        );

        await safeEditMessageText(
          ctx,
          `🔍 <b>Checking for Blocked/Deleted Users...</b>\n\n` +
            `${progressBar}\n` +
            `Found: ${blockedOrDeleted.length} inaccessible`,
          { parse_mode: "HTML" }
        );
      } catch (error) {
        // Ignore edit errors
      }
    }

    try {
      await ctx.telegram.sendChatAction(checkUser.telegram_id, "typing");
      await new Promise((resolve) => setTimeout(resolve, 50));
    } catch (error: any) {
      // Determine the type of error
      let status: "blocked" | "deleted" | "deactivated" | "unreachable" =
        "blocked";
      const errorMsg = (
        error instanceof Error ? error.message : String(error)
      ).toLowerCase();
      const errorDescription = error.response?.description?.toLowerCase() || "";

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
        errorDescription.includes("bot was blocked")
      ) {
        status = "blocked";
      } else {
        status = "unreachable";
      }

      // Construct name from available data
      const nameParts = [];
      if (checkUser.first_name) nameParts.push(checkUser.first_name);
      if (checkUser.last_name) nameParts.push(checkUser.last_name);
      const name = nameParts.length > 0 ? nameParts.join(" ") : "Unknown";

      blockedOrDeleted.push({
        name,
        username: checkUser.username || null,
        telegramId: checkUser.telegram_id,
        alias: checkUser.alias,
        status,
      });
    }
  }

  if (blockedOrDeleted.length === 0) {
    await safeEditMessageText(
      ctx,
      `✅ <b>Check Complete</b>\n\n` +
        `No blocked, deleted, or deactivated users found.\n` +
        `All ${users.length} users are reachable.`,
      {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard([
          [
            Markup.button.callback("⬅️ Back", "admin_action:users"),
            Markup.button.callback("❌ Close", "admin_action:close"),
          ],
        ]).reply_markup,
      }
    );
    return;
  }

  // Store scan results in cache for deletion callbacks
  const { storeCheckBlockedResults } = await import(
    "../checkBlockedCallbacks"
  );
  const scanId = await storeCheckBlockedResults(
    user.telegram_id,
    blockedOrDeleted
  );

  // Group by status
  const blocked = blockedOrDeleted.filter((u) => u.status === "blocked");
  const deleted = blockedOrDeleted.filter((u) => u.status === "deleted");
  const deactivated = blockedOrDeleted.filter(
    (u) => u.status === "deactivated"
  );
  const unreachable = blockedOrDeleted.filter(
    (u) => u.status === "unreachable"
  );

  let message = `⚠️ <b>Found ${blockedOrDeleted.length} Inaccessible Users</b>\n\n`;

  if (blocked.length > 0) message += `🚫 Blocked: ${blocked.length}\n`;
  if (deleted.length > 0) message += `❌ Deleted: ${deleted.length}\n`;
  if (deactivated.length > 0)
    message += `⚠️ Deactivated: ${deactivated.length}\n`;
  if (unreachable.length > 0)
    message += `📵 Unreachable: ${unreachable.length}\n`;
  message += `\n`;

  const displayLimit = 10;
  const usersToDisplay = blockedOrDeleted.slice(0, displayLimit);

  for (const blockedUser of usersToDisplay) {
    const aliasStr = blockedUser.alias
      ? `${escapeHtml(blockedUser.alias)} - `
      : "";
    const statusEmoji = {
      blocked: "🚫",
      deleted: "❌",
      deactivated: "⚠️",
      unreachable: "📵",
    }[blockedUser.status];
    message += `${statusEmoji} ${aliasStr}${escapeHtml(
      blockedUser.name
    )} (ID: ${blockedUser.telegramId})\n`;
  }

  if (blockedOrDeleted.length > displayLimit) {
    message += `\n<i>...and ${
      blockedOrDeleted.length - displayLimit
    } more</i>\n`;
  }

  // Create buttons for deletion options
  const buttons: any[][] = [];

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

  buttons.push([
    Markup.button.callback(
      `🗑️ Delete All (${blockedOrDeleted.length})`,
      `delete_blocked:${scanId}:all`
    ),
  ]);

  buttons.push([
    Markup.button.callback("⬅️ Back", "admin_action:users"),
    Markup.button.callback("❌ Close", "admin_action:close"),
  ]);

  await safeEditMessageText(ctx, message, {
    parse_mode: "HTML",
    reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
  });
});
