// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Quick Moderation Callbacks
 * Interactive moderation flows with user picker, duration selector, and active mutes viewer
 */

import { Composer, InlineKeyboard } from "grammy";
import { BotContext } from "../../../middleware/auth";
import { logger } from "../../../../utils/logger";
import { LRUCache } from "../../../../utils/lruCache";
import {
  safeAnswerCallback,
  safeEditMessageText,
  hasModerationPermission,
} from "../shared/helpers";
import { auditAdminAction } from "../../../../utils/auditLog";
import { escapeHtml } from "../../../../utils/telegram";
import { query, queryOne, queryMany } from "../../../../db";
import { settingsManager } from "../../../../utils/settingsManager";
import { canModerate } from "../../../services/roleService";

export const quickModerationCallbacks = new Composer<BotContext>();

// Session interfaces
export interface UserPickerSession {
  action: "promote" | "whitelist" | "unwhitelist" | "warn" | "mute" | "kick" | "ban";
  searchQuery?: string;
  page: number;
  sourceCallback: string; // For breadcrumb
}

export interface DurationSelectorSession {
  action: "mute" | "ban";
  targetUserId: number;
  targetAlias: string;
  awaitingCustomInput?: boolean;
  sourceCallback: string;
}

export interface ModerationActionSession {
  action: "warn" | "mute" | "kick" | "ban";
  targetUserId: number;
  targetAlias: string;
  duration?: number; // in minutes
  awaitingReason?: boolean;
  sourceCallback: string;
}

// Session caches
const userPickerSessions = new LRUCache<number, UserPickerSession>({
  maxSize: 1000,
  ttlMs: 15 * 60 * 1000, // 15 minutes
});

const durationSelectorSessions = new LRUCache<number, DurationSelectorSession>({
  maxSize: 1000,
  ttlMs: 15 * 60 * 1000,
});

const moderationActionSessions = new LRUCache<number, ModerationActionSession>({
  maxSize: 1000,
  ttlMs: 15 * 60 * 1000,
});

// Start auto-cleanup
userPickerSessions.startAutoCleanup();
durationSelectorSessions.startAutoCleanup();
moderationActionSessions.startAutoCleanup();

/**
 * Export session accessors
 */
export function getUserPickerSession(telegramId: number): UserPickerSession | undefined {
  return userPickerSessions.get(telegramId);
}

export function clearUserPickerSession(telegramId: number): void {
  userPickerSessions.delete(telegramId);
}

export function getDurationSelectorSession(telegramId: number): DurationSelectorSession | undefined {
  return durationSelectorSessions.get(telegramId);
}

export function clearDurationSelectorSession(telegramId: number): void {
  durationSelectorSessions.delete(telegramId);
}

export function getModerationActionSession(telegramId: number): ModerationActionSession | undefined {
  return moderationActionSessions.get(telegramId);
}

export function clearModerationActionSession(telegramId: number): void {
  moderationActionSessions.delete(telegramId);
}

export function setModerationActionSession(
  telegramId: number,
  session: ModerationActionSession
): void {
  moderationActionSessions.set(telegramId, session);
}

/**
 * Moderation Submenu (from /admin)
 * Consolidates quick mod actions, active mutes, and view warnings
 */
quickModerationCallbacks.callbackQuery("admin:moderation", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Moderator/Admin only");
    return;
  }

  await safeEditMessageText(
    ctx,
    "🔧 Admin / ⚡ Moderation\n\n" +
      "Select an action:",
    {
      parse_mode: "HTML",
      reply_markup: new InlineKeyboard()
        .text("⚡ Quick Mod Actions", "admin:quickmod")
        .row()
        .text("👁️ Active Mutes", "quickmod:activemutes").text("📋 View Warnings", "warnings:list")
        .row()
        .text("⬅️ Back", "admin_action:back").text("❌ Close", "admin_action:close"),
    }
  );

  await safeAnswerCallback(ctx);
});

/**
 * Quick Moderation Main Menu
 */
quickModerationCallbacks.callbackQuery("admin:quickmod", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Moderator/Admin only");
    return;
  }

  const message =
    `🔧 Admin / ⚡ Moderation / ⚡ Quick Mod\n\n` +
    `Select a moderation action:`;

  await safeEditMessageText(ctx, message, {
    parse_mode: "HTML",
    reply_markup: new InlineKeyboard()
      .text("⚠️ Warn User", "quickmod:warn").text("🔇 Mute User", "quickmod:mute")
      .row()
      .text("👢 Kick User", "quickmod:kick").text("🚫 Ban User", "quickmod:ban")
      .row()
      .text("👁️ Active Mutes", "quickmod:activemutes")
      .row()
      .text("⬅️ Back", "admin:moderation").text("❌ Close", "admin_action:close"),
  });

  await safeAnswerCallback(ctx);
});

