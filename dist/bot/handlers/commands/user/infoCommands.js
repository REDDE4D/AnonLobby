"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.infoCommands = void 0;
const grammy_1 = require("grammy");
const statsService_1 = require("../../../services/statsService");
const rankService_1 = require("../../../services/rankService");
const config_1 = require("../../../../utils/config");
const settingsManager_1 = require("../../../../utils/settingsManager");
const logger_1 = require("../../../../utils/logger");
const roleService_1 = require("../../../services/roleService");
exports.infoCommands = new grammy_1.Composer();
/**
 * /help command - Interactive help menu with button navigation
 */
exports.infoCommands.command("help", async (ctx) => {
    const user = ctx.dbUser;
    const isMod = (0, roleService_1.hasAnyPermission)(user, ["warn_users", "kick_users", "ban_users", "mute_users"]);
    const isAdmin = (0, roleService_1.hasPermission)(user, "manage_settings");
    const helpText = `📚 <b>${config_1.config.lobbyName} Help</b>\n` +
        `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
        `💬 <b>HOW IT WORKS</b>\n` +
        `• Messages are relayed anonymously to all members\n` +
        `• Your alias and rank emoji are shown instead of your name\n` +
        `• Rank-based quotas and perks reward active members\n\n` +
        `<i>Select a category below to learn more:</i>`;
    const { InlineKeyboard } = await Promise.resolve().then(() => __importStar(require("grammy")));
    // Build keyboard using fluent builder
    const keyboard = new InlineKeyboard()
        .text("⚡ Basic", "help:basic").text("👥 Social", "help:social")
        .row()
        .text("🎫 Support", "help:support").text("🏆 Ranks", "help:ranks")
        .row()
        .text("📋 Info", "help:info").text("📦 Archive", "help:archive");
    if (isMod) {
        keyboard.row().text("🛡️ Mod Commands", "help:mod");
    }
    if (isAdmin) {
        keyboard.row().text("⚙️ Admin Commands", "help:admin");
    }
    await ctx.reply(helpText, {
        parse_mode: "HTML",
        reply_markup: keyboard,
    });
});
/**
 * /stats command - Show user statistics
 */
exports.infoCommands.command("stats", async (ctx) => {
    const user = ctx.dbUser;
    if (!user.alias) {
        await ctx.reply("Please set your alias first with /start");
        return;
    }
    const stats = await (0, statsService_1.getUserStats)(user.id);
    if (!stats) {
        await ctx.reply("❌ Could not retrieve your stats.");
        return;
    }
    await ctx.reply((0, statsService_1.formatStats)(stats), { parse_mode: "HTML" });
});
/**
 * /perks command - View all rank tiers and benefits
 */
exports.infoCommands.command("perks", async (ctx) => {
    const user = ctx.dbUser;
    if (!user.alias) {
        await ctx.reply("Please set your alias first with /start");
        return;
    }
    const allRanks = (0, rankService_1.getAllRanks)();
    const lines = [
        `🏆 <b>${config_1.config.lobbyName} Rank System</b>`,
        `━━━━━━━━━━━━━━━━━━━━━━`,
        "",
        `<i>Earn reputation by sending media and unlock progressive perks!</i>`,
        "",
        `<b>📊 12 Rank Tiers:</b>`,
        "",
    ];
    for (const rank of allRanks) {
        const perks = (0, rankService_1.getRankPerks)(rank.minReputation);
        const isCurrentRank = user.reputation >= rank.minReputation &&
            user.reputation <= rank.maxReputation;
        const repRange = rank.maxReputation === Infinity
            ? `${rank.minReputation}+`
            : `${rank.minReputation}-${rank.maxReputation}`;
        const prefix = isCurrentRank ? "➤ " : "  ";
        const nameBold = isCurrentRank ? `<b>${rank.name}</b>` : rank.name;
        lines.push(`${prefix}${rank.emoji} ${nameBold} (${repRange} rep)`);
        const rankPerks = [];
        const rankQuota = (0, rankService_1.getQuotaForRank)(rank.minReputation);
        const globalQuota = settingsManager_1.settingsManager.getWeeklyMediaRequirement();
        if (rankQuota === 0) {
            rankPerks.push("Quota exempt");
        }
        else if (rankQuota < globalQuota) {
            rankPerks.push(`${rankQuota} media/week`);
        }
        if (perks.archiveDiscountPercent > 0) {
            rankPerks.push(`${perks.archiveDiscountPercent}% discount`);
        }
        if (perks.badge) {
            rankPerks.push(`${perks.badge} badge`);
        }
        if (perks.aliasCooldownHours === 0) {
            rankPerks.push("Instant alias");
        }
        else if (perks.aliasCooldownHours < 168) {
            const days = Math.floor(perks.aliasCooldownHours / 24);
            if (days > 0) {
                rankPerks.push(`${days}d cooldown`);
            }
        }
        if (perks.maxPinsPerWeek > 0 && rank.tier >= 4) {
            rankPerks.push(`Pin ${perks.maxPinsPerWeek}/week`);
        }
        if (perks.hasFollowerSystem && rank.tier >= 6) {
            rankPerks.push("Followers");
        }
        if (perks.hasProfileCustomization && rank.tier >= 7) {
            rankPerks.push("Custom bio");
        }
        if (perks.muteImmune) {
            rankPerks.push("Mute immune");
        }
        if (rankPerks.length > 0) {
            lines.push(`    ${rankPerks.slice(0, 3).join(", ")}`);
        }
        lines.push("");
    }
    lines.push(`<b>🎁 Perk Categories:</b>`);
    lines.push(`• <b>Quota Benefits</b> - Reduced weekly requirements`);
    lines.push(`• <b>Cosmetic Perks</b> - Badges, colors, effects`);
    lines.push(`• <b>Social Features</b> - Followers, pins, blocks`);
    lines.push(`• <b>Practical Benefits</b> - Cooldowns, discounts`);
    lines.push("");
    lines.push(`<i>💡 Tip: Use /stats to see your current perks and progress</i>`);
    await ctx.reply(lines.join("\n"), { parse_mode: "HTML" });
});
/**
 * /leaderboard command - View leaderboard with filters
 */
exports.infoCommands.command("leaderboard", async (ctx) => {
    const user = ctx.dbUser;
    if (!user.alias) {
        await ctx.reply("Please set your alias first with /start");
        return;
    }
    try {
        const { getLeaderboardWithCache, formatLeaderboardMessage, createLeaderboardKeyboard, } = await Promise.resolve().then(() => __importStar(require("../../../services/leaderboardService")));
        const result = await getLeaderboardWithCache("daily", "all_media", 100);
        const message = formatLeaderboardMessage(result.entries, "daily", "all_media", 0);
        const keyboard = createLeaderboardKeyboard("daily", "all_media", 0, result.totalUsers);
        await ctx.reply(message, {
            parse_mode: "HTML",
            reply_markup: keyboard,
        });
    }
    catch (error) {
        logger_1.logger.error("Error in /leaderboard command", { error, userId: user.id });
        await ctx.reply("❌ Could not load leaderboard. Please try again later.");
    }
});
