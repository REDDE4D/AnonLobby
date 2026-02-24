/**
 * Help Callbacks
 * Interactive help menu with button navigation
 */

import { Composer, Markup } from "telegraf";
import { BotContext } from "../../../middleware/auth";
import {
  safeAnswerCallback,
  safeEditMessageText,
  hasModerationPermission,
  hasAdminPermission,
} from "../shared/helpers";
import { config } from "../../../../utils/config";
import { settingsManager } from "../../../../utils/settingsManager";

export const helpCallbacks = new Composer<BotContext>();

// ============================================================================
// Keyboard Generators
// ============================================================================

/**
 * Create main help menu keyboard based on user role
 */
function createMainHelpKeyboard(role: string) {
  const isMod = role === "mod" || role === "admin";
  const isAdmin = role === "admin";

  const rows = [
    [
      Markup.button.callback("⚡ Basic", "help:basic"),
      Markup.button.callback("👥 Social", "help:social"),
    ],
    [
      Markup.button.callback("🏆 Ranks", "help:ranks"),
      Markup.button.callback("📋 Info", "help:info"),
    ],
    [
      Markup.button.callback("📦 Archive", "help:archive"),
    ],
  ];

  // Add mod/admin buttons if applicable
  if (isMod || isAdmin) {
    const modAdminRow = [];
    if (isMod) {
      modAdminRow.push(Markup.button.callback("🔧 Mod", "help:mod"));
    }
    if (isAdmin) {
      modAdminRow.push(Markup.button.callback("⚙️ Admin", "help:admin"));
    }
    if (modAdminRow.length > 0) {
      rows.push(modAdminRow);
    }
  }

  return Markup.inlineKeyboard(rows);
}

/**
 * Create back to main menu button
 */
function createBackButton() {
  return Markup.inlineKeyboard([
    [Markup.button.callback("⬅️ Back to Menu", "help:main")],
  ]);
}

/**
 * Create admin submenu keyboard
 */
function createAdminSubmenusKeyboard() {
  return Markup.inlineKeyboard([
    [
      Markup.button.callback("👥 Users", "help:admin:users"),
      Markup.button.callback("📋 Content", "help:admin:content"),
    ],
    [
      Markup.button.callback("📢 Lobby", "help:admin:lobby"),
      Markup.button.callback("🔧 System", "help:admin:system"),
    ],
    [
      Markup.button.callback("📊 Polls", "help:admin:polls"),
      Markup.button.callback("🎫 Vouchers", "help:admin:vouchers"),
    ],
    [Markup.button.callback("⬅️ Back to Menu", "help:main")],
  ]);
}

/**
 * Create admin back button (goes to admin menu)
 */
function createAdminBackButton() {
  return Markup.inlineKeyboard([
    [Markup.button.callback("⬅️ Back to Admin", "help:admin")],
  ]);
}

// ============================================================================
// Main Menu
// ============================================================================

/**
 * Main help menu - shows intro and category buttons
 */
helpCallbacks.action("help:main", async (ctx) => {
  const user = ctx.dbUser!;

  const mainText =
    `📚 <b>${config.lobbyName} Help</b>\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
    `💬 <b>HOW IT WORKS</b>\n` +
    `• Messages are relayed anonymously to all members\n` +
    `• Your alias and rank emoji are shown instead of your name\n` +
    `• Rank-based quotas and perks reward active members\n\n` +
    `<i>Select a category below to learn more:</i>`;

  const keyboard = createMainHelpKeyboard(user.role);

  await safeEditMessageText(ctx, mainText, {
    parse_mode: "HTML",
    reply_markup: keyboard.reply_markup,
  });
  await safeAnswerCallback(ctx);
});

// ============================================================================
// User Category Callbacks
// ============================================================================

/**
 * Basic commands
 */
helpCallbacks.action("help:basic", async (ctx) => {
  const text =
    `⚡ <b>Basic Commands</b>\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
    `/start - Start or restart the bot\n` +
    `/help - Show this help menu\n` +
    `/stats - View your statistics and rank\n` +
    `/perks - View all rank tiers and benefits\n` +
    `/leaderboard - View top contributors\n` +
    `/alias - Change your display name\n` +
    `/version - Show bot version\n` +
    `/test - Check bot connection status`;

  await safeEditMessageText(ctx, text, {
    parse_mode: "HTML",
    reply_markup: createBackButton().reply_markup,
  });
  await safeAnswerCallback(ctx);
});

