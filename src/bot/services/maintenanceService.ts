// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Maintenance Service
 *
 * Handles maintenance mode operations including:
 * - Starting/ending maintenance mode
 * - Broadcasting notifications to all users
 * - Updating notification messages with remaining time
 * - Extending/reducing maintenance duration
 */

import { Api } from "grammy";
import { queryMany } from "../../db";
import { User } from "../../types/database";
import { updateSetting } from "./settingsService";
import { settingsManager } from "../../utils/settingsManager";
import { logger } from "../../utils/logger";
import { auditAdminAction } from "../../utils/auditLog";
import { delay } from "../../utils/time";

// Constants
const NOTIFICATION_BATCH_SIZE = 50;
const NOTIFICATION_BATCH_DELAY_MS = 100;

// Store Telegram instance for notifications
let telegramInstance: Api | null = null;

/**
 * Set the Telegram instance for sending notifications
 */
export function setMaintenanceTelegramInstance(telegram: Api): void {
  telegramInstance = telegram;
}

/**
 * Format maintenance message for users
 */
function formatMaintenanceMessage(
  reason: string,
  endTime: Date | null,
  isUpdate = false
): string {
  let message = "🛠️ <b>Maintenance Mode Active</b>\n\n";
  message += `${reason || "System maintenance in progress."}\n\n`;

  if (endTime) {
    const remaining = Math.max(0, endTime.getTime() - Date.now());
    const minutes = Math.ceil(remaining / 60000);

    if (minutes > 0) {
      if (minutes >= 60) {
        const hours = Math.floor(minutes / 60);
        const mins = minutes % 60;
        message += `⏱️ Expected duration: ${hours}h ${mins}m\n`;
      } else {
        message += `⏱️ Expected duration: ${minutes} minute${minutes !== 1 ? "s" : ""}\n`;
      }
      message += `🕐 Expected end: ${endTime.toLocaleTimeString("en-US", {
        hour: "numeric",
        minute: "2-digit",
        hour12: true,
      })}`;
    } else {
      message += "⏱️ Maintenance ending soon...";
    }
  } else {
    message += "⏱️ Duration: Indefinite";
  }

  message += "\n\n<i>Please try again later.</i>";

  if (isUpdate) {
    message += `\n\n<i>Last updated: ${new Date().toLocaleTimeString("en-US", {
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    })}</i>`;
  }

  return message;
}

/**
 * Start maintenance mode
 *
 * @param reason - Reason displayed to users
 * @param durationMinutes - Duration in minutes (0 for indefinite)
 * @param adminTelegramId - Telegram ID of admin starting maintenance
 * @param adminAlias - Alias of admin starting maintenance
 * @returns Notification statistics
 */
export async function startMaintenance(
  reason: string,
  durationMinutes: number,
  adminTelegramId: number,
  adminAlias: string
): Promise<{ sent: number; failed: number }> {
  // Calculate end time
  const endTime =
    durationMinutes > 0
      ? new Date(Date.now() + durationMinutes * 60000).toISOString()
      : null;

  // Update settings
  await updateSetting("maintenance_mode", true, adminTelegramId);
  await updateSetting("maintenance_reason", reason, adminTelegramId);
  await updateSetting("maintenance_end_time", endTime, adminTelegramId);
  await updateSetting("maintenance_message_ids", [], adminTelegramId);

  // Refresh settings cache
  await settingsManager.refresh();

  // Log audit event
  const durationStr =
    durationMinutes > 0 ? `${durationMinutes} minutes` : "indefinite";
  await auditAdminAction(
    adminAlias,
    "🛠️ Maintenance Mode Started",
    `Reason: ${reason}\nDuration: ${durationStr}`
  );

  // Notify all users
  const stats = await notifyAllUsers();

  logger.info(
    `[Maintenance] Started by ${adminAlias}. Duration: ${durationStr}. Notified: ${stats.sent}/${stats.sent + stats.failed} users`
  );

  return stats;
}

