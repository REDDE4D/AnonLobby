/**
 * Deactivated User Handler Module
 *
 * Handles cleanup of users who have deactivated their accounts or blocked the bot.
 * Automatically removes deactivated users from the database and logs the action.
 */

import { getUserByTelegramId, deleteUser } from "../../services/user";
import { cancelAllJobsForUser } from "../../../queue";
import { logger } from "../../../utils/logger";
import { logCriticalError } from "../../../utils/auditLog";
import { RelayResult } from "./mediaHandler/singleMessageRelay";

/**
 * Remove deactivated users from the database
 * Called when relay operations detect 403 errors (user blocked bot or deactivated account)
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
    `[DEACTIVATED_USERS] Removing ${deactivatedUserTelegramIds.length} deactivated users from database`,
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

        // Delete user from database
        await deleteUser(userToDelete.id);
        logger.info(
          `[DEACTIVATED_USERS] Removed deactivated user: ${
            userToDelete.alias || "Unknown"
          } (telegram_id: ${telegramId})`,
          { userId: userToDelete.id, telegramId }
        );

        // Log to BotLog for admin visibility
        await logCriticalError(
          `User automatically removed due to account deactivation/bot blocking`,
          {
            userId: userToDelete.id,
            telegramId,
            alias: userToDelete.alias,
            reason: "User account deactivated or bot blocked",
            canceledJobs,
          }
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