/**
 * Social commands
 */
helpCallbacks.action("help:social", async (ctx) => {
  const text =
    `👥 <b>Social Commands</b>\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
    `/block &lt;alias&gt; - Block/unblock a user\n` +
    `  <i>Can also reply to a message</i>\n\n` +
    `/flag [reason] - Report content\n` +
    `  <i>Must reply to the message to flag</i>\n\n` +
    `<b>Blocking:</b>\n` +
    `• Blocked users can't see your messages\n` +
    `• You won't see their messages either\n` +
    `• Use /block again to unblock`;

  await safeEditMessageText(ctx, text, {
    parse_mode: "HTML",
    reply_markup: createBackButton().reply_markup,
  });
  await safeAnswerCallback(ctx);
});

/**
 * Ranks and stats info
 */
helpCallbacks.action("help:ranks", async (ctx) => {
  const text =
    `🏆 <b>Rank System</b>\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
    `<b>12 RANK TIERS:</b>\n` +
    `🔰 Newcomer → 📗 Regular → 🥉 Bronze\n` +
    `🥈 Silver → 🥇 Gold → 🏆 Platinum\n` +
    `💎 Diamond → 👑 Master → ⭐ Legend\n` +
    `🌟 Mythic → 💫 Divine → ♾️ Immortal\n\n` +
    `<b>QUOTAS:</b>\n` +
    `• Initial: ${settingsManager.getInitialMediaRequirement()} media in ${settingsManager.getInitialMediaWindowMinutes()} min\n` +
    `• Weekly: Based on your rank\n\n` +
    `<b>PERKS:</b>\n` +
    `• Badges and recognition\n` +
    `• Archive discounts\n` +
    `• Reduced cooldowns\n` +
    `• Lower quota requirements\n\n` +
    `<i>Use /perks for detailed benefits!</i>`;

  await safeEditMessageText(ctx, text, {
    parse_mode: "HTML",
    reply_markup: createBackButton().reply_markup,
  });
  await safeAnswerCallback(ctx);
});

/**
 * Info commands
 */
helpCallbacks.action("help:info", async (ctx) => {
  const text =
    `📋 <b>Info Commands</b>\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
    `/rules - View lobby rules\n` +
    `/welcome - View welcome message\n` +
    `/version - Show bot version\n` +
    `/test - Check bot status\n\n` +
    `/leave - Leave the lobby\n` +
    `  <i>⚠️ Permanently deletes your account</i>\n` +
    `  <i>All data will be removed</i>`;

  await safeEditMessageText(ctx, text, {
    parse_mode: "HTML",
    reply_markup: createBackButton().reply_markup,
  });
  await safeAnswerCallback(ctx);
});

/**
 * Archive commands
 */
helpCallbacks.action("help:archive", async (ctx) => {
  const text =
    `📦 <b>Archive Commands</b>\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
    `/archive - Browse and purchase archive\n` +
    `  <i>Download lobby media collections</i>\n\n` +
    `/purchases - View your purchases\n` +
    `  <i>Re-download purchased archives</i>\n\n` +
    `<b>Archive Types:</b>\n` +
    `• Photos, Videos, Documents\n` +
    `• Audio, Voice messages\n` +
    `• Various time periods\n\n` +
    `<b>Discounts:</b>\n` +
    `Higher ranks get better prices!\n` +
    `Use /perks to see your discount.`;

  await safeEditMessageText(ctx, text, {
    parse_mode: "HTML",
    reply_markup: createBackButton().reply_markup,
  });
  await safeAnswerCallback(ctx);
});

// ============================================================================
// Moderator Commands
// ============================================================================

/**
 * Mod commands (role-gated)
 */
helpCallbacks.action("help:mod", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Moderator access required", true);
    return;
  }

  const text =
    `🔧 <b>Moderator Commands</b>\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
    `<b>USER INFO:</b>\n` +
    `/user &lt;alias&gt; - View user info\n` +
    `/members - Member list with search\n` +
    `/checkblocked - Check blocked users\n\n` +
    `<b>MODERATION:</b>\n` +
    `/warn &lt;alias&gt; [reason] - Issue warning\n` +
    `/kick &lt;alias&gt; [reason] - Kick user\n` +
    `/ban &lt;alias&gt; [reason] - Ban user\n` +
    `/unban &lt;alias&gt; - Unban user\n` +
    `/mute &lt;alias&gt; &lt;time&gt; [reason] - Mute\n` +
    `/unmute &lt;alias&gt; - Unmute user\n\n` +
    `<b>HISTORY:</b>\n` +
    `/delwarn &lt;alias&gt; - Delete last warning\n` +
    `/delkick &lt;alias&gt; - Delete last kick\n` +
    `/delban &lt;alias&gt; - Delete last ban\n` +
    `/flags - View open flags\n\n` +
    `<b>MUTE DURATIONS:</b>\n` +
    `5m, 30m, 1h, 6h, 12h, 1d, 3d, 7d, 2w`;

  await safeEditMessageText(ctx, text, {
    parse_mode: "HTML",
    reply_markup: createBackButton().reply_markup,
  });
  await safeAnswerCallback(ctx);
});

