/**
 * Announce Processor
 * Sends an announcement message to all active users
 */

import { Job } from "bullmq";
import { AdminOpsJobData } from "../../../queue/jobSchemas";
import { getWorkerBotClient } from "../../shared/botClient";
import { getAllUsers } from "../../../bot/services/user";
import { logger } from "../../../utils/logger";
import { auditAdminAction } from "../../../utils/auditLog";
import {
  createProgressBar,
  shouldUpdateProgress,
} from "../../../utils/progressBar";
import { config } from "../../../utils/config";
import { sendMessageRateLimited } from "../../../bot/services/rateLimit";

/**
 * Process announce operation
 * Sends an announcement message to all active users
 */
export async function processAnnounceOperation(
  job: Job<AdminOpsJobData>
): Promise<void> {
  const data = job.data;
  const telegram = getWorkerBotClient();

  if (!data.data?.announcement) {
    throw new Error("Announcement message is required");
  }

  const announcement = data.data.announcement;

  try {
    // Get all active users
    const users = await getAllUsers();
    const activeUsers = users.filter((u) => u.alias && !u.is_banned);

    let sentCount = 0;
    let failCount = 0;
    let pinnedCount = 0;

    // Send initial status message
    const statusMsg = await telegram.sendMessage(
      data.adminChatId,
      "📢 <b>Sending Announcement...</b>\n\n" +
        "This may take a moment. Please wait...",
      { parse_mode: "HTML" }
    );

    // Create formatted announcement
    const formattedAnnouncement =
      `╔════════════════════════╗\n` +
      `   🔔 <b>ANNOUNCEMENT</b> 🔔\n` +
      `╚════════════════════════╝\n\n` +
      `<b>📣 From: ${config.lobbyName}</b>\n` +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━\n\n` +
      `${announcement}\n\n` +
      `━━━━━━━━━━━━━━━━━━━━━━━━━━\n` +
      `<i>📌 This message has been pinned for your attention</i>`;

    let lastUpdate = 0;
    const startTime = Date.now();

    for (const u of activeUsers) {
      try {
        const sentMessage = await sendMessageRateLimited(
          telegram,
          u.telegram_id,
          formattedAnnouncement,
          { parse_mode: "HTML" }
        );
        sentCount++;

        // Update progress
        if (shouldUpdateProgress(sentCount, activeUsers.length, lastUpdate)) {
          lastUpdate = sentCount;
          try {
            const progressBar = createProgressBar(
              sentCount,
              activeUsers.length,
              20,
              true,
              startTime
            );

            await telegram.editMessageText(
              data.adminChatId,
              statusMsg.message_id,
              undefined,
              `📢 <b>Sending Announcement...</b>\n\n` +
                `${progressBar}\n\n` +
                `📊 <b>Statistics:</b>\n` +
                `  ✓ Sent: ${sentCount}\n` +
                `  📌 Pinned: ${pinnedCount}\n` +
                `  ✗ Failed: ${failCount}`,
              { parse_mode: "HTML" }
            );
          } catch (error) {
            // Ignore edit errors
          }
        }

        // Try to pin
        try {
          await telegram.pinChatMessage(u.telegram_id, sentMessage.message_id, {
            disable_notification: true,
          });
          pinnedCount++;
        } catch (pinError) {
          logger.debug(`Could not pin message for user ${u.id}`, { pinError });
        }
      } catch (error) {
        failCount++;
        logger.debug(`Failed to send announcement to user ${u.id}`, { error });
      }
    }

    // Update status with final results
    await telegram.editMessageText(
      data.adminChatId,
      statusMsg.message_id,
      undefined,
      `✅ <b>Announcement Delivered!</b>\n\n` +
        `📊 <b>Statistics:</b>\n` +
        `  • Total active users: ${activeUsers.length}\n` +
        `  • Successfully sent: ${sentCount}\n` +
        `  • Pinned in chats: ${pinnedCount}\n` +
        `  • Failed: ${failCount}`,
      { parse_mode: "HTML" }
    );

    await auditAdminAction(
      data.adminAlias,
      "Announcement Sent",
      announcement.substring(0, 100) + (announcement.length > 100 ? "..." : "")
    );

    logger.info(`Announcement sent by admin ${data.adminAlias}`, {
      sentCount,
      pinnedCount,
      failCount,
      activeUsers: activeUsers.length,
    });
  } catch (error) {
    logger.error("Error sending announcement", { error });

    // Send error message to admin
    try {
      await telegram.sendMessage(
        data.adminChatId,
        "❌ An error occurred while sending the announcement.",
        { parse_mode: "HTML" }
      );
    } catch (sendError) {
      logger.error("Failed to send error message to admin", { sendError });
    }

    throw error;
  }
}
