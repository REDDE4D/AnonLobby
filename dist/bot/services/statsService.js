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
exports.getUserStats = getUserStats;
exports.formatStats = formatStats;
exports.getUserInfoForMod = getUserInfoForMod;
const db_1 = require("../../db");
const user_1 = require("./user");
const mediaService_1 = require("./mediaService");
const rankService_1 = require("./rankService");
const quotaService_1 = require("./quotaService");
const roleService_1 = require("./roleService");
/**
 * Get comprehensive user statistics
 * Now includes rank-based weekly quota
 */
async function getUserStats(userId) {
    const user = await (0, user_1.getUserById)(userId);
    if (!user || !user.alias) {
        return null;
    }
    const totalMessages = await (0, mediaService_1.getUserMessageCount)(userId);
    const totalMedia = await (0, mediaService_1.getUserMediaCount)(userId);
    const mediaByType = await (0, mediaService_1.getUserMediaCountByType)(userId);
    const warningsCount = await getActiveWarningsCount(userId);
    const rankInfo = (0, rankService_1.getRankInfo)(user.reputation);
    const weeklyQuota = (0, quotaService_1.getWeeklyQuotaForUser)(user);
    // Get invite system stats
    const { getStrikeCount, getInvitedUserCount } = await Promise.resolve().then(() => __importStar(require("./invitationService")));
    const { settingsManager } = await Promise.resolve().then(() => __importStar(require("../../utils/settingsManager")));
    const inviteStrikeCount = await getStrikeCount(userId);
    const invitedUsersCount = await getInvitedUserCount(userId);
    // Get who invited this user
    let invitedByAlias = null;
    if (user.invited_by_user_id) {
        const inviter = await (0, user_1.getUserById)(user.invited_by_user_id);
        invitedByAlias = inviter?.alias || null;
    }
    return {
        alias: user.alias,
        rank: rankInfo.emoji,
        rankName: rankInfo.name,
        reputation: user.reputation,
        totalMessages,
        totalMedia,
        mediaByType,
        weeklyMediaCount: user.weekly_media_count,
        weeklyMediaRequired: weeklyQuota,
        warningsCount,
        isWhitelisted: user.is_whitelisted,
        role: (0, roleService_1.getUserRole)(user)?.display_tag || (0, roleService_1.getUserRole)(user)?.name || user.role,
        inviteStrikeCount,
        inviteStrikeThreshold: settingsManager.getInviteStrikeThreshold(),
        invitedUsersCount,
        inviteBanned: user.invite_banned,
        invitedByAlias,
    };
}
/**
 * Get active warnings count for user
 */
async function getActiveWarningsCount(userId) {
    const result = await (0, db_1.queryOne)("SELECT COUNT(*) as count FROM warnings WHERE user_id = $1 AND is_deleted = FALSE", [userId]);
    return parseInt(result?.count || "0");
}
/**
 * Format stats for display
 * Now includes rank progress and unlocked perks
 */
