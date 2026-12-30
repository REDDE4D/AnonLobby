// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { queryOne, queryMany } from "../../../db";
import { User } from "../../../types/database";
import * as dynamicSettings from "../../../utils/dynamicSettings";
import { invalidateRecipientCache } from "./recipientFilter";

/**
 * Ban a user
 *
 * Invalidates the recipient cache: a banned user must immediately stop
 * appearing as a recipient in every other sender's cached list, so a full
 * clear (matching deleteUserWithReason) is the correct choice here.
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

  invalidateRecipientCache();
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

  invalidateRecipientCache();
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

  // An unbanned user must reappear as a recipient for all senders.
  invalidateRecipientCache();

  // Notify the user they've been unbanned
  try {
    const { getDashboardBot } = await import("../../../api/index");
    const bot = getDashboardBot();
    if (bot) {
      await bot.api.sendMessage(
        user.telegram_id,
        `✅ <b>Unbanned</b>\n\n` +
          `You have been unbanned from <b>${dynamicSettings.getLobbyName()}</b>.\n\n` +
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

  // If any bans expired, those users are recipients again everywhere.
  if (expiredBans.length > 0) {
    invalidateRecipientCache();
  }

  return expiredBans.map((user) => user.id);
}
