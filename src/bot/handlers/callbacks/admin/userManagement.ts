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
import { query, queryOne, queryMany } from "../../../../db";
import { getRankEmoji } from "../../../services/rankService";
import { getTotalBannedCount } from "../../../services/user";
import { roleCache } from "../../../services/roleService";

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
    "SELECT id, alias, role, role_id, reputation, is_whitelisted FROM users WHERE id = $1",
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
      "SELECT alias, role, role_id FROM users WHERE id = $1",
      [targetUserId]
    );

    if (!targetUser) {
      await safeAnswerCallback(ctx, "❌ User not found");
      return;
    }

    // Look up the role_id for the new role name
    const newRoleObj = roleCache.getByName(newRole);
    const newRoleId = newRoleObj?.id;

    // Dual-write: update both role (legacy enum) and role_id (new FK)
    if (newRoleId) {
      await query("UPDATE users SET role = $1, role_id = $3 WHERE id = $2", [newRole, targetUserId, newRoleId]);
    } else {
      await query("UPDATE users SET role = $1 WHERE id = $2", [newRole, targetUserId]);
    }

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
  const bannedCount = await getTotalBannedCount();

  await safeEditMessageText(
    ctx,
    `👥 <b>Member Management</b>\n\n` +
      `<b>Member Statistics:</b>\n` +
      `• Active members: ${activeCount?.count || 0}\n` +
      `• Inactive members: ${inactiveCount?.count || 0}\n` +
      `• Banned members: ${bannedCount}\n\n` +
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
 * Check Blocked Users - enqueue background scan for blocked/deleted/deactivated users
 */
userManagementCallbacks.action("admin_action:checkblocked", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin only");
    return;
  }

  try {
    const { enqueueAdminOpsJob } = await import("../../../../queue");

    const result = await enqueueAdminOpsJob({
      adminUserId: user.id,
      adminChatId: ctx.chat!.id,
      adminAlias: user.alias!,
      operation: "checkBlocked",
      createdAt: Date.now(),
    });

    if (result.success) {
      await safeEditMessageText(
        ctx,
        `✅ <b>Check Blocked Users - Queued</b>\n\n` +
          `The scan is processing in the background.\n` +
          `You will receive the results shortly.\n\n` +
          `Job ID: <code>${result.jobId}</code>`,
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

      await safeAnswerCallback(ctx, "Scan queued...");

      logger.info(`Admin ${user.alias} queued checkBlocked from inline menu`, {
        jobId: result.jobId,
      });
    } else {
      throw new Error(result.error || "Failed to enqueue job");
    }
  } catch (error) {
    logger.error("Error enqueueing checkBlocked job from inline menu", { error });

    await safeEditMessageText(
      ctx,
      `❌ <b>Failed to Queue Scan</b>\n\n` +
        `An error occurred. Check the logs for details.`,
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

    await safeAnswerCallback(ctx, "❌ Failed to queue scan", true);
  }
});
