/**
 * Admin Operations Job Processor
 *
 * Processes admin operation jobs enqueued by the main bot.
 * This allows long-running admin operations to run in the background
 * without blocking the main bot process.
 *
 * Supported operations:
 * - checkBlocked: Check for blocked/deleted/deactivated users
 */

import { Job } from "bullmq";
import { AdminOpsJobData } from "../../queue/jobSchemas";
import { getWorkerBotClient } from "../shared/botClient";
import { getAllUsers } from "../../bot/services/user";
import { logger, logError } from "../../utils/logger";
import { logCriticalError, auditAdminAction } from "../../utils/auditLog";
import {
  createProgressBar,
  shouldUpdateProgress,
} from "../../utils/progressBar";
import {
  escapeHtml,
  formatDeletedMessagePlaceholder,
} from "../../utils/telegram";
import { Markup } from "telegraf";
import { settingsManager } from "../../utils/settingsManager";

/**
 * Process an admin operation job
 *
 * @param job - BullMQ job containing AdminOpsJobData
 */
export async function processAdminOpsJob(
  job: Job<AdminOpsJobData>
): Promise<void> {
  const data = job.data;

  logger.info(
    `[WORKER] Processing admin ops job ${job.id} for admin ${data.adminAlias}, operation: ${data.operation}`
  );

  try {
    switch (data.operation) {
      case "checkBlocked":
        await processCheckBlockedOperation(job);
        break;
      case "announce":
        await processAnnounceOperation(job);
        break;
      case "recreateApprovals":
        await processRecreateApprovalsOperation(job);
        break;
      case "clearTopic":
        await processClearTopicOperation(job);
        break;
      case "lobbyNotification":
        await processLobbyNotificationOperation(job);
        break;
      case "deleteMessage":
        await processDeleteMessageOperation(job);
        break;
      case "sendPoll":
        await processSendPollOperation(job);
        break;
      case "repostPoll":
        await processRepostPollOperation(job);
        break;
      default:
        throw new Error(`Unknown admin operation: ${data.operation}`);
    }

    logger.info(
      `[WORKER] Successfully completed admin ops job ${job.id} for admin ${data.adminAlias}`
    );
  } catch (error) {
    logError(error as Error, {
      jobId: job.id,
      adminUserId: data.adminUserId,
      operation: data.operation,
    });

    // Log critical error to bot log topic for admin visibility
    await logCriticalError(
      `Worker failed to process admin operation ${data.operation} from admin ${data.adminAlias}`,
      {
        jobId: job.id,
        adminUserId: data.adminUserId,
        adminAlias: data.adminAlias,
        operation: data.operation,
        error: error instanceof Error ? error.message : String(error),
        stack: error instanceof Error ? error.stack : undefined,
      }
    ).catch((logErr) => {
      logger.error("[WORKER] Failed to log admin ops error to botlog", {
        logErr,
      });
    });

    // Re-throw to trigger BullMQ retry
    throw error;
  }
}

/**
 * Process checkBlocked operation
 * Checks all users to find blocked/deleted/deactivated accounts
 */