/**
 * Active Mutes Viewer - Shows all currently muted users
 */
quickModerationCallbacks.callbackQuery(/^quickmod:activemutes(?::refresh)?$/, async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Moderator/Admin only");
    return;
  }

  try {
    // Query for active mutes
    const sql = `
      SELECT
        u.id as user_id,
        u.alias,
        u.reputation,
        m.created_at as muted_at,
        m.duration_minutes,
        m.reason,
        m.moderator_user_id,
        mod.alias as moderator_alias
      FROM moderation_actions m
      JOIN users u ON u.id = m.user_id
      LEFT JOIN users mod ON mod.id = m.moderator_user_id
      WHERE m.action = 'mute'
        AND m.unmuted_at IS NULL
        AND (m.duration_minutes IS NULL OR
             m.created_at + (m.duration_minutes || ' minutes')::INTERVAL > NOW())
      ORDER BY m.created_at DESC
      LIMIT 20
    `;

    const mutes = await queryMany<any>(sql);

    let message = `🔧 Admin / ⚡ Quick Mod / 👁️ Active Mutes\n\n`;

    if (mutes.length === 0) {
      message += `<i>No users are currently muted.</i>`;
    } else {
      message += `Currently muted: <b>${mutes.length}</b> user${mutes.length !== 1 ? "s" : ""}\n`;
      message += `━━━━━━━━━━━━━━━━━━━━━━\n\n`;

      for (const mute of mutes) {
        // Calculate rank emoji
        const rankEmoji = getRankEmoji(mute.reputation);

        // Format muted time ago
        const mutedAt = new Date(mute.muted_at);
        const mutedAgo = formatTimeAgo(mutedAt);

        // Calculate expiration
        let expiresInfo = "";
        if (mute.duration_minutes) {
          const expiresAt = new Date(mutedAt.getTime() + mute.duration_minutes * 60 * 1000);
          const expiresIn = formatTimeRemaining(expiresAt);
          expiresInfo = ` | Expires: ${expiresIn}`;
        } else {
          expiresInfo = ` | Permanent`;
        }

        message += `${rankEmoji} <b>${escapeHtml(mute.alias)}</b>\n`;
        message += `  Muted: ${mutedAgo} ago${expiresInfo}\n`;
        message += `  Reason: ${escapeHtml(mute.reason || "No reason")}\n`;
        message += `  By: ${escapeHtml(mute.moderator_alias || "System")}\n\n`;
      }
    }

    const keyboard = new InlineKeyboard();

    // Add unmute buttons (up to 10 users)
    if (mutes.length > 0) {
      message += `Select a user to unmute:`;

      const unmuteItems = mutes.slice(0, 10).map((mute, index) => ({
        text: `${index + 1}. ${mute.alias.substring(0, 15)}`,
        data: `quickmod:unmute:${mute.user_id}`,
      }));

      // Arrange unmute buttons in rows of 2
      for (let i = 0; i < unmuteItems.length; i++) {
        keyboard.text(unmuteItems[i].text, unmuteItems[i].data);
        if (i % 2 === 1 || i === unmuteItems.length - 1) {
          keyboard.row();
        }
      }
    }

    keyboard.text("🔄 Refresh", "quickmod:activemutes:refresh");
    keyboard.row();
    keyboard.text("🔙 Back", "admin:quickmod").text("🔒 Close", "admin_action:close");

    await safeEditMessageText(ctx, message, {
      parse_mode: "HTML",
      reply_markup: keyboard,
    });

    await safeAnswerCallback(ctx);
  } catch (error) {
    logger.error("Failed to load active mutes", { error });
    await safeAnswerCallback(
      ctx,
      `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`,
      true
    );
  }
});

/**
 * Unmute user
 */
