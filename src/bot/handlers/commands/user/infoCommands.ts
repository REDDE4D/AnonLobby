// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { Composer } from "grammy";
import { BotContext } from "../../../middleware/auth";
import { getUserStats, formatStats } from "../../../services/statsService";
import {
  getAllRanks,
  getRankPerks,
  getQuotaForRank,
} from "../../../services/rankService";
import * as dynamicSettings from "../../../../utils/dynamicSettings";
import { settingsManager } from "../../../../utils/settingsManager";
import { logger } from "../../../../utils/logger";
import { hasAnyPermission, hasPermission } from "../../../services/roleService";

export const infoCommands = new Composer<BotContext>();

/**
 * /help command - Interactive help menu with button navigation
 */
infoCommands.command("help", async (ctx) => {
  const user = ctx.dbUser!;
  const isMod = hasAnyPermission(user, ["warn_users", "kick_users", "ban_users", "mute_users"]);
  const isAdmin = hasPermission(user, "manage_settings");

  const helpText =
    `📚 <b>${dynamicSettings.getLobbyName()} Help</b>\n` +
    `━━━━━━━━━━━━━━━━━━━━━━\n\n` +
    `💬 <b>HOW IT WORKS</b>\n` +
    `• Messages are relayed anonymously to all members\n` +
    `• Your alias and rank emoji are shown instead of your name\n` +
    `• Rank-based quotas and perks reward active members\n\n` +
    `<i>Select a category below to learn more. Use /version for the official source and credits.</i>`;

  const { InlineKeyboard } = await import("grammy");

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
infoCommands.command("stats", async (ctx) => {
  const user = ctx.dbUser!;

  if (!user.alias) {
    await ctx.reply("Please set your alias first with /start");
    return;
  }

  const stats = await getUserStats(user.id);
  if (!stats) {
    await ctx.reply("❌ Could not retrieve your stats.");
    return;
  }

  await ctx.reply(formatStats(stats), { parse_mode: "HTML" });
});

/**
 * /perks command - View all rank tiers and benefits
 */
infoCommands.command("perks", async (ctx) => {
  const user = ctx.dbUser!;

  if (!user.alias) {
    await ctx.reply("Please set your alias first with /start");
    return;
  }

  const allRanks = getAllRanks();

  const lines = [
    `🏆 <b>${dynamicSettings.getLobbyName()} Rank System</b>`,
    `━━━━━━━━━━━━━━━━━━━━━━`,
    "",
    `<i>Earn reputation by sending media and unlock progressive perks!</i>`,
    "",
    `<b>📊 12 Rank Tiers:</b>`,
    "",
  ];

  for (const rank of allRanks) {
    const perks = getRankPerks(rank.minReputation);
    const isCurrentRank =
      user.reputation >= rank.minReputation &&
      user.reputation <= rank.maxReputation;

    const repRange =
      rank.maxReputation === Infinity
        ? `${rank.minReputation}+`
        : `${rank.minReputation}-${rank.maxReputation}`;

    const prefix = isCurrentRank ? "➤ " : "  ";
    const nameBold = isCurrentRank ? `<b>${rank.name}</b>` : rank.name;

    lines.push(`${prefix}${rank.emoji} ${nameBold} (${repRange} rep)`);

    const rankPerks = [];

    const rankQuota = getQuotaForRank(rank.minReputation);
    const globalQuota = settingsManager.getWeeklyMediaRequirement();
    if (rankQuota === 0) {
      rankPerks.push("Quota exempt");
    } else if (rankQuota < globalQuota) {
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
    } else if (perks.aliasCooldownHours < 168) {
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
  lines.push(
    `<i>💡 Tip: Use /stats to see your current perks and progress</i>`
  );

  await ctx.reply(lines.join("\n"), { parse_mode: "HTML" });
});

/**
 * /leaderboard command - View leaderboard with filters
 */
infoCommands.command("leaderboard", async (ctx) => {
  const user = ctx.dbUser!;

  if (!user.alias) {
    await ctx.reply("Please set your alias first with /start");
    return;
  }

  try {
    const {
      getLeaderboardWithCache,
      formatLeaderboardMessage,
      createLeaderboardKeyboard,
    } = await import("../../../services/leaderboardService");

    const result = await getLeaderboardWithCache("daily", "all_media", 100);
    const message = formatLeaderboardMessage(
      result.entries,
      "daily",
      "all_media",
      0
    );
    const keyboard = createLeaderboardKeyboard(
      "daily",
      "all_media",
      0,
      result.totalUsers
    );

    await ctx.reply(message, {
      parse_mode: "HTML",
      reply_markup: keyboard,
    });
  } catch (error) {
    logger.error("Error in /leaderboard command", { error, userId: user.id });
    await ctx.reply("❌ Could not load leaderboard. Please try again later.");
  }
});