async function processCheckBlockedOperation(
  job: Job<AdminOpsJobData>
): Promise<void> {
  const data = job.data;
  const telegram = getWorkerBotClient();

  // Send initial status message
  const statusMsg = await telegram.sendMessage(
    data.adminChatId,
    "🔍 <b>Checking for Blocked/Deleted Users...</b>\n\n" +
      "This may take a moment. Please wait...",
    { parse_mode: "HTML" }
  );

  try {
    const allUsers = await getAllUsers();
    const blockedOrDeleted: Array<{
      name: string;
      username: string | null;
      telegramId: number;
      alias: string | null;
      status: "blocked" | "deleted" | "deactivated" | "unreachable";
    }> = [];

    let checked = 0;
    let lastUpdate = 0;
    const startTime = Date.now();

    // Test each user
    for (const testUser of allUsers) {
      checked++;

      // Update progress with visual progress bar
      if (shouldUpdateProgress(checked, allUsers.length, lastUpdate)) {
        lastUpdate = checked;
        try {
          const progressBar = createProgressBar(
            checked,
            allUsers.length,
            15,
            true,
            startTime
          );

          await telegram.editMessageText(
            data.adminChatId,
            statusMsg.message_id,
            undefined,
            `🔍 <b>Checking for Blocked/Deleted Users...</b>\n\n` +
              `${progressBar}\n` +
              `Found: ${blockedOrDeleted.length} inaccessible`,
            { parse_mode: "HTML" }
          );
        } catch (error) {
          // Ignore edit errors (message might be too old)
        }
      }

      try {
        // Try to send a test message (chat action) - this catches more issues than getChat()
        // Use sendChatAction as it's lightweight and reveals delivery issues
        await telegram.sendChatAction(testUser.telegram_id, "typing");

        // Small delay after successful test to avoid rate limits
        await new Promise((resolve) => setTimeout(resolve, 50));
      } catch (error: unknown) {
        // Determine the type of error
        let status: "blocked" | "deleted" | "deactivated" | "unreachable" =
          "blocked";

        const errorMsg = (
          error instanceof Error ? error.message : String(error)
        ).toLowerCase();
        const errorDescription = (
          error &&
          typeof error === "object" &&
          "response" in error &&
          error.response &&
          typeof error.response === "object" &&
          "description" in error.response
            ? String(error.response.description)
            : ""
        ).toLowerCase();

        if (
          errorMsg.includes("user is deactivated") ||
          errorDescription.includes("user is deactivated")
        ) {
          status = "deactivated";
        } else if (
          errorMsg.includes("user not found") ||
          errorMsg.includes("chat not found") ||
          errorDescription.includes("user not found") ||
          errorDescription.includes("chat not found")
        ) {
          status = "deleted";
        } else if (
          errorMsg.includes("bot was blocked") ||
          errorMsg.includes("user is deactivated") ||
          errorDescription.includes("bot was blocked")
        ) {
          status = "blocked";
        } else {
          // Other delivery failures (network, privacy settings, etc.)
          status = "unreachable";
        }

        // Construct name from available data
        const nameParts = [];
        if (testUser.first_name) nameParts.push(testUser.first_name);
        if (testUser.last_name) nameParts.push(testUser.last_name);
        const name = nameParts.length > 0 ? nameParts.join(" ") : "Unknown";

        blockedOrDeleted.push({
          name,
          username: testUser.username || null,
          telegramId: testUser.telegram_id,
          alias: testUser.alias,
          status,
        });

        logger.info(`Found ${status} user`, {
          telegramId: testUser.telegram_id,
          name,
          alias: testUser.alias,
          error: errorMsg || errorDescription,
        });
      }

      // Small delay to avoid rate limits
      if (checked % 20 === 0) {
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }

    // Generate report
    let report = `🔍 <b>Blocked/Deleted Users Report</b>\n`;
    report += `━━━━━━━━━━━━━━━━━━━━━━━━\n\n`;
    report += `Checked: ${allUsers.length} users\n`;
    report += `Found: ${blockedOrDeleted.length} inaccessible\n\n`;

    if (blockedOrDeleted.length === 0) {
      report += `✅ All users are accessible!`;
    } else {
      // Group by status
      const blocked = blockedOrDeleted.filter((u) => u.status === "blocked");
      const deleted = blockedOrDeleted.filter((u) => u.status === "deleted");
      const deactivated = blockedOrDeleted.filter(
        (u) => u.status === "deactivated"
      );
      const unreachable = blockedOrDeleted.filter(
        (u) => u.status === "unreachable"
      );

      if (blocked.length > 0) {
        report += `🚫 <b>Blocked Bot (${blocked.length})</b>\n`;
        blocked.forEach((u) => {
          const usernameStr = u.username ? `@${u.username}` : "No username";
          const aliasStr = u.alias ? ` (${escapeHtml(u.alias)})` : "";
          report += `• ${escapeHtml(u.name)} - ${usernameStr}${aliasStr}\n`;
          report += `  ID: <code>${u.telegramId}</code>\n`;
        });
        report += `\n`;
      }

      if (deleted.length > 0) {
        report += `❌ <b>Deleted Account (${deleted.length})</b>\n`;
        deleted.forEach((u) => {
          const usernameStr = u.username ? `@${u.username}` : "No username";
          const aliasStr = u.alias ? ` (${escapeHtml(u.alias)})` : "";
          report += `• ${escapeHtml(u.name)} - ${usernameStr}${aliasStr}\n`;
          report += `  ID: <code>${u.telegramId}</code>\n`;
        });
        report += `\n`;
      }

      if (deactivated.length > 0) {
        report += `⚠️ <b>Deactivated Account (${deactivated.length})</b>\n`;
        deactivated.forEach((u) => {
          const usernameStr = u.username ? `@${u.username}` : "No username";
          const aliasStr = u.alias ? ` (${escapeHtml(u.alias)})` : "";
          report += `• ${escapeHtml(u.name)} - ${usernameStr}${aliasStr}\n`;
          report += `  ID: <code>${u.telegramId}</code>\n`;
        });
        report += `\n`;
      }

      if (unreachable.length > 0) {
        report += `📵 <b>Unreachable (${unreachable.length})</b>\n`;
        report += `<i>Privacy settings, network issues, or other delivery problems</i>\n`;
        unreachable.forEach((u) => {
          const usernameStr = u.username ? `@${u.username}` : "No username";
          const aliasStr = u.alias ? ` (${escapeHtml(u.alias)})` : "";
          report += `• ${escapeHtml(u.name)} - ${usernameStr}${aliasStr}\n`;
          report += `  ID: <code>${u.telegramId}</code>\n`;
        });
      }
    }

    // Delete status message
    try {
      await telegram.deleteMessage(data.adminChatId, statusMsg.message_id);
    } catch (error) {
      // Ignore delete errors
    }

    // Store scan results in cache for deletion callbacks
    const { storeCheckBlockedResults } = await import(
      "../../bot/handlers/callbacks/checkBlockedCallbacks"
    );
    const scanId = await storeCheckBlockedResults(
      data.adminUserId,
      blockedOrDeleted
    );

    // Create inline keyboard with delete options
    const buttons: any[][] = [];

    // Group counts
    const blocked = blockedOrDeleted.filter((u) => u.status === "blocked");
    const deleted = blockedOrDeleted.filter((u) => u.status === "deleted");
    const deactivated = blockedOrDeleted.filter(
      (u) => u.status === "deactivated"
    );
    const unreachable = blockedOrDeleted.filter(
      (u) => u.status === "unreachable"
    );

    if (blockedOrDeleted.length > 0) {
      // Individual category buttons
      if (blocked.length > 0) {
        buttons.push([
          Markup.button.callback(
            `🗑️ Delete Blocked (${blocked.length})`,
            `delete_blocked:${scanId}:blocked`
          ),
        ]);
      }
      if (deleted.length > 0) {
        buttons.push([
          Markup.button.callback(
            `🗑️ Delete Deleted (${deleted.length})`,
            `delete_blocked:${scanId}:deleted`
          ),
        ]);
      }
      if (deactivated.length > 0) {
        buttons.push([
          Markup.button.callback(
            `🗑️ Delete Deactivated (${deactivated.length})`,
            `delete_blocked:${scanId}:deactivated`
          ),
        ]);
      }
      if (unreachable.length > 0) {
        buttons.push([
          Markup.button.callback(
            `🗑️ Delete Unreachable (${unreachable.length})`,
            `delete_blocked:${scanId}:unreachable`
          ),
        ]);
      }

      // Delete all button
      buttons.push([
        Markup.button.callback(
          `🗑️ Delete All Inaccessible (${blockedOrDeleted.length})`,
          `delete_blocked:${scanId}:all`
        ),
      ]);
    }

    // Split report if it's too long (Telegram has a 4096 character limit)
    if (report.length > 4000) {
      const parts = [];
      let currentPart = "";
      const lines = report.split("\n");

      for (const line of lines) {
        if (currentPart.length + line.length + 1 > 4000) {
          parts.push(currentPart);
          currentPart = line + "\n";
        } else {
          currentPart += line + "\n";
        }
      }
      if (currentPart) parts.push(currentPart);

      // Send each part (only add buttons to last part)
      for (let i = 0; i < parts.length; i++) {
        const isLastPart = i === parts.length - 1;
        await telegram.sendMessage(
          data.adminChatId,
          i === 0
            ? parts[i]
            : `<b>Blocked/Deleted Users (continued ${i + 1}/${
                parts.length
              })</b>\n\n${parts[i]}`,
          {
            parse_mode: "HTML",
            ...(isLastPart && buttons.length > 0
              ? { reply_markup: Markup.inlineKeyboard(buttons).reply_markup }
              : {}),
          }
        );
      }
    } else {
      await telegram.sendMessage(data.adminChatId, report, {
        parse_mode: "HTML",
        ...(buttons.length > 0
          ? { reply_markup: Markup.inlineKeyboard(buttons).reply_markup }
          : {}),
      });
    }

    // Log the action
    await auditAdminAction(
      data.adminAlias,
      "Checked Blocked/Deleted Users",
      `Found ${blockedOrDeleted.length} inaccessible out of ${allUsers.length} users`
    );

    logger.info(`Admin ${data.adminAlias} checked for blocked/deleted users`, {
      totalUsers: allUsers.length,
      blockedOrDeletedCount: blockedOrDeleted.length,
    });
  } catch (error) {
    logger.error("Error checking blocked/deleted users", { error });
    await logCriticalError("Failed to check blocked/deleted users", {
      admin: data.adminAlias,
      error: error instanceof Error ? error.message : String(error),
    }).catch(() => {});

    // Send error message to admin
    try {
      await telegram.sendMessage(
        data.adminChatId,
        "❌ An error occurred while checking users. Check the logs for details.",
        { parse_mode: "HTML" }
      );
    } catch (sendError) {
      logger.error("Failed to send error message to admin", { sendError });
    }

    throw error;
  }
}

/**
 * Process announce operation
 * Sends an announcement message to all active users
 */
async function processAnnounceOperation(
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
    const { getAllUsers } = await import("../../bot/services/user");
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

    // Get config for lobby name
    const { config } = await import("../../utils/config");
    const { sendMessageRateLimited } = await import(
      "../../bot/services/rateLimit"
    );

    // Create formatted announcement
    const formattedAnnouncement =
      `╔════════════════════════╗\n` +
      `   🔔 <b>ANNOUNCEMENT</b> 🔔\n` +
      `╚════════════════════════╝\n\n` +
      `<b>📣 From: ${config.lobbyName}</b>\n` +
      `━━━━━━━━━━━━━━━━━━━━━━━━\n\n` +
      `${announcement}\n\n` +
      `━━━━━━━━━━━━━━━━━━━━━━━━\n` +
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

/**
 * Process recreate approvals operation
 * Recreates approval notifications for all pending approvals
 */
async function processRecreateApprovalsOperation(
  job: Job<AdminOpsJobData>
): Promise<void> {
  const data = job.data;
  const telegram = getWorkerBotClient();

  try {
    const { getAllPendingApprovals } = await import(
      "../../bot/services/approvalService"
    );
    const pendingApprovals = await getAllPendingApprovals();

    if (pendingApprovals.length === 0) {
      await telegram.sendMessage(
        data.adminChatId,
        "✅ No pending approval requests found.",
        { parse_mode: "HTML" }
      );
      return;
    }

    await telegram.sendMessage(
      data.adminChatId,
      `🔄 <b>Recreating Approval Notifications</b>\n\n` +
        `Found ${pendingApprovals.length} pending approval${
          pendingApprovals.length > 1 ? "s" : ""
        }.\n\n` +
        `<i>Sending approval notifications to admin group...</i>`,
      { parse_mode: "HTML" }
    );

    let successCount = 0;
    let failedCount = 0;
    const failedApprovals: string[] = [];

    const { getUserById } = await import("../../bot/services/user");
    const { config } = await import("../../utils/config");
    const { settingsManager } = await import("../../utils/settingsManager");
    const { createApprovalKeyboard } = await import("../../utils/telegram");
    const { sendMessageRateLimited } = await import(
      "../../bot/services/rateLimit"
    );
    const { updateApprovalNotificationMessageId } = await import(
      "../../bot/services/approvalService"
    );

    for (const approval of pendingApprovals) {
      try {
        const approvalUser = await getUserById(approval.user_id);
        if (!approvalUser) {
          logger.warn(
            `User ${approval.user_id} not found for approval ${approval.id}`
          );
          failedCount++;
          failedApprovals.push(
            `Approval #${approval.id} (User #${approval.user_id})`
          );
          continue;
        }

        const messageIds = JSON.parse(approval.message_ids);

        const notificationMessage =
          `🔔 <b>NEW USER APPROVAL REQUEST</b>\n\n` +
          `<b>User:</b> ${approvalUser.alias || "Not set"}\n` +
          `<b>User ID:</b> <code>${approvalUser.id}</code>\n` +
          `<b>Telegram ID:</b> <code>${approvalUser.telegram_id}</code>\n\n` +
          `<b>Status:</b> ✅ Requirements Met (${
            messageIds.length
          }/${settingsManager.getInitialMediaRequirement()} media)\n` +
          `<b>Approval ID:</b> <code>#${approval.id}</code>\n\n` +
          `<i>👁️ Click "View Media" to review • ⚖️ Approve or reject below</i>\n\n` +
          `⚠️ <i>Recreated by worker</i>`;

        const keyboard = createApprovalKeyboard(
          approvalUser.id,
          approval.id.toString()
        );

        const sendOptions: any = {
          parse_mode: "HTML",
          reply_markup: keyboard.reply_markup,
        };

        if (config.approvalTopicId) {
          sendOptions.message_thread_id = config.approvalTopicId;
        }

        // IMPORTANT: Use admin group from job data if available, otherwise fall back to config
        // This ensures multi-instance deployments work correctly
        const targetAdminGroupId = data.data?.adminGroupChatId
          ? Number(data.data.adminGroupChatId)
          : Number(config.adminGroupChatId);

        const result = await sendMessageRateLimited(
          telegram,
          targetAdminGroupId,
          notificationMessage,
          sendOptions
        );

        await updateApprovalNotificationMessageId(
          approval.id,
          result.message_id
        );

        // Track in topic messages
        if (config.approvalTopicId) {
          const { saveTopicMessage } = await import("../../db");
          await saveTopicMessage(
            result.message_id,
            Number(config.adminGroupChatId),
            config.approvalTopicId,
            "approval"
          );
        }

        successCount++;
        logger.info(
          `Recreated approval notification for approval ${approval.id} (user: ${approvalUser.alias})`
        );
      } catch (error) {
        logger.error("Error recreating approval notification", {
          approvalId: approval.id,
          error: error instanceof Error ? error.message : error,
        });
        failedCount++;
        failedApprovals.push(`Approval #${approval.id}`);
      }
    }

    let message = `✅ <b>Approval Notifications Recreated</b>\n\n`;
    message += `✅ Successfully recreated: ${successCount}\n`;
    if (failedCount > 0) {
      message += `❌ Failed: ${failedCount}\n\n`;
      if (failedApprovals.length > 0) {
        message += `<b>Failed approvals:</b>\n`;
        failedApprovals.forEach((approval) => {
          message += `• ${escapeHtml(approval)}\n`;
        });
      }
    }

    await telegram.sendMessage(data.adminChatId, message, {
      parse_mode: "HTML",
    });

    await auditAdminAction(
      data.adminAlias,
      "Recreated Approval Notifications",
      `Recreated ${successCount} approval notification${
        successCount !== 1 ? "s" : ""
      }`
    );

    logger.info(
      `Recreated ${successCount} approval notifications by admin ${data.adminAlias}`
    );
  } catch (error) {
    logger.error("Error in recreateApprovals operation", { error });

    try {
      await telegram.sendMessage(
        data.adminChatId,
        "❌ An error occurred while recreating approvals.",
        { parse_mode: "HTML" }
      );
    } catch (sendError) {
      logger.error("Failed to send error message to admin", { sendError });
    }

    throw error;
  }
}

/**
 * Process clear topic operation
 * Clears all messages from a specific topic
 */
async function processClearTopicOperation(
  job: Job<AdminOpsJobData>
): Promise<void> {
  const data = job.data;
  const telegram = getWorkerBotClient();

  if (!data.data?.topicId || !data.data?.topicType) {
    throw new Error("Topic ID and type are required");
  }

  const topicId = data.data.topicId;
  const topicType = data.data.topicType;

  try {
    const { config } = await import("../../utils/config");
    const chatId = parseInt(config.adminGroupChatId, 10);

    // Get chat to verify it's a forum
    const chat = await telegram.getChat(chatId);
    if (!("is_forum" in chat) || !chat.is_forum) {
      throw new Error("Admin group is not a forum/supergroup with topics");
    }

    const { getTopicMessages, deleteTopicMessages } = await import("../../db");

    // Get all message IDs
    const messageIds = await getTopicMessages(chatId, topicId);

    if (messageIds.length === 0) {
      await telegram.sendMessage(
        data.adminChatId,
        `✅ No messages found in ${topicType} topic or all messages are too old.`,
        { parse_mode: "HTML" }
      );
      return;
    }

    logger.info(
      `Found ${messageIds.length} messages in ${topicType} topic to delete`,
      { topicId }
    );

    // Send status message
    const statusMsg = await telegram.sendMessage(
      chatId,
      `🧹 Deleting ${messageIds.length} messages from ${topicType} topic...\n\nNote: Only messages less than 48 hours old can be deleted.`,
      { message_thread_id: topicId }
    );

    const successfullyDeleted: number[] = [];
    const failedToDelete: number[] = [];

    // Attempt to delete each message
    const { delay } = await import("../../utils/time");
    const DELETION_BATCH_DELAY_MS = 100;

    for (const messageId of messageIds) {
      try {
        await telegram.deleteMessage(chatId, messageId);
        successfullyDeleted.push(messageId);

        // Rate limit: small delay after every 10 deletions
        if (successfullyDeleted.length % 10 === 0) {
          await delay(DELETION_BATCH_DELAY_MS);
        }
      } catch (error) {
        failedToDelete.push(messageId);
        logger.debug(`Failed to delete message ${messageId}`, { error });
      }
    }

    // Delete status message
    try {
      await telegram.deleteMessage(chatId, statusMsg.message_id);
    } catch (error) {
      // Ignore
    }

    // Remove successfully deleted messages from database
    if (successfullyDeleted.length > 0) {
      await deleteTopicMessages(chatId, topicId, successfullyDeleted);
    }

    // Send result to admin
    let resultMessage = `✅ <b>${
      topicType.charAt(0).toUpperCase() + topicType.slice(1)
    } Topic Cleared</b>\n\n`;
    resultMessage += `Successfully deleted ${successfullyDeleted.length} message(s).`;
    if (failedToDelete.length > 0) {
      resultMessage += `\n\n⚠️ Failed to delete ${failedToDelete.length} message(s) (likely older than 48 hours).`;
    }

    await telegram.sendMessage(data.adminChatId, resultMessage, {
      parse_mode: "HTML",
    });

    logger.info(`Admin ${data.adminAlias} cleared ${topicType} topic`, {
      deletedCount: successfullyDeleted.length,
      failedCount: failedToDelete.length,
    });
  } catch (error) {
    logger.error(`Error clearing ${topicType} topic`, { error });

    try {
      await telegram.sendMessage(
        data.adminChatId,
        `❌ An error occurred while clearing the ${topicType} topic.\nSome messages may have been deleted.`,
        { parse_mode: "HTML" }
      );
    } catch (sendError) {
      logger.error("Failed to send error message to admin", { sendError });
    }

    throw error;
  }
}

/**
 * Process lobby notification operation
 * Sends a notification message to all active lobby members
 */
async function processLobbyNotificationOperation(
  job: Job<AdminOpsJobData>
): Promise<void> {
  const data = job.data;
  const telegram = getWorkerBotClient();

  if (!data.data?.lobbyMessage) {
    throw new Error("Lobby message is required");
  }

  const message = data.data.lobbyMessage;

  try {
    logger.info(
      `Processing lobby notification from admin ${data.adminAlias} (${data.adminUserId})`
    );

    // Get all users
    const { getAllUsers } = await import("../../bot/services/user");
    const users = await getAllUsers();

    // Filter to active users (have alias, not banned)
    const activeUsers = users.filter((u) => u.alias && !u.is_banned);

    logger.info(
      `Sending lobby notification to ${activeUsers.length} active users`
    );

    // Import batched processing utilities
    const { processBatched, RELAY_BATCH_SIZE, PARALLEL_BATCHES } = await import(
      "../../bot/middleware/relay/relayOrchestrator"
    );
    const { sendMessageRateLimited } = await import(
      "../../bot/services/rateLimit"
    );

    let sentCount = 0;
    let failCount = 0;

    // Use batched processing for efficient delivery
    const results = await processBatched(
      activeUsers,
      RELAY_BATCH_SIZE,
      async (user) => {
        await sendMessageRateLimited(telegram, user.telegram_id, message, {
          parse_mode: "HTML",
        });
      },
      (batchNumber, totalBatches) => {
        // Progress logging
        logger.info(
          `Lobby notification progress: batch ${batchNumber}/${totalBatches}`
        );
      },
      PARALLEL_BATCHES
    );

    // Count successes and failures
    results.forEach((result) => {
      if (result.status === "fulfilled") {
        sentCount++;
      } else {
        failCount++;
        logger.debug(`Failed to send lobby notification`, {
          error: result.reason,
        });
      }
    });

    logger.info(
      `Lobby notification complete: ${sentCount}/${activeUsers.length} successful, ${failCount} failed`
    );

    // Send completion notification to admin if they have a chat ID
    if (data.adminChatId) {
      try {
        await telegram.sendMessage(
          data.adminChatId,
          `✅ <b>Lobby Notification Sent</b>\n\n` +
            `Successfully delivered to ${sentCount}/${activeUsers.length} users.\n` +
            (failCount > 0 ? `Failed: ${failCount} users` : ""),
          { parse_mode: "HTML" }
        );
      } catch (error) {
        logger.error("Failed to send completion message to admin", { error });
      }
    }
  } catch (error) {
    logger.error("Error sending lobby notification", { error });

    // Try to notify admin of failure
    if (data.adminChatId) {
      try {
        await telegram.sendMessage(
          data.adminChatId,
          "❌ An error occurred while sending the lobby notification. Check the logs for details.",
          { parse_mode: "HTML" }
        );
      } catch (sendError) {
        logger.error("Failed to send error message to admin", { sendError });
      }
    }

    throw error;
  }
}

/**
 * Process delete message operation
 * Replaces or deletes a message from all recipients who received it
 * - Text messages: replaced with deletion notice
 * - Media messages: replaced with deleted placeholder image if configured
 * - Non-editable media (stickers, voice, video notes): deleted
 * - Fallback: delete if edit fails or no image configured
 */
async function processDeleteMessageOperation(
  job: Job<AdminOpsJobData>
): Promise<void> {
  const data = job.data;
  const telegram = getWorkerBotClient();

  if (!data.data?.messageDbId || !data.data?.senderTelegramId) {
    throw new Error("Message DB ID and sender Telegram ID are required");
  }

  const messageDbId = data.data.messageDbId;
  const senderTelegramId = data.data.senderTelegramId;
  const reason = data.data.reason;

  try {
    logger.info(
      `Processing delete message operation for message ${messageDbId} by admin ${data.adminAlias}`
    );

    // Get settings and message info
    const { query } = await import("../../db");
    const deletedImageFileId = settingsManager.getDeletedMessageImageFileId();

    // Get message type from database
    const messageResult = await query<{ type: string }>(
      `SELECT type FROM messages WHERE id = $1`,
      [messageDbId]
    );

    if (messageResult.rows.length === 0) {
      throw new Error(`Message ${messageDbId} not found in database`);
    }

    const messageType = messageResult.rows[0].type;

    // Determine strategy based on message type and configuration
    const isText = messageType === "text";
    const isNonEditable = ["sticker", "voice", "video_note"].includes(
      messageType
    );
    const hasImage =
      deletedImageFileId !== null && deletedImageFileId !== "null";

    let strategy: "replace_text" | "replace_caption" | "delete";
    if (!hasImage) {
      strategy = "delete"; // No image configured, fall back to deletion
    } else if (isText) {
      strategy = "replace_text";
    } else if (isNonEditable) {
      strategy = "delete"; // Can't edit these message types
    } else {
      strategy = "replace_caption"; // Photo, video, document, audio, animation
    }

    logger.info(
      `Using strategy "${strategy}" for message type "${messageType}" (has image: ${hasImage})`
    );

    // Format placeholder text
    const placeholder = formatDeletedMessagePlaceholder(reason);

    // Get all relayed message IDs from database
    const relayedMessages = await query<{
      recipient_telegram_id: number;
      telegram_message_id: number;
    }>(
      `SELECT u.telegram_id as recipient_telegram_id, rm.telegram_message_id
       FROM relayed_messages rm
       JOIN users u ON u.id = rm.recipient_user_id
       WHERE rm.message_id = $1`,
      [messageDbId]
    );

    logger.info(
      `Found ${relayedMessages.rows.length} relayed messages to process`
    );

    let replacedCount = 0;
    let deletedCount = 0;
    let failedCount = 0;

    // Process each recipient's message
    for (const relayed of relayedMessages.rows) {
      try {
        if (strategy === "replace_text") {
          // Edit text message
          await telegram.editMessageText(
            relayed.recipient_telegram_id,
            relayed.telegram_message_id,
            undefined,
            placeholder,
            { parse_mode: "HTML" }
          );
          replacedCount++;
        } else if (strategy === "replace_caption") {
          // Replace media with deleted placeholder image
          await telegram.editMessageMedia(
            relayed.recipient_telegram_id,
            relayed.telegram_message_id,
            undefined,
            {
              type: "photo",
              media: deletedImageFileId!,
              caption: placeholder,
              parse_mode: "HTML",
            }
          );
          replacedCount++;
        } else {
          // Delete message
          await telegram.deleteMessage(
            relayed.recipient_telegram_id,
            relayed.telegram_message_id
          );
          deletedCount++;
        }

        // Small delay every 10 operations to avoid rate limiting
        if ((replacedCount + deletedCount) % 10 === 0) {
          await new Promise((resolve) => setTimeout(resolve, 100));
        }

        // Progress update every 50 operations
        if ((replacedCount + deletedCount) % 50 === 0) {
          logger.info(
            `Progress: ${replacedCount} replaced, ${deletedCount} deleted (${relayedMessages.rows.length} total)`
          );
        }
      } catch (error) {
        // Edit failed, try delete as fallback
        if (strategy !== "delete") {
          try {
            await telegram.deleteMessage(
              relayed.recipient_telegram_id,
              relayed.telegram_message_id
            );
            deletedCount++;
            logger.debug(
              `Edit failed for recipient ${relayed.recipient_telegram_id}, deleted as fallback`
            );
          } catch (deleteError) {
            failedCount++;
            logger.debug(
              `Both edit and delete failed for recipient ${relayed.recipient_telegram_id}`,
              { error, deleteError }
            );
          }
        } else {
          failedCount++;
          logger.debug(
            `Failed to delete message from recipient ${relayed.recipient_telegram_id}`,
            { error }
          );
        }
      }
    }

    // Also replace/delete sender's original message
    const senderMessage = await query<{ original_message_id: number }>(
      `SELECT original_message_id FROM messages WHERE id = $1`,
      [messageDbId]
    );

    if (senderMessage.rows.length > 0) {
      try {
        if (strategy === "replace_text") {
          await telegram.editMessageText(
            senderTelegramId,
            senderMessage.rows[0].original_message_id,
            undefined,
            placeholder,
            { parse_mode: "HTML" }
          );
          logger.info("Replaced original message for sender");
        } else if (strategy === "replace_caption") {
          await telegram.editMessageMedia(
            senderTelegramId,
            senderMessage.rows[0].original_message_id,
            undefined,
            {
              type: "photo",
              media: deletedImageFileId!,
              caption: placeholder,
              parse_mode: "HTML",
            }
          );
          logger.info("Replaced original message media for sender");
        } else {
          await telegram.deleteMessage(
            senderTelegramId,
            senderMessage.rows[0].original_message_id
          );
          logger.info("Deleted original message from sender");
        }
      } catch (error) {
        // Try delete as fallback
        if (strategy !== "delete") {
          try {
            await telegram.deleteMessage(
              senderTelegramId,
              senderMessage.rows[0].original_message_id
            );
            logger.info("Edit failed for sender, deleted as fallback");
          } catch (deleteError) {
            logger.debug("Failed to replace/delete message from sender", {
              error,
              deleteError,
            });
          }
        } else {
          logger.debug("Failed to delete message from sender", { error });
        }
      }
    }

    logger.info(
      `Message deletion complete: ${replacedCount} replaced, ${deletedCount} deleted, ${failedCount} failed (${relayedMessages.rows.length} total)`
    );

    // Send completion notification to admin
    if (data.adminChatId) {
      try {
        let statusMessage = `✅ <b>Message Deleted</b>\n\n`;

        if (replacedCount > 0) {
          statusMessage += `Replaced in ${replacedCount}/${relayedMessages.rows.length} chats\n`;
        }
        if (deletedCount > 0) {
          statusMessage += `Deleted from ${deletedCount}/${relayedMessages.rows.length} chats\n`;
        }
        if (failedCount > 0) {
          statusMessage += `Failed: ${failedCount} chats`;
        }

        await telegram.sendMessage(data.adminChatId, statusMessage, {
          parse_mode: "HTML",
        });
      } catch (error) {
        logger.error("Failed to send completion message to admin", { error });
      }
    }
  } catch (error) {
    logger.error("Error deleting message", { error });

    // Try to notify admin of failure
    if (data.adminChatId) {
      try {
        await telegram.sendMessage(
          data.adminChatId,
          "❌ An error occurred while deleting the message. Some messages may have been processed.",
          { parse_mode: "HTML" }
        );
      } catch (sendError) {
        logger.error("Failed to send error message to admin", { sendError });
      }
    }

    throw error;
  }
}

/**
 * Process sendPoll operation
 * Sends a poll to all active users
 */
async function processSendPollOperation(
  job: Job<AdminOpsJobData>
): Promise<void> {
  const data = job.data;
  const telegram = getWorkerBotClient();

  // Validate required fields
  if (
    !data.data?.pollQuestion ||
    !data.data?.pollOptions ||
    data.data.pollOptions.length < 2
  ) {
    throw new Error("Poll question and at least 2 options are required");
  }

  const {
    pollQuestion,
    pollOptions,
    isAnonymous = true,
    allowsMultipleAnswers = false,
    type = "regular",
    correctOptionId,
    explanation,
    closeDate,
  } = data.data;

  try {
    // Create poll record in database
    const { createPoll, updatePollDeliveryStats } = await import(
      "../../bot/services/pollService"
    );

    const pollRecord = await createPoll({
      createdByUserId: data.adminUserId,
      createdByAlias: data.adminAlias,
      question: pollQuestion,
      options: pollOptions,
      isAnonymous,
      allowsMultipleAnswers,
      pollType: type,
      correctOptionId,
      explanation,
      closeDate,
      jobId: job.id?.toString(),
    });

    logger.info(`Created poll record ${pollRecord.id} for job ${job.id}`);

    // Get all active users
    const users = await getAllUsers();
    const activeUsers = users.filter((u) => u.alias && !u.is_banned);

    let sentCount = 0;
    let failCount = 0;

    // Send initial status message
    const statusMsg = await telegram.sendMessage(
      data.adminChatId,
      `📊 <b>Sending Poll...</b>\n\n` +
        `Question: ${escapeHtml(pollQuestion)}\n` +
        `Options: ${pollOptions.length}\n\n` +
        `This may take a moment. Please wait...`,
      { parse_mode: "HTML" }
    );

    // Import formatter and rate limiter
    const { formatPollMessage, createPollKeyboard } = await import(
      "../../bot/services/pollFormatter"
    );
    const { sendMessageRateLimited } = await import(
      "../../bot/services/rateLimit"
    );

    let lastUpdate = 0;
    const startTime = Date.now();

    // Format poll message (initial state with no votes)
    const pollMessage = formatPollMessage(pollRecord);
    const pollKeyboard = createPollKeyboard(pollRecord.id, pollRecord);

    // Send poll to each active user
    for (const u of activeUsers) {
      try {
        await sendMessageRateLimited(telegram, u.telegram_id, pollMessage, {
          parse_mode: "HTML",
          reply_markup: pollKeyboard.reply_markup,
        });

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
              `📊 <b>Sending Poll...</b>\n\n` +
                `${progressBar}\n\n` +
                `📊 <b>Statistics:</b>\n` +
                `  ✓ Sent: ${sentCount}\n` +
                `  ✗ Failed: ${failCount}`,
              { parse_mode: "HTML" }
            );
          } catch (error) {
            // Ignore edit errors
          }
        }
      } catch (error) {
        failCount++;
        logger.debug(`Failed to send poll to user ${u.id}`, { error });
      }
    }

    // Update poll record with delivery statistics
    await updatePollDeliveryStats(pollRecord.id, sentCount, failCount);

    // Update status with final results
    await telegram.editMessageText(
      data.adminChatId,
      statusMsg.message_id,
      undefined,
      `✅ <b>Poll Delivered!</b>\n\n` +
        `📊 <b>Statistics:</b>\n` +
        `  • Total active users: ${activeUsers.length}\n` +
        `  • Successfully sent: ${sentCount}\n` +
        `  • Failed: ${failCount}\n\n` +
        `Poll ID: <code>${pollRecord.id}</code>`,
      { parse_mode: "HTML" }
    );

    await auditAdminAction(
      data.adminAlias,
      "Poll Sent",
      `"${pollQuestion.substring(0, 50)}${
        pollQuestion.length > 50 ? "..." : ""
      }" with ${pollOptions.length} options (Poll ID: ${pollRecord.id})`
    );

    logger.info(`Poll sent by admin ${data.adminAlias}`, {
      pollId: pollRecord.id,
      sentCount,
      failCount,
      activeUsers: activeUsers.length,
      question: pollQuestion.substring(0, 100),
    });
  } catch (error) {
    logger.error("Error sending poll", { error });

    // Send error message to admin
    try {
      await telegram.sendMessage(
        data.adminChatId,
        "❌ An error occurred while sending the poll.",
        { parse_mode: "HTML" }
      );
    } catch (sendError) {
      logger.error("Failed to send error message to admin", { sendError });
    }

    throw error;
  }
}