/**
 * End maintenance mode
 *
 * @param adminTelegramId - Telegram ID of admin ending maintenance
 * @param adminAlias - Alias of admin ending maintenance (or "System" for auto-end)
 * @returns Number of users notified
 */
export async function endMaintenance(
  adminTelegramId: number,
  adminAlias: string
): Promise<number> {
  // Update settings
  await updateSetting("maintenance_mode", false, adminTelegramId);
  await updateSetting("maintenance_end_time", null, adminTelegramId);
  await updateSetting("maintenance_message_ids", [], adminTelegramId);

  // Refresh settings cache
  await settingsManager.refresh();

  // Log audit event
  await auditAdminAction(adminAlias, "✅ Maintenance Mode Ended", "Bot is back to normal operation");

  // Send "back online" message to all users
  const notifiedCount = await notifyMaintenanceEnded();

  logger.info(`[Maintenance] Ended by ${adminAlias}. Notified ${notifiedCount} users`);

  return notifiedCount;
}

/**
 * Notify all active users about maintenance mode starting
 *
 * @returns Notification statistics
 */
export async function notifyAllUsers(): Promise<{
  sent: number;
  failed: number;
}> {
  if (!telegramInstance) {
    logger.error("[Maintenance] Telegram instance not set, cannot notify users");
    return { sent: 0, failed: 0 };
  }

  // Get all active users
  const users = await queryMany<User>(
    `SELECT * FROM users WHERE is_banned = false AND alias IS NOT NULL AND is_archived = FALSE`
  );

  const reason = settingsManager.getMaintenanceReason();
  const endTime = settingsManager.getMaintenanceEndTime();
  const message = formatMaintenanceMessage(reason, endTime);

  const messageIds: Array<{ userId: number; messageId: number }> = [];
  let sent = 0;
  let failed = 0;

  // Process users in batches
  for (let i = 0; i < users.length; i += NOTIFICATION_BATCH_SIZE) {
    const batch = users.slice(i, i + NOTIFICATION_BATCH_SIZE);

    await Promise.all(
      batch.map(async (user) => {
        try {
          const sentMsg = await telegramInstance!.sendMessage(
            user.telegram_id,
            message,
            { parse_mode: "HTML" }
          );

          messageIds.push({
            userId: user.id,
            messageId: sentMsg.message_id,
          });
          sent++;
        } catch (error) {
          // User may have blocked bot, account deleted, etc.
          logger.debug(`[Maintenance] Failed to notify user ${user.id}`, {
            error,
          });
          failed++;
        }
      })
    );

    // Delay between batches to avoid rate limiting
    if (i + NOTIFICATION_BATCH_SIZE < users.length) {
      await delay(NOTIFICATION_BATCH_DELAY_MS);
    }
  }

  // Store message IDs for later updates
  // We need to use a direct query since updateSetting requires adminTelegramId
  // and we're storing this for system use
  const { query } = await import("../../db");
  await query(
    `UPDATE bot_settings SET value = $1::jsonb WHERE key = 'maintenance_message_ids'`,
    [JSON.stringify(messageIds)]
  );

  // Refresh to pick up the new message IDs
  await settingsManager.refresh();

  logger.info(
    `[Maintenance] Notified ${sent} users, ${failed} failed. Stored ${messageIds.length} message IDs for updates`
  );

  return { sent, failed };
}

/**
 * Update all maintenance notification messages with current time remaining
 *
 * @returns Number of messages successfully updated
 */
