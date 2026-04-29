"use strict";
/**
 * Help Callbacks
 * Interactive help menu with button navigation
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.helpCallbacks = void 0;
const grammy_1 = require("grammy");
const helpers_1 = require("../shared/helpers");
const config_1 = require("../../../../utils/config");
const settingsManager_1 = require("../../../../utils/settingsManager");
exports.helpCallbacks = new grammy_1.Composer();
// ============================================================================
// Keyboard Generators
// ============================================================================
/**
 * Create main help menu keyboard based on user role
 */
function createMainHelpKeyboard(role) {
    const isMod = role === "mod" || role === "admin";
    const isAdmin = role === "admin";
    const keyboard = new grammy_1.InlineKeyboard()
        .text("⚡ Basic", "help:basic").text("👥 Social", "help:social")
        .row()
        .text("🏆 Ranks", "help:ranks").text("📋 Info", "help:info")
        .row()
        .text("📂 Topics", "help:topics").text("📦 Archive", "help:archive");
    // Add mod/admin buttons if applicable
    if (isMod || isAdmin) {
        keyboard.row();
        if (isMod) {
            keyboard.text("🔧 Mod", "help:mod");
        }
        if (isAdmin) {
            keyboard.text("⚙️ Admin", "help:admin");
        }
    }
    return keyboard;
}
/**
 * Create back to main menu button
 */
function createBackButton() {
    return new grammy_1.InlineKeyboard().text("⬅️ Back to Menu", "help:main");
}
/**
 * Create admin submenu keyboard
 */
function createAdminSubmenusKeyboard() {
    return new grammy_1.InlineKeyboard()
        .text("👥 Users", "help:admin:users").text("📋 Content", "help:admin:content")
        .row()
        .text("📢 Lobby", "help:admin:lobby").text("🔧 System", "help:admin:system")
        .row()
        .text("📊 Polls", "help:admin:polls").text("🎫 Vouchers", "help:admin:vouchers")
        .row()
        .text("📂 Topics", "help:admin:topics")
        .row()
        .text("⬅️ Back to Menu", "help:main");
}
/**
 * Create admin back button (goes to admin menu)
 */
function createAdminBackButton() {
    return new grammy_1.InlineKeyboard().text("⬅️ Back to Admin", "help:admin");
}
// ============================================================================
// Main Menu
// ============================================================================
/**
 * Main help menu - shows intro and category buttons
 */