quickModerationCallbacks.callbackQuery(/^quickmod:unmute:(\d+)$/, async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Moderator/Admin only");
    return;
  }

  const match = ctx.match;
  const targetUserId = parseInt(match[1], 10);

  try {
    // Get target user info
    const targetUser = await queryOne<any>(
      "SELECT alias FROM users WHERE id = $1",
      [targetUserId]
    );

    if (!targetUser) {
      await safeAnswerCallback(ctx, "❌ User not found", true);
      return;
    }

    // Update moderation action to mark as unmuted
    await query(
      `UPDATE moderation_actions
       SET unmuted_at = NOW(), unmuted_by_user_id = $1
       WHERE user_id = $2 AND action = 'mute' AND unmuted_at IS NULL`,
      [user.id, targetUserId]
    );

    await auditAdminAction(
      user.alias!,
      `Unmuted User: ${targetUser.alias}`,
      `User manually unmuted by ${user.alias}`
    );

    await safeAnswerCallback(ctx, `✅ ${targetUser.alias} has been unmuted`, false);

    // Note: User can manually refresh the active mutes view using the refresh button
  } catch (error) {
    logger.error("Failed to unmute user", { error, targetUserId });
    await safeAnswerCallback(
      ctx,
      `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`,
      true
    );
  }
});

/**
 * Warn User - Start user picker
 */
quickModerationCallbacks.callbackQuery("quickmod:warn", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Moderator/Admin only");
    return;
  }

  // Create user picker session
  userPickerSessions.set(user.telegram_id, {
    action: "warn",
    page: 0,
    sourceCallback: "admin:quickmod",
  });

  await showUserPicker(ctx, "warn", 0);
});

/**
 * Mute User - Start user picker
 */
quickModerationCallbacks.callbackQuery("quickmod:mute", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Moderator/Admin only");
    return;
  }

  userPickerSessions.set(user.telegram_id, {
    action: "mute",
    page: 0,
    sourceCallback: "admin:quickmod",
  });

  await showUserPicker(ctx, "mute", 0);
});

/**
 * Kick User - Start user picker
 */
quickModerationCallbacks.callbackQuery("quickmod:kick", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Moderator/Admin only");
    return;
  }

  userPickerSessions.set(user.telegram_id, {
    action: "kick",
    page: 0,
    sourceCallback: "admin:quickmod",
  });

  await showUserPicker(ctx, "kick", 0);
});

/**
 * Ban User - Start user picker
 */
quickModerationCallbacks.callbackQuery("quickmod:ban", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Moderator/Admin only");
    return;
  }

  userPickerSessions.set(user.telegram_id, {
    action: "ban",
    page: 0,
    sourceCallback: "admin:quickmod",
  });

  await showUserPicker(ctx, "ban", 0);
});

/**
 * User Picker - Pagination handler
 */
quickModerationCallbacks.callbackQuery(/^quickmod:picker:(\w+):(\d+)$/, async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Moderator/Admin only");
    return;
  }

  const match = ctx.match;
  const action = match[1] as "warn" | "mute" | "kick" | "ban";
  const page = parseInt(match[2], 10);

  await showUserPicker(ctx, action, page);
});

/**
 * User Selected - Show duration or reason prompt
 */
quickModerationCallbacks.callbackQuery(/^quickmod:select:(\d+)$/, async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Moderator/Admin only");
    return;
  }

  const session = userPickerSessions.get(user.telegram_id);
  if (!session) {
    await safeAnswerCallback(ctx, "❌ Session expired. Please start again.", true);
    return;
  }

  const match = ctx.match;
  const targetUserId = parseInt(match[1], 10);

  try {
    // Get target user info
    const targetUser = await queryOne<any>(
      "SELECT id, alias, role, role_id FROM users WHERE id = $1",
      [targetUserId]
    );

    if (!targetUser) {
      await safeAnswerCallback(ctx, "❌ User not found", true);
      return;
    }

    // Check if moderator can moderate this user (hierarchy-based)
    if (!canModerate(user, targetUser)) {
      await safeAnswerCallback(ctx, "❌ You cannot moderate this user (insufficient role hierarchy)", true);
      return;
    }

    // Clear user picker session
    clearUserPickerSession(user.telegram_id);

    // If mute action, show duration selector
    if (session.action === "mute") {
      durationSelectorSessions.set(user.telegram_id, {
        action: "mute",
        targetUserId: targetUser.id,
        targetAlias: targetUser.alias,
        sourceCallback: "admin:quickmod",
      });

      await showDurationSelector(ctx, targetUser);
      return;
    }

    // For warn/kick/ban, go straight to reason prompt
    moderationActionSessions.set(user.telegram_id, {
      action: session.action as "warn" | "kick" | "ban",
      targetUserId: targetUser.id,
      targetAlias: targetUser.alias,
      awaitingReason: true,
      sourceCallback: "admin:quickmod",
    });

    const actionEmoji = session.action === "warn" ? "⚠️" : session.action === "kick" ? "👢" : "🚫";
    const actionName = session.action.charAt(0).toUpperCase() + session.action.slice(1);

    await safeEditMessageText(
      ctx,
      `🔧 Admin / ⚡ Quick Mod / ${actionEmoji} ${actionName} / 📝 Reason\n\n` +
        `Target: <b>${escapeHtml(targetUser.alias)}</b>\n\n` +
        `Please reply with the reason for this ${session.action} action.\n\n` +
        `<i>Type your reason below (or /cancel to abort):</i>`,
      {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard()
          .text("❌ Cancel", "admin:quickmod"),
      }
    );

    await safeAnswerCallback(ctx);
  } catch (error) {
    logger.error("Failed to process user selection", { error, targetUserId });
    await safeAnswerCallback(
      ctx,
      `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`,
      true
    );
  }
});