export async function updateMaintenanceMessages(): Promise<number> {
  if (!telegramInstance) {
    logger.error("[Maintenance] Telegram instance not set, cannot update messages");
    return 0;
  }

  const messageIds = settingsManager.getMaintenanceMessageIds();

  if (messageIds.length === 0) {
    logger.debug("[Maintenance] No message IDs to update");
    return 0;
  }

  const reason = settingsManager.getMaintenanceReason();
  const endTime = settingsManager.getMaintenanceEndTime();
  const message = formatMaintenanceMessage(reason, endTime, true);

  // Get user telegram IDs for editing messages
  const { queryMany } = await import("../../db");
  const userIds = messageIds.map((m) => m.userId);
  const users = await queryMany<User>(
    `SELECT id, telegram_id FROM users WHERE id = ANY($1)`,
    [userIds]
  );

  const userTelegramIdMap = new Map<number, number>();
  for (const user of users) {
    userTelegramIdMap.set(user.id, user.telegram_id);
  }

  const validMessageIds: Array<{ userId: number; messageId: number }> = [];
  let updated = 0;

  // Process updates in batches
  for (let i = 0; i < messageIds.length; i += NOTIFICATION_BATCH_SIZE) {
    const batch = messageIds.slice(i, i + NOTIFICATION_BATCH_SIZE);

    await Promise.all(
      batch.map(async (item) => {
        const telegramId = userTelegramIdMap.get(item.userId);
        if (!telegramId) {
          logger.debug(`[Maintenance] User ${item.userId} not found, removing from tracking`);
          return;
        }

        try {
          await telegramInstance!.editMessageText(telegramId, item.messageId, message, {
            parse_mode: "HTML",
          });
          validMessageIds.push(item);
          updated++;
        } catch (error: any) {
          // Check if message was deleted or content unchanged
          const errorDesc = error?.response?.description || "";
          if (
            errorDesc.includes("message is not modified") ||
            errorDesc.includes("message to edit not found") ||
            errorDesc.includes("chat not found") ||
            errorDesc.includes("bot was blocked")
          ) {
            // Remove from tracking but don't log as error
            logger.debug(`[Maintenance] Message update skipped for user ${item.userId}: ${errorDesc}`);
          } else {
            logger.warn(`[Maintenance] Failed to update message for user ${item.userId}`, { error });
          }
        }
      })
    );

    // Delay between batches
    if (i + NOTIFICATION_BATCH_SIZE < messageIds.length) {
      await delay(NOTIFICATION_BATCH_DELAY_MS);
    }
  }

  // Update stored message IDs (remove invalid ones)
  if (validMessageIds.length !== messageIds.length) {
    const { query } = await import("../../db");
    await query(
      `UPDATE bot_settings SET value = $1::jsonb WHERE key = 'maintenance_message_ids'`,
      [JSON.stringify(validMessageIds)]
    );
    await settingsManager.refresh();
  }

  logger.info(`[Maintenance] Updated ${updated}/${messageIds.length} notification messages`);

  return updated;
}

/**
 * Notify all users that maintenance has ended
 *
 * @returns Number of users notified
 */
async function notifyMaintenanceEnded(): Promise<number> {
  if (!telegramInstance) {
    logger.error("[Maintenance] Telegram instance not set, cannot notify users");
    return 0;
  }

  // Get all active users
  const users = await queryMany<User>(
    `SELECT * FROM users WHERE is_banned = false AND alias IS NOT NULL AND is_archived = FALSE`
  );

  const message =
    "✅ <b>Maintenance Complete</b>\n\n" +
    "The bot is back online and fully operational.\n\n" +
    "Thank you for your patience!";

  let notified = 0;

  // Process users in batches
  for (let i = 0; i < users.length; i += NOTIFICATION_BATCH_SIZE) {
    const batch = users.slice(i, i + NOTIFICATION_BATCH_SIZE);

    await Promise.all(
      batch.map(async (user) => {
        try {
          await telegramInstance!.sendMessage(user.telegram_id, message, {
            parse_mode: "HTML",
          });
          notified++;
        } catch (error) {
          // User may have blocked bot, etc.
          logger.debug(`[Maintenance] Failed to notify user ${user.id} of maintenance end`, { error });
        }
      })
    );

    // Delay between batches
    if (i + NOTIFICATION_BATCH_SIZE < users.length) {
      await delay(NOTIFICATION_BATCH_DELAY_MS);
    }
  }

  return notified;
}

