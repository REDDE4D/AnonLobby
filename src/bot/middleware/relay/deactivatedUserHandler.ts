// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Deactivated User Handler Module
 *
 * Handles cleanup of users who have deactivated their accounts or blocked the bot.
 * Automatically removes deactivated users from the database and logs the action.
 *
 * Uses a Redis cache to prevent race conditions where multiple concurrent relay
 * jobs try to send to the same blocked user. When a "blocked" error is detected,
 * the user is immediately marked in Redis so other jobs can skip them.
 */

import { getUserByTelegramId, deleteUserWithReason } from "../../services/user";
import { cancelAllJobsForUser } from "../../../queue";
import { logger } from "../../../utils/logger";
import { logCriticalError } from "../../../utils/auditLog";
import { RelayResult } from "./mediaHandler/singleMessageRelay";
import {
  markUserAsBlocked,
  removeFromBlockedCache,
} from "../../../utils/blockedUsersCache";

/**
 * Mark a user as blocked in Redis cache immediately
 *
 * Called as soon as a "blocked bot" error is detected, BEFORE the relay job
 * completes. This allows other concurrent relay jobs to skip this user
 * without hitting the Telegram API again.
 *
 * @param telegramId Telegram ID of the user who blocked the bot
 */
export async function markUserAsBlockedImmediate(
  telegramId: number
): Promise<void> {
  await markUserAsBlocked(telegramId);
  logger.info(
    `[DEACTIVATED_USERS] Marked user ${telegramId} as blocked in Redis cache`
  );
}

/**
 * Remove deactivated users from the database (archives them first)
 * Called when relay operations detect 403 errors (user blocked bot or deactivated account)
 *
 * This is called at the END of the relay job. Users are already marked as blocked
 * in Redis cache (via markUserAsBlockedImmediate) so other concurrent jobs skip them.
 *
 * @param deactivatedUserTelegramIds Array of Telegram IDs of deactivated users
 */
export async function removeDeactivatedUsers(
  deactivatedUserTelegramIds: number[]
): Promise<void> {
  if (deactivatedUserTelegramIds.length === 0) {
    return;
  }

  logger.info(
    `[DEACTIVATED_USERS] Archiving and removing ${deactivatedUserTelegramIds.length} deactivated users from database`,
    { telegramIds: deactivatedUserTelegramIds }
  );

  for (const telegramId of deactivatedUserTelegramIds) {
    try {
      const userToDelete = await getUserByTelegramId(telegramId);
      if (userToDelete) {
        // Cancel all pending jobs for this user before deletion
        const canceledJobs = await cancelAllJobsForUser(userToDelete.id);
        logger.info(
          `[DEACTIVATED_USERS] Canceled ${canceledJobs} pending jobs for user ${userToDelete.id}`,
          { userId: userToDelete.id, telegramId, canceledJobs }
        );

        // Archive and delete user from database with proper reason
        await deleteUserWithReason(userToDelete.id, 'account_blocked_bot');
        logger.info(
          `[DEACTIVATED_USERS] Archived and removed user: ${
            userToDelete.alias || "Unknown"
          } (telegram_id: ${telegramId})`,
          { userId: userToDelete.id, telegramId }
        );

        // Clean up Redis cache entry (TTL would handle this, but cleanup is cleaner)
        await removeFromBlockedCache(telegramId);

        // Log to BotLog for admin visibility
        await logCriticalError(
          `User archived and removed due to bot blocking`,
          {
            userId: userToDelete.id,
            telegramId,
            alias: userToDelete.alias,
            reason: "User blocked the bot",
            canceledJobs,
            archived: true,
          }
        );
      } else {
        // User already deleted (by another job), just clean up cache
        await removeFromBlockedCache(telegramId);
        logger.debug(
          `[DEACTIVATED_USERS] User ${telegramId} already removed, cleaned up cache`
        );
      }
    } catch (error) {
      logger.error(
        `[DEACTIVATED_USERS] Failed to remove deactivated user ${telegramId}`,
        {
          error,
          telegramId,
        }
      );
    }
  }
}

/**
 * Extract deactivated user IDs from relay results
 * Filters relay results to find users who were marked as deactivated
 *
 * @param relayResults Array of relay promise results
 * @returns Array of Telegram IDs of deactivated users
 */
export function extractDeactivatedUserIds(
  relayResults: PromiseSettledResult<RelayResult>[]
): number[] {
  const deactivatedIds: number[] = [];

  for (const result of relayResults) {
    if (
      result.status === "fulfilled" &&
      result.value.isDeactivated &&
      result.value.recipientTelegramId
    ) {
      deactivatedIds.push(result.value.recipientTelegramId);
    }
  }

  return deactivatedIds;
}

/**
 * Count deactivated relays from results
 * Used for statistics and logging
 *
 * @param relayResults Array of relay promise results
 * @returns Number of deactivated users detected
 */
export function countDeactivatedRelays(
  relayResults: PromiseSettledResult<RelayResult>[]
): number {
  return relayResults.filter(
    (r) => r.status === "fulfilled" && r.value.isDeactivated
  ).length;
}
