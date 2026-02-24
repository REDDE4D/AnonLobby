/**
 * Notification Routing for Admin Private Topics
 *
 * When topics are enabled and routing is set to "private_topics" or "both",
 * notifications (audit, flag, approval) are also sent to each admin/mod
 * user's private chat. Messages go to General (no thread_id) since
 * the specific notification topic is not predetermined.
 */

import { Api } from "grammy";
import { logger } from "./logger";
import { queryMany } from "../db";
import { User } from "../types/database";

/**
 * Get all staff users (mod+) who should receive private notifications
 * Uses hierarchy_level >= 50 to include mods and admins
 */
async function getStaffUsers(): Promise<User[]> {
  return queryMany<User>(
    `SELECT u.* FROM users u
     JOIN roles r ON r.id = u.role_id
     WHERE r.hierarchy_level >= 50
       AND u.is_banned = FALSE
       AND u.alias IS NOT NULL
     ORDER BY r.hierarchy_level DESC`
  );
}

/**
 * Send a notification to all staff users' private chats
 *
 * Used when notification routing is set to "private_topics" or "both".
 * Sends to each admin/mod user's DM. Failures are logged but don't
 * propagate (admin may have blocked the bot, etc.)
 *
 * @param api - Grammy API instance
 * @param message - HTML-formatted message text
 * @param options - Optional keyboard and parse mode
 */
export async function sendNotificationToStaffPrivateChats(
  api: Api,
  message: string,
  options?: {
    parse_mode?: "HTML";
    reply_markup?: any;
  }
): Promise<void> {
  try {
    const staffUsers = await getStaffUsers();

    if (staffUsers.length === 0) {
      logger.debug("[NOTIFY] No staff users found for private notification");
      return;
    }

    let sentCount = 0;
    let failCount = 0;

    for (const user of staffUsers) {
      try {
        await api.sendMessage(user.telegram_id, message, {
          parse_mode: options?.parse_mode ?? "HTML",
          reply_markup: options?.reply_markup,
        });
        sentCount++;
      } catch (error: any) {
        failCount++;
        // Don't log expected errors (blocked, deactivated)
        const errorCode = error?.error_code;
        if (errorCode !== 403 && errorCode !== 400) {
          logger.warn(
            `[NOTIFY] Failed to send private notification to staff user ${user.id}`,
            { error: error?.message }
          );
        }
      }
    }

    logger.debug(
      `[NOTIFY] Private staff notifications: ${sentCount} sent, ${failCount} failed`
    );
  } catch (error) {
    logger.error("[NOTIFY] Error sending staff private notifications", {
      error,
    });
  }
}
