// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Notification Routing for Admin Private Topics
 *
 * When topics are enabled and routing is set to "private_topics" or "both",
 * notifications (audit, flag, approval) are sent to each admin/mod
 * user's private chat, routed to the correct forum topic thread.
 */

import { Api } from "grammy";
import { logger } from "./logger";
import { isThreadNotFoundError } from "./telegram";
import { query, queryMany } from "../db";
import { User } from "../types/database";
import {
  getTopicByNotificationType,
  getThreadIdForUser,
  createTopicInUserChat,
  deleteThreadMapping,
  seedNotificationTopics,
} from "../bot/services/topicService";

/**
 * Get all staff users (mod+) who should receive private notifications
 * Uses hierarchy_level >= 50 to include mods and admins
 */
async function getStaffUsers(): Promise<(User & { hierarchy_level: number })[]> {
  return queryMany<User & { hierarchy_level: number }>(
    `SELECT u.*, r.hierarchy_level FROM users u
     JOIN roles r ON r.id = u.role_id
     WHERE r.hierarchy_level >= 50
       AND u.is_banned = FALSE
       AND u.alias IS NOT NULL
     ORDER BY r.hierarchy_level DESC`
  );
}

/**
 * Resolve the lobby topic for a notification type.
 * If it doesn't exist yet, seed the standard notification topics on-demand.
 */
async function resolveNotificationTopic(notificationType: string) {
  let topic = await getTopicByNotificationType(notificationType);
  if (topic) return topic;

  // Topics not seeded yet — try to seed now (handles first-run / upgrade case)
  logger.info(
    `[NOTIFY] No lobby topic found for notification type "${notificationType}", attempting auto-seed...`
  );

  try {
    const seeded = await seedNotificationTopics();
    if (seeded.length > 0) {
      logger.info(
        `[NOTIFY] Auto-seeded ${seeded.length} notification topics: ${seeded.map((t) => t.name).join(", ")}`
      );
    } else {
      logger.info(
        `[NOTIFY] seedNotificationTopics returned 0 new topics (may already exist)`
      );
    }
    topic = await getTopicByNotificationType(notificationType);
    if (!topic) {
      logger.warn(
        `[NOTIFY] Notification topic for type "${notificationType}" still not found after seeding`
      );
    }
  } catch (err) {
    logger.error("[NOTIFY] Failed to auto-seed notification topics", {
      error: (err as Error).message,
      stack: (err as Error).stack,
    });
  }
  return topic ?? null;
}

/**
 * Send a notification to all staff users' private chats
 *
 * Used when notification routing is set to "private_topics" or "both".
 * When a notificationType is provided (e.g., "flag", "approval", "audit"),
 * the message is sent to the corresponding forum topic thread in each
 * user's chat. If no thread exists yet, it's created on the fly.
 *
 * @param api - Grammy API instance
 * @param message - HTML-formatted message text
 * @param options - Optional keyboard, parse mode, and notification type
 */