function formatStats(stats) {
    const lines = [
        `📊 <b>Statistics for ${stats.rank} ${stats.alias}</b>`,
        "",
        `🏆 Rank: ${stats.rankName} (${stats.reputation} reputation)`,
    ];
    // Show rank progress to next tier
    const nextRank = (0, rankService_1.getNextRankInfo)(stats.reputation);
    if (nextRank) {
        lines.push(`📈 Next: ${nextRank.rank.emoji} ${nextRank.rank.name} in ${nextRank.repNeeded} reputation`);
    }
    else {
        lines.push(`✨ MAX RANK - Immortal Status!`);
    }
    lines.push("");
    lines.push(`📨 Total Messages: ${stats.totalMessages}`);
    lines.push(`🎬 Total Media: ${stats.totalMedia}`);
    lines.push("");
    lines.push("<b>Media Breakdown:</b>");
    // Add media type breakdown
    const mediaTypes = Object.entries(stats.mediaByType)
        .filter(([type]) => type !== "text")
        .sort((a, b) => b[1] - a[1]);
    if (mediaTypes.length > 0) {
        for (const [type, count] of mediaTypes) {
            const icon = getMediaTypeIcon(type);
            lines.push(`  ${icon} ${type}: ${count}`);
        }
    }
    else {
        lines.push("  <i>No media sent yet</i>");
    }
    lines.push("");
    // Show weekly quota status
    if (stats.weeklyMediaRequired === 0) {
        lines.push(`📅 This Week: ${stats.weeklyMediaCount} media <b>(quota exempt)</b>`);
    }
    else {
        lines.push(`📅 This Week: ${stats.weeklyMediaCount}/${stats.weeklyMediaRequired} media`);
    }
    // Show key perks unlocked at current rank
    const perks = (0, rankService_1.getRankPerks)(stats.reputation);
    lines.push("");
    lines.push("<b>🎁 Active Perks:</b>");
    const perksList = [];
    if (perks.badge) {
        perksList.push(`${perks.badge} Custom badge`);
    }
    if (perks.archiveDiscountPercent > 0) {
        perksList.push(`💰 ${perks.archiveDiscountPercent}% archive discount`);
    }
    if (perks.aliasCooldownHours < 168) {
        if (perks.aliasCooldownHours === 0) {
            perksList.push(`⚡ Instant alias changes`);
        }
        else {
            const days = Math.floor(perks.aliasCooldownHours / 24);
            const hours = perks.aliasCooldownHours % 24;
            if (days > 0) {
                perksList.push(`⚡ ${days}d alias cooldown`);
            }
            else {
                perksList.push(`⚡ ${hours}h alias cooldown`);
            }
        }
    }
    if (perks.maxPinsPerWeek > 0) {
        perksList.push(`📌 Pin ${perks.maxPinsPerWeek} msg/week`);
    }
    if (perks.hasFollowerSystem) {
        perksList.push(`👥 Follower system`);
    }
    if (perks.hasProfileCustomization) {
        perksList.push(`✏️ Custom profile bio`);
    }
    if (perks.quotaExempt) {
        perksList.push(`✨ Quota exempt`);
    }
    if (perks.muteImmune) {
        perksList.push(`🛡️ Mute immunity`);
    }
    if (perksList.length > 0) {
        perksList.forEach((perk) => lines.push(`  • ${perk}`));
    }
    else {
        lines.push("  <i>No special perks yet</i>");
    }
    // Show preview of next rank perks if not at max
    if (nextRank) {
        const nextPerks = (0, rankService_1.getRankPerks)(nextRank.rank.minReputation);
        const newPerks = [];
        if (nextPerks.badge && nextPerks.badge !== perks.badge) {
            newPerks.push(`${nextPerks.badge} badge`);
        }
        if (nextPerks.archiveDiscountPercent > perks.archiveDiscountPercent) {
            newPerks.push(`${nextPerks.archiveDiscountPercent}% discount`);
        }
        // Compare calculated quotas (based on global setting * rank multiplier)
        const currentQuota = (0, rankService_1.getQuotaForRank)(stats.reputation);
        const nextQuota = (0, rankService_1.getQuotaForRank)(nextRank.rank.minReputation);
        if (nextQuota < currentQuota) {
            if (nextPerks.quotaExempt) {
                newPerks.push(`quota exemption`);
            }
            else {
                newPerks.push(`${nextQuota} media/week quota`);
            }
        }
        if (newPerks.length > 0) {
            lines.push("");
            lines.push(`<b>🎯 Next Rank Unlocks:</b> ${newPerks.slice(0, 3).join(", ")}`);
        }
    }
    lines.push("");
    if (stats.warningsCount > 0) {
        lines.push(`⚠️ Warnings: ${stats.warningsCount}`);
    }
    if (stats.isWhitelisted) {
        lines.push("✅ Whitelisted (quota bypass)");
    }
    lines.push(`👤 Role: ${stats.role}`);
    // Show invite system info when invite-only mode is on or user has invite activity
    if (stats.invitedUsersCount !== undefined &&
        (stats.invitedUsersCount > 0 ||
            (stats.inviteStrikeCount !== undefined && stats.inviteStrikeCount > 0) ||
            stats.invitedByAlias)) {
        lines.push("");
        lines.push("<b>🎟 Invite Info:</b>");
        if (stats.invitedByAlias) {
            lines.push(`  Invited by: ${stats.invitedByAlias}`);
        }
        if (stats.invitedUsersCount > 0) {
            lines.push(`  Users invited: ${stats.invitedUsersCount}`);
        }
        if (stats.inviteStrikeCount !== undefined && stats.inviteStrikeThreshold !== undefined) {
            lines.push(`  Invite strikes: ${stats.inviteStrikeCount}/${stats.inviteStrikeThreshold}`);
        }
        if (stats.inviteBanned) {
            lines.push(`  ⚠️ Invite privileges revoked`);
        }
    }
    lines.push("");
    lines.push("<i>💡 Tip: Use /perks to see all rank tiers and benefits</i>");
    return lines.join("\n");
}
/**
 * Get icon for media type
 */
function getMediaTypeIcon(type) {
    const icons = {
        photo: "🖼️",
        video: "🎥",
        document: "📄",
        audio: "🎵",
        voice: "🎤",
        animation: "🎞️",
        sticker: "🎨",
        video_note: "⭕",
    };
    return icons[type] || "📎";
}
/**
 * Get user info for moderation panel
 */