// ============================================================================
// Admin Commands Menu
// ============================================================================

/**
 * Admin commands menu (role-gated)
 */
helpCallbacks.action("help:admin", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin access required", true);
    return;
  }

  const text =
    `⚙️ <b>Admin Commands</b>\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
    `Select a category:\n\n` +
    `<b>👥 Users</b> - Promote, whitelist, approvals\n` +
    `<b>📋 Content</b> - Delete, block media\n` +
    `<b>📢 Lobby</b> - Rules, welcome, announce\n` +
    `<b>🔧 System</b> - Settings, queues, dashboard\n` +
    `<b>📊 Polls</b> - Create and manage polls\n` +
    `<b>🎫 Vouchers</b> - Generate and manage`;

  await safeEditMessageText(ctx, text, {
    parse_mode: "HTML",
    reply_markup: createAdminSubmenusKeyboard().reply_markup,
  });
  await safeAnswerCallback(ctx);
});

/**
 * Admin user management commands
 */
helpCallbacks.action("help:admin:users", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin access required", true);
    return;
  }

  const text =
    `👥 <b>User Management</b>\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
    `<b>ROLES:</b>\n` +
    `/promote &lt;alias&gt; &lt;role&gt; - Change role\n` +
    `  <i>Roles: user, mod, admin</i>\n` +
    `/viewadmins - List all admins\n` +
    `/viewmoderators - List all mods\n\n` +
    `<b>WHITELIST:</b>\n` +
    `/whitelist &lt;alias&gt; - Add to whitelist\n` +
    `/unwhitelist &lt;alias&gt; - Remove\n` +
    `/viewwhitelist - View all\n\n` +
    `<b>APPROVALS:</b>\n` +
    `/pendingapprovals - View pending\n` +
    `/incompleteusers - View incomplete\n` +
    `/recreateapprovals - Recreate approvals\n\n` +
    `<b>REGISTRATION:</b>\n` +
    `/allowregister - Add to allowlist\n` +
    `/denyregister - Remove from allowlist\n` +
    `/viewallowlist - View allowlist\n\n` +
    `<b>QUOTA:</b>\n` +
    `/lowquota - Users with low quota`;

  await safeEditMessageText(ctx, text, {
    parse_mode: "HTML",
    reply_markup: createAdminBackButton().reply_markup,
  });
  await safeAnswerCallback(ctx);
});

/**
 * Admin content management commands
 */