/**
 * Extend maintenance duration
 *
 * @param minutesToAdd - Minutes to add to current end time
 * @param adminTelegramId - Telegram ID of admin extending
 * @param adminAlias - Alias of admin extending
 */
export async function extendMaintenance(
  minutesToAdd: number,
  adminTelegramId: number,
  adminAlias: string
): Promise<void> {
  const currentEndTime = settingsManager.getMaintenanceEndTime();

  let newEndTime: Date;
  if (currentEndTime) {
    newEndTime = new Date(currentEndTime.getTime() + minutesToAdd * 60000);
  } else {
    // If currently indefinite, set end time from now
    newEndTime = new Date(Date.now() + minutesToAdd * 60000);
  }

  await updateSetting("maintenance_end_time", newEndTime.toISOString(), adminTelegramId);
  await settingsManager.refresh();

  await auditAdminAction(
    adminAlias,
    "🛠️ Maintenance Extended",
    `Added ${minutesToAdd} minutes. New end time: ${newEndTime.toLocaleTimeString("en-US", {
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    })}`
  );

  // Update all notification messages
  await updateMaintenanceMessages();

  logger.info(`[Maintenance] Extended by ${minutesToAdd} minutes by ${adminAlias}`);
}

/**
 * Reduce maintenance duration
 *
 * @param minutesToSubtract - Minutes to subtract from current end time
 * @param adminTelegramId - Telegram ID of admin reducing
 * @param adminAlias - Alias of admin reducing
 * @returns true if maintenance should auto-end (new end time in past)
 */
export async function reduceMaintenance(
  minutesToSubtract: number,
  adminTelegramId: number,
  adminAlias: string
): Promise<boolean> {
  const currentEndTime = settingsManager.getMaintenanceEndTime();

  if (!currentEndTime) {
    // Can't reduce indefinite maintenance
    logger.warn("[Maintenance] Cannot reduce indefinite maintenance duration");
    return false;
  }

  const newEndTime = new Date(currentEndTime.getTime() - minutesToSubtract * 60000);

  // Check if new end time is in the past
  if (newEndTime.getTime() <= Date.now()) {
    logger.info("[Maintenance] Reduced end time is in the past, will auto-end");
    return true;
  }

  await updateSetting("maintenance_end_time", newEndTime.toISOString(), adminTelegramId);
  await settingsManager.refresh();

  await auditAdminAction(
    adminAlias,
    "🛠️ Maintenance Reduced",
    `Reduced by ${minutesToSubtract} minutes. New end time: ${newEndTime.toLocaleTimeString("en-US", {
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    })}`
  );

  // Update all notification messages
  await updateMaintenanceMessages();

  logger.info(`[Maintenance] Reduced by ${minutesToSubtract} minutes by ${adminAlias}`);

  return false;
}

/**
 * Update maintenance reason
 *
 * @param reason - New reason to display
 * @param adminTelegramId - Telegram ID of admin updating
 * @param adminAlias - Alias of admin updating
 */
export async function updateMaintenanceReason(
  reason: string,
  adminTelegramId: number,
  adminAlias: string
): Promise<void> {
  await updateSetting("maintenance_reason", reason, adminTelegramId);
  await settingsManager.refresh();

  await auditAdminAction(adminAlias, "🛠️ Maintenance Reason Updated", `New reason: ${reason}`);

  // Update all notification messages
  await updateMaintenanceMessages();

  logger.info(`[Maintenance] Reason updated by ${adminAlias}: ${reason}`);
}

/**
 * Get current maintenance status
 */
export function getMaintenanceStatus(): {
  isActive: boolean;
  reason: string;
  endTime: Date | null;
  messageCount: number;
} {
  return {
    isActive: settingsManager.getMaintenanceMode(),
    reason: settingsManager.getMaintenanceReason(),
    endTime: settingsManager.getMaintenanceEndTime(),
    messageCount: settingsManager.getMaintenanceMessageIds().length,
  };
}