async function getUserInfoForMod(userId) {
    const user = await (0, user_1.getUserById)(userId);
    if (!user || !user.alias) {
        return null;
    }
    const stats = await getUserStats(userId);
    if (!stats) {
        return null;
    }
    const warningsCount = await getActiveWarningsCount(userId);
    const kicksCount = await getKicksCount(userId);
    const bansCount = await getBansCount(userId);
    const rankInfo = (0, rankService_1.getRankInfo)(user.reputation);
    const mediaCountByType = await (0, mediaService_1.getUserMediaCountByType)(userId);
    // Build full name
    const fullName = [user.first_name, user.last_name].filter(Boolean).join(" ") ||
        "Not available";
    const usernameDisplay = user.username ? `@${user.username}` : "None";
    // Format dates with full date/time
    const formatFullDateTime = (date) => {
        if (!date)
            return "Never";
        const d = new Date(date);
        return d.toLocaleString("en-US", {
            year: "numeric",
            month: "short",
            day: "numeric",
            hour: "2-digit",
            minute: "2-digit",
            hour12: true,
        });
    };
    const lines = [
        `👤 <b>User Profile: ${stats.rank} ${stats.alias}</b>`,
        `━━━━━━━━━━━━━━━━━━━━━━`,
        "",
        `<b>📋 Basic Info</b>`,
        `  • Name: ${fullName}`,
        `  • Username: ${usernameDisplay}`,
        `  • User ID: <code>${userId}</code>`,
        `  • Telegram ID: <code>${user.telegram_id}</code>`,
        `  • Role: ${(0, roleService_1.getUserRole)(user)?.display_tag || (0, roleService_1.getUserRole)(user)?.name || user.role}`,
        `  • Rank: ${rankInfo.name}`,
        `  • Reputation: ${stats.reputation} points`,
        "",
        `<b>📅 Activity</b>`,
        `  • Joined: ${formatFullDateTime(user.joined_at)}`,
        `  • Last Active: ${formatFullDateTime(user.last_active_at)}`,
        `  • Last Media: ${formatFullDateTime(user.last_media_at)}`,
        "",
        `<b>📊 Statistics</b>`,
        `  • Total Messages: ${stats.totalMessages}`,
        `  • Total Media: ${stats.totalMedia}`,
        `  • Weekly Media: ${stats.weeklyMediaCount}/${stats.weeklyMediaRequired}`,
    ];
    // Add media breakdown if any
    const mediaTypes = Object.entries(mediaCountByType)
        .filter(([type]) => type !== "text")
        .sort((a, b) => b[1] - a[1]);
    if (mediaTypes.length > 0) {
        lines.push(`  • Top Media: ${mediaTypes
            .slice(0, 3)
            .map(([type, count]) => `${getMediaTypeIcon(type)}${count}`)
            .join(", ")}`);
    }
    lines.push("");
    lines.push(`<b>⚖️ Moderation History</b>`);
    lines.push(`  • Warnings: ${warningsCount}`);
    lines.push(`  • Kicks: ${kicksCount}`);
    lines.push(`  • Bans: ${bansCount}`);
    // Check for active mute
    const { getUserActiveMute } = await Promise.resolve().then(() => __importStar(require("./moderationService")));
    const activeMute = await getUserActiveMute(userId);
    if (activeMute) {
        const timeRemaining = new Date(activeMute.muted_until).getTime() - Date.now();
        const minutesRemaining = Math.ceil(timeRemaining / (60 * 1000));
        let timeDisplay;
        if (minutesRemaining < 60) {
            timeDisplay = `${minutesRemaining}m`;
        }
        else if (minutesRemaining < 60 * 24) {
            const hours = Math.ceil(minutesRemaining / 60);
            timeDisplay = `${hours}h`;
        }
        else {
            const days = Math.ceil(minutesRemaining / (60 * 24));
            timeDisplay = `${days}d`;
        }
        lines.push(`  • 🔇 <b>MUTED</b> (${timeDisplay} remaining)`);
    }
    // Status flags
    const statusFlags = [];
    if (user.is_banned) {
        statusFlags.push(`❌ <b>BANNED</b>${user.ban_reason ? `: ${user.ban_reason}` : ""}`);
    }
    if (user.is_whitelisted) {
        statusFlags.push("✅ <b>Whitelisted</b> (quota bypass)");
    }
    if (activeMute) {
        statusFlags.push(`🔇 <b>Muted until ${new Date(activeMute.muted_until).toLocaleString()}</b>\n    Reason: ${activeMute.reason}`);
    }
    if (statusFlags.length > 0) {
        lines.push("");
        lines.push(`<b>🏷️ Status</b>`);
        statusFlags.forEach((flag) => lines.push(`  ${flag}`));
    }
    return lines.join("\n");
}
/**
 * Get kicks count for user
 */
async function getKicksCount(userId) {
    const result = await (0, db_1.queryOne)("SELECT COUNT(*) as count FROM kicks WHERE user_id = $1 AND is_deleted = FALSE", [userId]);
    return parseInt(result?.count || "0");
}
/**
 * Get bans count for user
 */
async function getBansCount(userId) {
    const result = await (0, db_1.queryOne)("SELECT COUNT(*) as count FROM bans WHERE user_id = $1 AND is_deleted = FALSE", [userId]);
    return parseInt(result?.count || "0");
}