/**
 * Process repostPoll operation
 * Reposts an existing poll to all active users with current vote counts
 */
async function processRepostPollOperation(
  job: Job<AdminOpsJobData>
): Promise<void> {
  const data = job.data;
  const telegram = getWorkerBotClient();

  if (!data.data?.pollId) {
    throw new Error("Poll ID is required for repost operation");
  }

  const pollId = data.data.pollId;
  const isManualRepost = data.data.isManualRepost ?? false;

  try {
    // Get poll from database
    const { getPollById, recordPollRepost, canRepostPoll } = await import(
      "../../bot/services/pollService"
    );
    const { getPollResults } = await import("../../bot/services/voteService");

    const poll = await getPollById(pollId);
    if (!poll) {
      throw new Error(`Poll ${pollId} not found`);
    }

    // Validate poll can be reposted
    const validation = await canRepostPoll(pollId);
    if (!validation.allowed) {
      if (data.adminChatId) {
        await telegram.sendMessage(
          data.adminChatId,
          `❌ Cannot repost poll #${pollId}: ${validation.reason}`,
          { parse_mode: "HTML" }
        );
      }
      return;
    }

    // Get all active users
    const users = await getAllUsers();
    const activeUsers = users.filter((u) => u.alias && !u.is_banned);

    let sentCount = 0;
    let failCount = 0;

    // Send status message if manual repost
    let statusMsg;
    if (isManualRepost && data.adminChatId) {
      statusMsg = await telegram.sendMessage(
        data.adminChatId,
        `🔄 <b>Reposting Poll #${pollId}...</b>\n\n` +
          `Question: ${escapeHtml(poll.question)}\n\n` +
          `This may take a moment. Please wait...`,
        { parse_mode: "HTML" }
      );
    }

    // Import formatter and rate limiter
    const { formatPollMessage, createPollKeyboard } = await import(
      "../../bot/services/pollFormatter"
    );
    const { sendMessageRateLimited } = await import(
      "../../bot/services/rateLimit"
    );

    // Get current results
    const results = await getPollResults(pollId);

    let lastUpdate = 0;
    const startTime = Date.now();

    // Format poll message with current votes + repost timestamp
    const repostTimestamp = new Date().toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });

    const pollMessage =
      formatPollMessage(poll, results || undefined) +
      `\n\n🔄 <i>Reposted at ${repostTimestamp}</i>`;

    const pollKeyboard = createPollKeyboard(pollId, poll);

    // Send poll to each active user
    for (const u of activeUsers) {
      try {
        await sendMessageRateLimited(telegram, u.telegram_id, pollMessage, {
          parse_mode: "HTML",
          reply_markup: pollKeyboard.reply_markup,
        });

        sentCount++;

        // Update progress (manual repost only)
        if (
          isManualRepost &&
          statusMsg &&
          shouldUpdateProgress(sentCount, activeUsers.length, lastUpdate)
        ) {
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
              `🔄 <b>Reposting Poll #${pollId}...</b>\n\n` +
                `${progressBar}\n\n` +
                `📊 <b>Statistics:</b>\n` +
                `  ✓ Sent: ${sentCount}\n` +
                `  ✗ Failed: ${failCount}`,
              { parse_mode: "HTML" }
            );
          } catch (error) {
            // Ignore edit errors
          }
        }
      } catch (error) {
        failCount++;
        logger.debug(`Failed to repost poll to user ${u.id}`, { error });
      }
    }

    // Record repost in database
    await recordPollRepost(pollId);

    // Update status with final results (manual repost only)
    if (isManualRepost && statusMsg && data.adminChatId) {
      await telegram.editMessageText(
        data.adminChatId,
        statusMsg.message_id,
        undefined,
        `✅ <b>Poll #${pollId} Reposted!</b>\n\n` +
          `📊 <b>Statistics:</b>\n` +
          `  • Total active users: ${activeUsers.length}\n` +
          `  • Successfully sent: ${sentCount}\n` +
          `  • Failed: ${failCount}\n\n` +
          `Repost count: ${poll.repost_count + 1}/${poll.max_reposts}`,
        { parse_mode: "HTML" }
      );
    }

    const repostType = isManualRepost ? "Manual" : "Auto";
    await auditAdminAction(
      data.adminAlias,
      `${repostType} Poll Repost`,
      `Poll #${pollId} - "${poll.question.substring(0, 50)}${
        poll.question.length > 50 ? "..." : ""
      }" (${poll.repost_count + 1}/${poll.max_reposts})`
    );

    logger.info(
      `${repostType} repost of poll ${pollId} by ${data.adminAlias}`,
      {
        pollId,
        sentCount,
        failCount,
        activeUsers: activeUsers.length,
        repostCount: poll.repost_count + 1,
      }
    );
  } catch (error) {
    logger.error("Error reposting poll", { error, pollId });

    // Send error message to admin
    if (data.adminChatId) {
      try {
        await telegram.sendMessage(
          data.adminChatId,
          `❌ An error occurred while reposting poll #${pollId}.`,
          { parse_mode: "HTML" }
        );
      } catch (sendError) {
        logger.error("Failed to send error message to admin", { sendError });
      }
    }

    throw error;
  }
}
