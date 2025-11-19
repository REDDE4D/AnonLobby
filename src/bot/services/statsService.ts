import { queryOne } from "../../db";
import { getUserById } from "./userService";
import {
  getUserMessageCount,
  getUserMediaCountByType,
  getUserMediaCount,
} from "./mediaService";
import { getRankInfo } from "./rankService";

export interface UserStats {
  alias: string;
  rank: string;
  rankName: string;
  reputation: number;
  totalMessages: number;
  totalMedia: number;
  mediaByType: Record<string, number>;
  weeklyMediaCount: number;
  weeklyMediaRequired: number;
  warningsCount: number;
  isWhitelisted: boolean;
  role: string;
}

/**
 * Get comprehensive user statistics
 */
export async function getUserStats(userId: number): Promise<UserStats | null> {
  const user = await getUserById(userId);
  if (!user || !user.alias) {
    return null;
  }

  const totalMessages = await getUserMessageCount(userId);
  const totalMedia = await getUserMediaCount(userId);
  const mediaByType = await getUserMediaCountByType(userId);
  const warningsCount = await getActiveWarningsCount(userId);
  const rankInfo = getRankInfo(user.reputation);

  return {
    alias: user.alias,
    rank: rankInfo.emoji,
    rankName: rankInfo.name,
    reputation: user.reputation,
    totalMessages,
    totalMedia,
    mediaByType,
    weeklyMediaCount: user.weekly_media_count,
    weeklyMediaRequired: 25, // from config
    warningsCount,
    isWhitelisted: user.is_whitelisted,
    role: user.role,
  };
}

/**
 * Get active warnings count for user
 */
async function getActiveWarningsCount(userId: number): Promise<number> {
  const result = await queryOne<{ count: string }>(
    "SELECT COUNT(*) as count FROM warnings WHERE user_id = $1 AND is_deleted = FALSE",
    [userId]
  );
  return parseInt(result?.count || "0");
}

/**
 * Format stats for display
 */
export function formatStats(stats: UserStats): string {
  const lines = [
    `📊 <b>Statistics for ${stats.rank} ${stats.alias}</b>`,
    "",
    `🏆 Rank: ${stats.rankName} (${stats.reputation} reputation)`,
    `📨 Total Messages: ${stats.totalMessages}`,
    `🎬 Total Media: ${stats.totalMedia}`,
    "",
    "<b>Media Breakdown:</b>",
  ];

  // Add media type breakdown
  const mediaTypes = Object.entries(stats.mediaByType)
    .filter(([type]) => type !== "text")
    .sort((a, b) => b[1] - a[1]);

  if (mediaTypes.length > 0) {
    for (const [type, count] of mediaTypes) {
      const icon = getMediaTypeIcon(type);
      lines.push(`  ${icon} ${type}: ${count}`);
    }
  } else {
    lines.push("  <i>No media sent yet</i>");
  }

  lines.push("");
  lines.push(
    `📅 This Week: ${stats.weeklyMediaCount}/${stats.weeklyMediaRequired} media`
  );

  if (stats.warningsCount > 0) {
    lines.push(`⚠️ Warnings: ${stats.warningsCount}`);
  }

  if (stats.isWhitelisted) {
    lines.push("✅ Whitelisted (quota bypass)");
  }

  if (stats.role !== "user") {
    lines.push(`👤 Role: ${stats.role}`);
  }

  return lines.join("\n");
}

/**
 * Get icon for media type
 */
function getMediaTypeIcon(type: string): string {
  const icons: Record<string, string> = {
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
export async function getUserInfoForMod(
  userId: number
): Promise<string | null> {
  const user = await getUserById(userId);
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

  const rankInfo = getRankInfo(user.reputation);
  const mediaCountByType = await getUserMediaCountByType(userId);

  // Build full name
  const fullName =
    [user.first_name, user.last_name].filter(Boolean).join(" ") ||
    "Not available";
  const usernameDisplay = user.username ? `@${user.username}` : "None";

  // Format dates with full date/time
  const formatFullDateTime = (
    date: Date | string | null | undefined
  ): string => {
    if (!date) return "Never";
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
    `━━━━━━━━━━━━━━━━━━━━━━━━━━`,
    "",
    `<b>📋 Basic Info</b>`,
    `  • Name: ${fullName}`,
    `  • Username: ${usernameDisplay}`,
    `  • User ID: <code>${userId}</code>`,
    `  • Telegram ID: <code>${user.telegram_id}</code>`,
    `  • Role: ${stats.role}`,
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
    lines.push(
      `  • Top Media: ${mediaTypes
        .slice(0, 3)
        .map(([type, count]) => `${getMediaTypeIcon(type)}${count}`)
        .join(", ")}`
    );
  }

  lines.push("");
  lines.push(`<b>⚖️ Moderation History</b>`);
  lines.push(`  • Warnings: ${warningsCount}`);
  lines.push(`  • Kicks: ${kicksCount}`);
  lines.push(`  • Bans: ${bansCount}`);

  // Check for active mute
  const { getUserActiveMute } = await import("./moderationService");
  const activeMute = await getUserActiveMute(userId);

  if (activeMute) {
    const timeRemaining =
      new Date(activeMute.muted_until).getTime() - Date.now();
    const minutesRemaining = Math.ceil(timeRemaining / (60 * 1000));

    let timeDisplay: string;
    if (minutesRemaining < 60) {
      timeDisplay = `${minutesRemaining}m`;
    } else if (minutesRemaining < 60 * 24) {
      const hours = Math.ceil(minutesRemaining / 60);
      timeDisplay = `${hours}h`;
    } else {
      const days = Math.ceil(minutesRemaining / (60 * 24));
      timeDisplay = `${days}d`;
    }

    lines.push(`  • 🔇 <b>MUTED</b> (${timeDisplay} remaining)`);
  }

  // Status flags
  const statusFlags = [];
  if (user.is_banned) {
    statusFlags.push(
      `❌ <b>BANNED</b>${user.ban_reason ? `: ${user.ban_reason}` : ""}`
    );
  }
  if (user.is_whitelisted) {
    statusFlags.push("✅ <b>Whitelisted</b> (quota bypass)");
  }
  if (activeMute) {
    statusFlags.push(
      `🔇 <b>Muted until ${new Date(
        activeMute.muted_until
      ).toLocaleString()}</b>\n    Reason: ${activeMute.reason}`
    );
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
async function getKicksCount(userId: number): Promise<number> {
  const result = await queryOne<{ count: string }>(
    "SELECT COUNT(*) as count FROM kicks WHERE user_id = $1 AND is_deleted = FALSE",
    [userId]
  );
  return parseInt(result?.count || "0");
}

/**
 * Get bans count for user
 */
async function getBansCount(userId: number): Promise<number> {
  const result = await queryOne<{ count: string }>(
    "SELECT COUNT(*) as count FROM bans WHERE user_id = $1 AND is_deleted = FALSE",
    [userId]
  );
  return parseInt(result?.count || "0");
}