export async function sendNotificationToStaffPrivateChats(
  api: Api,
  message: string,
  options?: {
    parse_mode?: "HTML";
    reply_markup?: any;
    notificationType?: string;
    /** When provided, stores sent message IDs for later editing */
    trackingEntityId?: number;
  }
): Promise<void> {
  try {
    const staffUsers = await getStaffUsers();

    if (staffUsers.length === 0) {
      logger.debug("[NOTIFY] No staff users found for private notification");
      return;
    }

    // Look up (or auto-seed) the lobby topic for this notification type
    const lobbyTopic = options?.notificationType
      ? await resolveNotificationTopic(options.notificationType)
      : null;

    if (options?.notificationType && !lobbyTopic) {
      logger.warn(
        `[NOTIFY] Could not resolve lobby topic for type "${options.notificationType}" — sending without topic thread`
      );
    }

    let sentCount = 0;
    let failCount = 0;
    let topicCreatedCount = 0;
    let staleMappingsHealed = 0;
    const sentMessages: { telegramId: number; messageId: number; threadId?: number }[] = [];

    for (const user of staffUsers) {
      try {
        let threadId: number | undefined;

        // Resolve the thread ID for this user's chat
        if (lobbyTopic) {
          const existing = await getThreadIdForUser(user.id, lobbyTopic.id);
          if (existing) {
            threadId = existing;
          } else {
            // Create the topic thread on the fly
            const created = await createTopicInUserChat(
              api,
              user.telegram_id,
              user.id,
              lobbyTopic
            );
            if (created) {
              threadId = created;
              topicCreatedCount++;
            } else {
              // Topic creation failed (e.g. BOT_FORUM_CREATE_FORBIDDEN). Fall back
              // to delivering in the user's main chat without a thread_id so the
              // notification still reaches them.
              logger.warn(
                `[NOTIFY] Could not create topic "${lobbyTopic.name}" for user ${user.id} — falling back to main chat`
              );
            }
          }
        }

        let result;
        try {
          result = await api.sendMessage(user.telegram_id, message, {
            parse_mode: options?.parse_mode ?? "HTML",
            ...(options?.reply_markup ? { reply_markup: options.reply_markup } : {}),
            ...(threadId ? { message_thread_id: threadId } : {}),
          });
        } catch (sendError: any) {
          // Self-heal stale thread mappings: if the user deleted the topic from
          // their forum chat, the stored thread_id is dead. Drop the mapping and
          // retry once without a thread_id so the notification still arrives.
          if (lobbyTopic && threadId && isThreadNotFoundError(sendError)) {
            await deleteThreadMapping(user.id, lobbyTopic.id).catch((err) =>
              logger.warn(
                `[NOTIFY] Failed to delete stale thread mapping for user ${user.id}, topic ${lobbyTopic.id}`,
                { error: (err as Error).message }
              )
            );
            staleMappingsHealed++;
            result = await api.sendMessage(user.telegram_id, message, {
              parse_mode: options?.parse_mode ?? "HTML",
              ...(options?.reply_markup ? { reply_markup: options.reply_markup } : {}),
            });
            threadId = undefined;
          } else {
            throw sendError;
          }
        }
        sentCount++;

        // Track sent message for later editing
        if (options?.trackingEntityId !== undefined) {
          sentMessages.push({
            telegramId: user.telegram_id,
            messageId: result.message_id,
            threadId,
          });
        }
      } catch (error: any) {
        failCount++;
        const errorCode = error?.error_code;
        const description = error?.description ?? error?.message ?? "unknown";

        // Log all errors except expected ones (bot blocked / user deactivated)
        if (errorCode === 403) {
          // Expected: user blocked bot or deactivated — skip silently
        } else {
          logger.warn(
            `[NOTIFY] Failed to send private notification to staff user ${user.id}`,
            { errorCode, description }
          );
        }
      }
    }

    // Store sent message IDs in DB for later editing
    if (options?.trackingEntityId !== undefined && options?.notificationType && sentMessages.length > 0) {
      try {
        const values = sentMessages.map(
          (_m, i) => `($${i * 5 + 1}, $${i * 5 + 2}, $${i * 5 + 3}, $${i * 5 + 4}, $${i * 5 + 5})`
        );
        const params = sentMessages.flatMap((m) => [
          options.notificationType!,
          options.trackingEntityId!,
          m.telegramId,
          m.messageId,
          m.threadId ?? null,
        ]);

        await query(
          `INSERT INTO staff_notification_messages (notification_type, entity_id, telegram_id, message_id, thread_id)
           VALUES ${values.join(", ")}`,
          params
        );

        logger.debug(
          `[NOTIFY] Stored ${sentMessages.length} staff notification message IDs for ${options.notificationType} #${options.trackingEntityId}`
        );
      } catch (err) {
        logger.error("[NOTIFY] Failed to store staff notification message IDs", {
          error: (err as Error).message,
          notificationType: options.notificationType,
          entityId: options.trackingEntityId,
        });
      }
    }

    logger.info(
      `[NOTIFY] Private staff notifications: ${sentCount} sent, ${failCount} failed` +
        (lobbyTopic
          ? ` (topic: ${lobbyTopic.name}, threads created: ${topicCreatedCount}, stale mappings healed: ${staleMappingsHealed})`
          : " (no topic thread)")
    );
  } catch (error) {
    logger.error("[NOTIFY] Error sending staff private notifications", {
      error,
    });
  }
}

/**
 * Edit a notification message in all staff members' private chat topics.
 *
 * Looks up stored message IDs from the staff_notification_messages table
 * and edits each one with the new text. Used when an approval or flag
 * is resolved to update the notification in every staff member's chat.
 *
 * @param api - Grammy API instance
 * @param notificationType - "approval" or "flag"
 * @param entityId - The approval_id or flag_id
 * @param newText - The updated HTML message text
 */
export async function editNotificationInStaffPrivateChats(
  api: Api,
  notificationType: string,
  entityId: number,
  newText: string
): Promise<void> {
  try {
    const result = await query(
      `SELECT telegram_id, message_id, thread_id FROM staff_notification_messages
       WHERE notification_type = $1 AND entity_id = $2`,
      [notificationType, entityId]
    );

    if (result.rows.length === 0) {
      logger.debug(
        `[NOTIFY] No staff notification messages found for ${notificationType} #${entityId}`
      );
      return;
    }

    let editCount = 0;
    let failCount = 0;

    for (const row of result.rows) {
      try {
        await api.editMessageText(
          row.telegram_id,
          row.message_id,
          newText,
          { parse_mode: "HTML" }
        );
        editCount++;
      } catch (error: any) {
        failCount++;
        const errorCode = error?.error_code;
        const description = error?.description ?? error?.message ?? "unknown";

        // 400 "message is not modified" is acceptable (already edited)
        // 403 user blocked bot is expected
        if (errorCode === 400 && description?.includes("message is not modified")) {
          // Already has the same text — not a real failure
          editCount++;
        } else if (errorCode === 403) {
          // User blocked bot — skip silently
        } else {
          logger.warn(
            `[NOTIFY] Failed to edit staff notification message for ${notificationType} #${entityId}`,
            { telegramId: row.telegram_id, messageId: row.message_id, errorCode, description }
          );
        }
      }
    }

    // Clean up stored records after editing
    await query(
      `DELETE FROM staff_notification_messages WHERE notification_type = $1 AND entity_id = $2`,
      [notificationType, entityId]
    ).catch((err) => {
      logger.error("[NOTIFY] Failed to cleanup staff notification message records", {
        error: (err as Error).message,
        notificationType,
        entityId,
      });
    });

    logger.info(
      `[NOTIFY] Edited staff notifications for ${notificationType} #${entityId}: ${editCount} edited, ${failCount} failed`
    );
  } catch (error) {
    logger.error("[NOTIFY] Error editing staff private notifications", {
      error,
      notificationType,
      entityId,
    });
  }
}
