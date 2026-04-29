import { queryOne, queryMany } from "../../../db";
import { User } from "../../../types/database";

/**
 * Ban a user
 */
export async function banUser(userId: number, reason: string): Promise<User> {
  const user = await queryOne<User>(
    `UPDATE users
     SET is_banned = TRUE, ban_reason = $1
     WHERE id = $2
     RETURNING *`,
    [reason, userId]
  );

  if (!user) {
    throw new Error("User not found");
  }

  return user;
}

/**
 * Temporarily ban a user for a specified duration
 * @param userId - User ID to ban
 * @param durationHours - How many hours the ban should last
 * @param reason - Reason for the ban
 */
export async function tempBanUser(
  userId: number,
  durationHours: number,
  reason: string
): Promise<User> {
  const bannedUntil = new Date();
  bannedUntil.setHours(bannedUntil.getHours() + durationHours);

  const user = await queryOne<User>(
    `UPDATE users
     SET is_banned = TRUE, ban_reason = $1, banned_until = $2
     WHERE id = $3
     RETURNING *`,
    [reason, bannedUntil, userId]
  );

  if (!user) {
    throw new Error("User not found");
  }

  return user;
}

/**
 * Unban a user
 */
export async function unbanUser(userId: number): Promise<User> {
  const user = await queryOne<User>(
    `UPDATE users
     SET is_banned = FALSE, ban_reason = NULL, banned_until = NULL
     WHERE id = $1
     RETURNING *`,
    [userId]
  );

  if (!user) {
    throw new Error("User not found");
  }

  // Notify the user they've been unbanned
  try {
    const { getDashboardBot } = await import("../../../api/index");
    const bot = getDashboardBot();
    if (bot) {
      const { config } = await import("../../../utils/config");
      await bot.api.sendMessage(
        user.telegram_id,
        `✅ <b>Unbanned</b>\n\n` +
          `You have been unbanned from <b>${config.lobbyName}</b>.\n\n` +
          `Send /start to rejoin the lobby.`,
        { parse_mode: "HTML" },
      );
    }
  } catch {
    // User may have blocked the bot — not critical
  }

  return user;
}

/**
 * Check and auto-unban users whose temporary bans have expired
 * Returns array of user IDs that were unbanned
 */
export async function checkAndUnbanExpiredBans(): Promise<number[]> {
  const expiredBans = await queryMany<User>(
    `UPDATE users
     SET is_banned = FALSE, ban_reason = NULL, banned_until = NULL
     WHERE banned_until IS NOT NULL
       AND banned_until < NOW()
       AND is_banned = TRUE
     RETURNING id`,
    []
  );

  return expiredBans.map((user) => user.id);
}