helpCallbacks.action("help:admin:content", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin access required", true);
    return;
  }

  const text =
    `📋 <b>Content Management</b>\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
    `<b>MESSAGES:</b>\n` +
    `/delete [reason] - Delete message\n` +
    `  <i>Reply to the message to delete</i>\n\n` +
    `/msglink &lt;msg_id&gt; - Create share link\n` +
    `  <i>Generate deep link to message</i>\n\n` +
    `<b>MEDIA BLOCKING:</b>\n` +
    `/blockmedia &lt;file_id&gt; - Block media\n` +
    `/unblockmedia &lt;file_id&gt; - Unblock\n` +
    `/listblockedmedia - View blocked`;

  await safeEditMessageText(ctx, text, {
    parse_mode: "HTML",
    reply_markup: createAdminBackButton().reply_markup,
  });
  await safeAnswerCallback(ctx);
});

/**
 * Admin lobby configuration commands
 */
helpCallbacks.action("help:admin:lobby", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin access required", true);
    return;
  }

  const text =
    `📢 <b>Lobby Configuration</b>\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
    `<b>ANNOUNCEMENTS:</b>\n` +
    `/announce &lt;message&gt; - Send to all\n` +
    `  <i>Sends pinned announcement</i>\n\n` +
    `<b>CONTENT:</b>\n` +
    `/editrules - Manage lobby rules\n` +
    `/editwelcome - Manage welcome msg\n\n` +
    `<b>RESTRICTIONS:</b>\n` +
    `/restrict - Configure restrictions\n\n` +
    `<b>MENUS:</b>\n` +
    `/admin - Admin control panel\n` +
    `/settings - Full settings menu`;

  await safeEditMessageText(ctx, text, {
    parse_mode: "HTML",
    reply_markup: createAdminBackButton().reply_markup,
  });
  await safeAnswerCallback(ctx);
});

/**
 * Admin system commands
 */
helpCallbacks.action("help:admin:system", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin access required", true);
    return;
  }

  const text =
    `🔧 <b>System Commands</b>\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
    `<b>RATE LIMITS:</b>\n` +
    `/ratelimits - View violations\n\n` +
    `<b>QUEUES:</b>\n` +
    `/queuestats - Queue statistics\n` +
    `/clearqueues - Clear all queues\n\n` +
    `<b>TOPIC CLEANUP:</b>\n` +
    `/clearbotlog - Clear bot log\n` +
    `/clearapprovals - Clear approvals\n` +
    `/clearaudit - Clear audit log\n` +
    `/clearflag - Clear flag topic\n\n` +
    `<b>DASHBOARD:</b>\n` +
    `/connectdashboard - Connect\n` +
    `/dashboardstatus - Check status\n` +
    `/disconnectdashboard - Disconnect`;

  await safeEditMessageText(ctx, text, {
    parse_mode: "HTML",
    reply_markup: createAdminBackButton().reply_markup,
  });
  await safeAnswerCallback(ctx);
});

/**
 * Admin poll commands
 */
helpCallbacks.action("help:admin:polls", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin access required", true);
    return;
  }

  const text =
    `📊 <b>Poll Commands</b>\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
    `<b>CREATE:</b>\n` +
    `/createpoll - Interactive poll builder\n\n` +
    `<b>MANAGE:</b>\n` +
    `/pollhistory - View all polls\n` +
    `/pollinfo &lt;id&gt; - Poll details\n` +
    `/pollresults &lt;id&gt; - View results\n` +
    `/searchpolls &lt;query&gt; - Search polls\n` +
    `/repostpoll &lt;id&gt; - Resend poll`;

  await safeEditMessageText(ctx, text, {
    parse_mode: "HTML",
    reply_markup: createAdminBackButton().reply_markup,
  });
  await safeAnswerCallback(ctx);
});

/**
 * Admin voucher commands
 */
helpCallbacks.action("help:admin:vouchers", async (ctx) => {
  const user = ctx.dbUser!;

  if (!hasAdminPermission(user)) {
    await safeAnswerCallback(ctx, "❌ Admin access required", true);
    return;
  }

  const text =
    `🎫 <b>Voucher Commands</b>\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
    `<b>MENU:</b>\n` +
    `/voucher - Voucher management menu\n\n` +
    `<b>CREATE:</b>\n` +
    `/generatevoucher - Generate codes\n` +
    `  <i>Options: count, days, notes</i>\n\n` +
    `<b>MANAGE:</b>\n` +
    `/listvouchers [status] - List all\n` +
    `/voucherinfo &lt;code&gt; - View details\n` +
    `/revokevoucher &lt;code&gt; - Revoke code\n` +
    `/voucherhistory - Usage history`;

  await safeEditMessageText(ctx, text, {
    parse_mode: "HTML",
    reply_markup: createAdminBackButton().reply_markup,
  });
  await safeAnswerCallback(ctx);
});