/**
 * Duration Selector - Show mute duration options
 */
async function showDurationSelector(ctx: BotContext, targetUser: any) {
  const muteDurations = settingsManager.getMuteDurations();

  let message =
    `🔧 Admin / ⚡ Quick Mod / 🔇 Mute / ⏱️ Duration\n\n` +
    `Muting: <b>${escapeHtml(targetUser.alias)}</b>\n\n` +
    `Select mute duration:\n\n`;

  const keyboard = new InlineKeyboard();

  // Preset durations
  muteDurations.forEach((duration) => {
    const minutes = parseInt(duration, 10);
    let label = "";

    if (minutes < 60) {
      label = `${minutes}m`;
    } else if (minutes < 1440) {
      label = `${minutes / 60}h`;
    } else {
      label = `${minutes / 1440}d`;
    }

    keyboard.text(label, `quickmod:duration:${minutes}`).row();
  });

  // Add permanent and custom options
  keyboard.text("♾️ Permanent", "quickmod:duration:permanent").row();
  keyboard.text("⏱️ Custom Duration", "quickmod:duration:custom").row();
  keyboard.text("❌ Cancel", "admin:quickmod");

  await safeEditMessageText(ctx, message, {
    parse_mode: "HTML",
    reply_markup: keyboard,
  });

  await safeAnswerCallback(ctx);
}

/**
 * Duration Selected - Prompt for reason
 */
quickModerationCallbacks.callbackQuery(/^quickmod:duration:(permanent|custom|\d+)$/, async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Moderator/Admin only");
    return;
  }

  const session = durationSelectorSessions.get(user.telegram_id);
  if (!session) {
    await safeAnswerCallback(ctx, "❌ Session expired. Please start again.", true);
    return;
  }

  const match = ctx.match;
  const durationStr = match[1];

  if (durationStr === "custom") {
    // Prompt for custom duration
    await safeEditMessageText(
      ctx,
      `🔇 <b>Mute ${escapeHtml(session.targetAlias)}</b>\n\n` +
        `Please enter custom duration in minutes:\n\n` +
        `<i>Example: 120 (for 2 hours)</i>`,
      {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard()
          .text("❌ Cancel", "admin:quickmod"),
      }
    );

    durationSelectorSessions.set(user.telegram_id, {
      ...session,
      awaitingCustomInput: true,
    });

    await safeAnswerCallback(ctx);
    return;
  }

  const duration = durationStr === "permanent" ? null : parseInt(durationStr, 10);

  // Clear duration selector session
  clearDurationSelectorSession(user.telegram_id);

  // Create moderation action session
  moderationActionSessions.set(user.telegram_id, {
    action: "mute",
    targetUserId: session.targetUserId,
    targetAlias: session.targetAlias,
    duration: duration ?? undefined,
    awaitingReason: true,
    sourceCallback: "admin:quickmod",
  });

  const durationText = duration ? `${duration} minutes` : "permanent";

  await safeEditMessageText(
    ctx,
    `🔧 Admin / ⚡ Quick Mod / 🔇 Mute / 📝 Reason\n\n` +
      `Target: <b>${escapeHtml(session.targetAlias)}</b>\n` +
      `Duration: <b>${durationText}</b>\n\n` +
      `Please reply with the reason for this mute.\n\n` +
      `<i>Type your reason below (or /cancel to abort):</i>`,
    {
      parse_mode: "HTML",
      reply_markup: new InlineKeyboard()
        .text("❌ Cancel", "admin:quickmod"),
    }
  );

  await safeAnswerCallback(ctx);
});