exports.helpCallbacks.callbackQuery("help:main", async (ctx) => {
    const user = ctx.dbUser;
    const mainText = `📚 <b>${config_1.config.lobbyName} Help</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
        `💬 <b>HOW IT WORKS</b>\n` +
        `• Messages are relayed anonymously to all members\n` +
        `• Your alias and rank emoji are shown instead of your name\n` +
        `• Rank-based quotas and perks reward active members\n\n` +
        `<i>Select a category below to learn more:</i>`;
    const keyboard = createMainHelpKeyboard(user.role);
    await (0, helpers_1.safeEditMessageText)(ctx, mainText, {
        parse_mode: "HTML",
        reply_markup: keyboard,
    });
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
// ============================================================================
// User Category Callbacks
// ============================================================================
/**
 * Basic commands
 */
exports.helpCallbacks.callbackQuery("help:basic", async (ctx) => {
    const text = `⚡ <b>Basic Commands</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
        `/start - Start or restart the bot\n` +
        `/help - Show this help menu\n` +
        `/stats - View your statistics and rank\n` +
        `/perks - View all rank tiers and benefits\n` +
        `/leaderboard - View top contributors\n` +
        `/alias - Change your display name\n` +
        `/version - Show bot version\n` +
        `/test - Check bot connection status`;
    await (0, helpers_1.safeEditMessageText)(ctx, text, {
        parse_mode: "HTML",
        reply_markup: createBackButton(),
    });
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
/**
 * Social commands
 */
exports.helpCallbacks.callbackQuery("help:social", async (ctx) => {
    const text = `👥 <b>Social Commands</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
        `/block &lt;alias&gt; - Block/unblock a user\n` +
        `  <i>Can also reply to a message</i>\n\n` +
        `/flag [reason] - Report content\n` +
        `  <i>Must reply to the message to flag</i>\n\n` +
        `<b>Blocking:</b>\n` +
        `• Blocked users can't see your messages\n` +
        `• You won't see their messages either\n` +
        `• Use /block again to unblock`;
    await (0, helpers_1.safeEditMessageText)(ctx, text, {
        parse_mode: "HTML",
        reply_markup: createBackButton(),
    });
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
/**
 * Ranks and stats info
 */
exports.helpCallbacks.callbackQuery("help:ranks", async (ctx) => {
    const text = `🏆 <b>Rank System</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
        `<b>12 RANK TIERS:</b>\n` +
        `🔰 Newcomer → 📗 Regular → 🥉 Bronze\n` +
        `🥈 Silver → 🥇 Gold → 🏆 Platinum\n` +
        `💎 Diamond → 👑 Master → ⭐ Legend\n` +
        `🌟 Mythic → 💫 Divine → ♾️ Immortal\n\n` +
        `<b>QUOTAS:</b>\n` +
        `• Initial: ${settingsManager_1.settingsManager.getInitialMediaRequirement()} media in ${settingsManager_1.settingsManager.getInitialMediaWindowMinutes()} min\n` +
        `• Weekly: Based on your rank\n\n` +
        `<b>PERKS:</b>\n` +
        `• Badges and recognition\n` +
        `• Archive discounts\n` +
        `• Reduced cooldowns\n` +
        `• Lower quota requirements\n\n` +
        `<i>Use /perks for detailed benefits!</i>`;
    await (0, helpers_1.safeEditMessageText)(ctx, text, {
        parse_mode: "HTML",
        reply_markup: createBackButton(),
    });
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
/**
 * Info commands
 */
exports.helpCallbacks.callbackQuery("help:info", async (ctx) => {
    const text = `📋 <b>Info Commands</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
        `/rules - View lobby rules\n` +
        `/welcome - View welcome message\n` +
        `/version - Show bot version\n` +
        `/test - Check bot status\n\n` +
        `/leave - Leave the lobby\n` +
        `  <i>⚠️ Permanently deletes your account</i>\n` +
        `  <i>All data will be removed</i>`;
    await (0, helpers_1.safeEditMessageText)(ctx, text, {
        parse_mode: "HTML",
        reply_markup: createBackButton(),
    });
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
/**
 * Topics info
 */
exports.helpCallbacks.callbackQuery("help:topics", async (ctx) => {
    const text = `📂 <b>Topics</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
        `Topics organize lobby messages into categories.\n` +
        `Each topic appears as a separate thread in your chat.\n\n` +
        `<b>COMMANDS:</b>\n` +
        `/blocktopic - Mute/unmute a topic\n` +
        `  <i>Use inside a topic thread to toggle</i>\n` +
        `/resynctopics - Recreate all topic threads\n` +
        `  <i>Use if topics disappeared from your chat</i>\n\n` +
        `<b>HOW IT WORKS:</b>\n` +
        `• Messages are sent to the topic you're in\n` +
        `• Muted topics won't relay messages to you\n` +
        `• Admins may close topics (no relay)\n` +
        `• Some topics may be admin-only`;
    await (0, helpers_1.safeEditMessageText)(ctx, text, {
        parse_mode: "HTML",
        reply_markup: createBackButton(),
    });
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
/**
 * Archive commands
 */
exports.helpCallbacks.callbackQuery("help:archive", async (ctx) => {
    const text = `📦 <b>Archive Commands</b>\n` +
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
    await (0, helpers_1.safeEditMessageText)(ctx, text, {
        parse_mode: "HTML",
        reply_markup: createBackButton(),
    });
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
// ============================================================================
// Moderator Commands
// ============================================================================
/**
 * Mod commands (role-gated)
 */
exports.helpCallbacks.callbackQuery("help:mod", async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasModerationPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Moderator access required", true);
        return;
    }
    const text = `🔧 <b>Moderator Commands</b>\n` +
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
    await (0, helpers_1.safeEditMessageText)(ctx, text, {
        parse_mode: "HTML",
        reply_markup: createBackButton(),
    });
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
// ============================================================================
// Admin Commands Menu
// ============================================================================
/**
 * Admin commands menu (role-gated)
 */
exports.helpCallbacks.callbackQuery("help:admin", async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasAdminPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin access required", true);
        return;
    }
    const text = `⚙️ <b>Admin Commands</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
        `Select a category:\n\n` +
        `<b>👥 Users</b> - Promote, whitelist, approvals\n` +
        `<b>📋 Content</b> - Delete, block media\n` +
        `<b>📢 Lobby</b> - Rules, welcome, announce\n` +
        `<b>🔧 System</b> - Settings, queues, dashboard\n` +
        `<b>📊 Polls</b> - Create and manage polls\n` +
        `<b>🎫 Vouchers</b> - Generate and manage\n` +
        `<b>📂 Topics</b> - Manage forum topics`;
    await (0, helpers_1.safeEditMessageText)(ctx, text, {
        parse_mode: "HTML",
        reply_markup: createAdminSubmenusKeyboard(),
    });
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
/**
 * Admin user management commands
 */
exports.helpCallbacks.callbackQuery("help:admin:users", async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasAdminPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin access required", true);
        return;
    }
    const text = `👥 <b>User Management</b>\n` +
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
    await (0, helpers_1.safeEditMessageText)(ctx, text, {
        parse_mode: "HTML",
        reply_markup: createAdminBackButton(),
    });
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
/**
 * Admin content management commands
 */
exports.helpCallbacks.callbackQuery("help:admin:content", async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasAdminPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin access required", true);
        return;
    }
    const text = `📋 <b>Content Management</b>\n` +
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
    await (0, helpers_1.safeEditMessageText)(ctx, text, {
        parse_mode: "HTML",
        reply_markup: createAdminBackButton(),
    });
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
/**
 * Admin lobby configuration commands
 */
exports.helpCallbacks.callbackQuery("help:admin:lobby", async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasAdminPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin access required", true);
        return;
    }
    const text = `📢 <b>Lobby Configuration</b>\n` +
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
    await (0, helpers_1.safeEditMessageText)(ctx, text, {
        parse_mode: "HTML",
        reply_markup: createAdminBackButton(),
    });
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
/**
 * Admin system commands
 */
exports.helpCallbacks.callbackQuery("help:admin:system", async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasAdminPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin access required", true);
        return;
    }
    const text = `🔧 <b>System Commands</b>\n` +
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
    await (0, helpers_1.safeEditMessageText)(ctx, text, {
        parse_mode: "HTML",
        reply_markup: createAdminBackButton(),
    });
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
/**
 * Admin poll commands
 */
exports.helpCallbacks.callbackQuery("help:admin:polls", async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasAdminPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin access required", true);
        return;
    }
    const text = `📊 <b>Poll Commands</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
        `<b>CREATE:</b>\n` +
        `/createpoll - Interactive poll builder\n\n` +
        `<b>MANAGE:</b>\n` +
        `/pollhistory - View all polls\n` +
        `/pollinfo &lt;id&gt; - Poll details\n` +
        `/pollresults &lt;id&gt; - View results\n` +
        `/searchpolls &lt;query&gt; - Search polls\n` +
        `/repostpoll &lt;id&gt; - Resend poll`;
    await (0, helpers_1.safeEditMessageText)(ctx, text, {
        parse_mode: "HTML",
        reply_markup: createAdminBackButton(),
    });
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
/**
 * Admin topic management help
 */
exports.helpCallbacks.callbackQuery("help:admin:topics", async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasAdminPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin access required", true);
        return;
    }
    const text = `📂 <b>Topic Management</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
        `<b>MENU:</b>\n` +
        `/managetopics - Topic management\n\n` +
        `<b>ACTIONS:</b>\n` +
        `• Create / rename / delete topics\n` +
        `• Close / reopen topics\n` +
        `  <i>Closed topics block relay + close in user chats</i>\n` +
        `• Pin / unpin topics\n` +
        `  <i>Pinned topics appear at the top</i>\n` +
        `• Reorder topics (up/down arrows)\n` +
        `• Sync topics to user chats\n\n` +
        `<b>VISIBILITY:</b>\n` +
        `• Admin-only topics visible to mod+ only\n` +
        `• Users can mute topics with /blocktopic\n\n` +
        `<b>DASHBOARD:</b>\n` +
        `Manage all topics from the Dashboard Topics page\n` +
        `with drag-and-drop reordering.`;
    await (0, helpers_1.safeEditMessageText)(ctx, text, {
        parse_mode: "HTML",
        reply_markup: createAdminBackButton(),
    });
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
/**
 * Admin voucher commands
 */
exports.helpCallbacks.callbackQuery("help:admin:vouchers", async (ctx) => {
    const user = ctx.dbUser;
    if (!(0, helpers_1.hasAdminPermission)(user)) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin access required", true);
        return;
    }
    const text = `🎫 <b>Voucher Commands</b>\n` +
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
    await (0, helpers_1.safeEditMessageText)(ctx, text, {
        parse_mode: "HTML",
        reply_markup: createAdminBackButton(),
    });
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