/**
 * Show User Picker
 */
async function showUserPicker(
  ctx: BotContext,
  action: "warn" | "mute" | "kick" | "ban",
  page: number
) {
  const USERS_PER_PAGE = 10;
  const offset = page * USERS_PER_PAGE;

  try {
    // Get active users (exclude banned and archived, ordered by last active).
    // Keep broader scope than /members (includes unapproved users so mods can
    // still act on them), but the SELECT and COUNT must apply the same filters
    // so pagination totals stay honest.
    const sql = `
      SELECT id, alias, reputation, last_active_at
      FROM users
      WHERE alias IS NOT NULL
        AND is_banned = false
        AND is_archived = FALSE
      ORDER BY last_active_at DESC NULLS LAST
      LIMIT $1 OFFSET $2
    `;

    const users = await queryMany<any>(sql, [USERS_PER_PAGE, offset]);

    // Get total count (must match the SELECT filters exactly)
    const countResult = await queryOne<any>(
      "SELECT COUNT(*) as count FROM users WHERE alias IS NOT NULL AND is_banned = false AND is_archived = FALSE"
    );
    const totalUsers = countResult?.count || 0;
    const totalPages = Math.ceil(totalUsers / USERS_PER_PAGE);

    const actionEmoji =
      action === "warn" ? "⚠️" : action === "mute" ? "🔇" : action === "kick" ? "👢" : "🚫";
    const actionName = action.charAt(0).toUpperCase() + action.slice(1);

    let message =
      `🔧 Admin / ⚡ Quick Mod / ${actionEmoji} ${actionName}\n\n` +
      `Select a user to ${action}:\n\n` +
      `Page ${page + 1} of ${totalPages}\n` +
      `━━━━━━━━━━━━━━━━━━━━━━\n\n`;

    const keyboard = new InlineKeyboard();

    if (users.length === 0) {
      message += `<i>No users found.</i>`;
    } else {
      users.forEach((user, index) => {
        const rankEmoji = getRankEmoji(user.reputation);
        keyboard.text(
          `${index + 1}. ${rankEmoji} ${user.alias.substring(0, 20)}`,
          `quickmod:select:${user.id}`
        ).row();
      });
    }

    // Pagination buttons
    if (page > 0) {
      keyboard.text("⬅️ Prev", `quickmod:picker:${action}:${page - 1}`);
    }
    if (page < totalPages - 1) {
      keyboard.text("➡️ Next", `quickmod:picker:${action}:${page + 1}`);
    }
    if (page > 0 || page < totalPages - 1) {
      keyboard.row();
    }

    keyboard.text("🔙 Back", "admin:quickmod").text("🔒 Close", "admin_action:close");

    await safeEditMessageText(ctx, message, {
      parse_mode: "HTML",
      reply_markup: keyboard,
    });

    await safeAnswerCallback(ctx);
  } catch (error) {
    logger.error("Failed to show user picker", { error, action, page });
    await safeAnswerCallback(
      ctx,
      `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`,
      true
    );
  }
}

/**
 * Helper: Get rank emoji from reputation
 */
function getRankEmoji(reputation: number): string {
  if (reputation >= 1000) return "💎";
  if (reputation >= 500) return "🏆";
  if (reputation >= 200) return "🥇";
  if (reputation >= 50) return "🥈";
  return "🥉";
}


/**
 * Helper: Format time ago
 */
function formatTimeAgo(date: Date): string {
  const now = new Date();
  const diffMs = now.getTime() - date.getTime();
  const diffMins = Math.floor(diffMs / (1000 * 60));

  if (diffMins < 1) return "< 1 min";
  if (diffMins < 60) return `${diffMins} min`;

  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `${diffHours}h`;

  const diffDays = Math.floor(diffHours / 24);
  return `${diffDays}d`;
}

/**
 * Helper: Format time remaining
 */
function formatTimeRemaining(date: Date): string {
  const now = new Date();
  const diffMs = date.getTime() - now.getTime();

  if (diffMs <= 0) return "expired";

  const diffMins = Math.floor(diffMs / (1000 * 60));

  if (diffMins < 1) return "< 1 min";
  if (diffMins < 60) return `in ${diffMins} min`;

  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `in ${diffHours}h`;

  const diffDays = Math.floor(diffHours / 24);
  return `in ${diffDays}d`;
}
