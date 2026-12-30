// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { Bot } from "grammy";
import { config } from "./config";
import * as dynamicSettings from './dynamicSettings';
import { logger } from "./logger";
import { settingsManager } from "./settingsManager";
import { sendNotificationToStaffPrivateChats } from "./notificationRouting";

let botInstance: Bot | null = null;

/**
 * Get the project root directory (working directory)
 */
const projectRoot = process.cwd();

/**
 * Replace absolute paths with relative paths in a string
 */
function stripAbsolutePaths(str: string): string {
  if (typeof str !== "string") return str;
  return str.replace(new RegExp(projectRoot, "g"), ".");
}

/**
 * Recursively strip absolute paths from an object
 */
function stripAbsolutePathsFromObject(obj: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (typeof value === "string") {
      result[key] = stripAbsolutePaths(value);
    } else if (value && typeof value === "object" && !Array.isArray(value)) {
      result[key] = stripAbsolutePathsFromObject(value as Record<string, unknown>);
    } else {
      result[key] = value;
    }
  }
  return result;
}

/**
 * Set the bot instance for audit logging
 */
export function setAuditBotInstance(bot: Bot): void {
  botInstance = bot;
}

/**
 * Send audit log to admin/mod channel
 */
export async function sendAuditLog(message: string, context?: Record<string, unknown>): Promise<void> {
  try {
    if (!botInstance) {
      logger.warn("Audit log: Bot instance not set, logging to console only");
      logger.info(`AUDIT: ${message}`, context);
      return;
    }

    const now = new Date();
    const timestamp =
      now.toISOString().replace("T", " ").substring(0, 19) + " UTC";

    let auditMessage =
      `🔍 <b>AUDIT LOG</b>\n` +
      `⏰ ${timestamp}\n\n` +
      message;

    if (context && Object.keys(context).length > 0) {
      auditMessage += `\n\n<b>📋 Details</b>`;
      for (const [key, value] of Object.entries(context)) {
        auditMessage += `\n• ${key}: <code>${value}</code>`;
      }
    }

    // Determine routing: admin_group (default), private_topics, or both
    const auditRouting = settingsManager.getTopicsEnabled()
      ? settingsManager.getTopicsAuditRouting()
      : "admin_group";

    // Send to admin group unless routing is private_topics only
    const adminGroupChatId = dynamicSettings.getAdminGroupChatId();
    const auditLogTopicId = dynamicSettings.getAuditLogTopicId();
    if (adminGroupChatId && (auditRouting === "admin_group" || auditRouting === "both")) {
      const sendOptions: { parse_mode: "HTML"; message_thread_id?: number } = { parse_mode: "HTML" };

      // If using a forum/topics group, specify the audit log topic ID
      if (auditLogTopicId) {
        sendOptions.message_thread_id = parseInt(auditLogTopicId, 10);
      }

      const sentMessage = await botInstance.api.sendMessage(
        adminGroupChatId,
        auditMessage,
        sendOptions
      );

      // Track the message for cleanup
      if (auditLogTopicId) {
        const { saveTopicMessage } = await import("../db/index");
        await saveTopicMessage(
          sentMessage.message_id,
          parseInt(adminGroupChatId, 10),
          parseInt(auditLogTopicId, 10),
          "audit"
        );
      }
    }

    logger.info(`AUDIT: ${message}`, context);

    // Send to admin private chats if routing includes private_topics
    if (
      auditRouting === "private_topics" || auditRouting === "both"
    ) {
      sendNotificationToStaffPrivateChats(botInstance.api, auditMessage, { notificationType: "audit" }).catch(
        (err) => {
          logger.error("Failed to send audit log to private chats", {
            error: err,
          });
        }
      );
    }
  } catch (error) {
    logger.error("Failed to send audit log", { error, message, context });
  }
}

/**
 * Log user action to audit channel
 */
export async function auditUserAction(
  alias: string,
  userId: number,
  action: string,
  details?: string
) {
  const message =
    `👤 <b>USER ACTION</b>\n\n` +
    `<b>User:</b> ${alias} <code>(ID: ${userId})</code>\n` +
    `<b>Action:</b> ${action}` +
    (details ? `\n<b>Details:</b> <i>${details}</i>` : "");

  await sendAuditLog(message);
}

/**
 * Log moderation action to audit channel
 */
export async function auditModAction(
  modAlias: string,
  targetAlias: string,
  action: string,
  reason?: string,
  targetUserId?: number
) {
  const now = new Date();
  const timestamp =
    now.toISOString().replace("T", " ").substring(0, 19) + " UTC";

  // Determine action icon based on action type
  const actionIcons: Record<string, string> = {
    warn: "⚠️",
    warned: "⚠️",
    warning: "⚠️",
    kick: "👢",
    kicked: "👢",
    ban: "🔨",
    banned: "🔨",
    unban: "✅",
    unbanned: "✅",
    delete: "🗑️",
    deleted: "🗑️",
    mute: "🔇",
    muted: "🔇",
    unmute: "🔊",
    unmuted: "🔊",
  };

  const actionLower = action.toLowerCase();
  const actionIcon = Object.keys(actionIcons).find(key => actionLower.includes(key))
    ? actionIcons[Object.keys(actionIcons).find(key => actionLower.includes(key))!]
    : "⚖️";

  const message =
    `${actionIcon} <b>MODERATION ACTION</b>\n\n` +
    `<b>👤 Target:</b> <code>${targetAlias}</code>` +
    `${targetUserId ? ` <code>(ID: ${targetUserId})</code>` : ""}\n` +
    `<b>🛡️ Moderator:</b> ${modAlias}\n` +
    `<b>⚖️ Action:</b> ${actionIcon} ${action.toUpperCase()}` +
    `${reason ? `\n<b>📝 Reason:</b> <i>${reason}</i>` : ""}\n` +
    `<b>⏰ Time:</b> ${timestamp}`;

  await sendAuditLog(message);
}

/**
 * Log admin action to audit channel
 */
export async function auditAdminAction(
  adminAlias: string,
  action: string,
  details?: string
) {
  const message =
    `🔧 <b>ADMIN ACTION</b>\n\n` +
    `<b>Admin:</b> ${adminAlias}\n` +
    `<b>Action:</b> ${action}` +
    (details ? `\n<b>Details:</b> <i>${details}</i>` : "");

  await sendAuditLog(message);
}

/**
 * Log system event to audit channel
 */
export async function auditSystemEvent(event: string, details?: string) {
  const message =
    `⚙️ <b>SYSTEM EVENT</b>\n\n` +
    `<b>Event:</b> ${event}` +
    (details ? `\n<b>Details:</b> <i>${details}</i>` : "");

  await sendAuditLog(message);
}

/**
 * Log approval action to audit channel
 */
export async function auditApprovalAction(
  adminAlias: string,
  userId: number,
  action: "approved" | "rejected",
  userAlias?: string,
  userTelegramId?: number
) {
  const icon = action === "approved" ? "✅" : "❌";
  const actionText = action === "approved" ? "APPROVED" : "REJECTED";
  const now = new Date();
  const timestamp =
    now.toISOString().replace("T", " ").substring(0, 19) + " UTC";

  let message =
    `${icon} <b>USER ${actionText}</b>\n\n` +
    `<b>User:</b> ${userAlias || "Not set"} <code>(ID: ${userId})</code>\n` +
    `<b>Telegram ID:</b> <code>${userTelegramId || "Unknown"}</code>\n` +
    `<b>Admin:</b> ${adminAlias}\n` +
    `<b>Time:</b> ${timestamp}\n\n`;

  if (action === "approved") {
    message += `<i>✓ User can now participate in lobby</i>`;
  } else {
    message += `<i>✗ User remains blocked from lobby</i>`;
  }

  await sendAuditLog(message);
}

/**
 * Send operational bot log to admin group (bot log topic)
 * This is separate from audit logs - used for bot operations, cron jobs, stats, etc.
 */
export async function sendBotLog(message: string, context?: Record<string, unknown>) {
  try {
    if (!botInstance) {
      logger.warn("Bot log: Bot instance not set, logging to console only");
      logger.info(`BOT_LOG: ${message}`, context);
      return;
    }

    const now = new Date();
    const timestamp =
      now.toISOString().replace("T", " ").substring(0, 19) + " UTC";

    // Strip absolute paths from message
    const cleanedMessage = stripAbsolutePaths(message);

    let logMessage =
      `🤖 <b>BOT LOG</b>\n` +
      `⏰ ${timestamp}\n\n` +
      cleanedMessage;

    if (context && Object.keys(context).length > 0) {
      // Strip absolute paths from context
      const cleanedContext = stripAbsolutePathsFromObject(context);
      logMessage += `\n\n<b>📋 Details</b>`;
      for (const [key, value] of Object.entries(cleanedContext)) {
        logMessage += `\n• ${key}: <code>${value}</code>`;
      }
    }

    // Determine routing: admin_group (default), private_topics, or both
    const botlogRouting = settingsManager.getTopicsEnabled()
      ? settingsManager.getTopicsBotlogRouting()
      : "admin_group";

    // Send to admin group unless routing is private_topics only
    const adminGroupChatId = dynamicSettings.getAdminGroupChatId();
    const botLogTopicId = dynamicSettings.getBotLogTopicId();
    if (adminGroupChatId && botLogTopicId && (botlogRouting === "admin_group" || botlogRouting === "both")) {
      const sendOptions: { parse_mode: "HTML"; message_thread_id: number } = {
        parse_mode: "HTML",
        message_thread_id: parseInt(botLogTopicId, 10),
      };

      const sentMessage = await botInstance.api.sendMessage(
        adminGroupChatId,
        logMessage,
        sendOptions
      );

      // Track the message for cleanup
      const { saveTopicMessage } = await import("../db/index");
      await saveTopicMessage(
        sentMessage.message_id,
        parseInt(adminGroupChatId, 10),
        parseInt(botLogTopicId, 10),
        "bot_log"
      );
    }

    logger.info(`BOT_LOG: ${message}`, context);

    // Send to staff private chats if routing includes private_topics
    if (botlogRouting === "private_topics" || botlogRouting === "both") {
      sendNotificationToStaffPrivateChats(botInstance.api, logMessage, { notificationType: "botlog" }).catch(
        (err) => {
          logger.error("Failed to send bot log to private chats", {
            error: err,
          });
        }
      );
    }
  } catch (error) {
    logger.error("Failed to send bot log", { error, message, context });
  }
}

/**
 * Log bot startup
 */
export async function logBotStartup(version?: string) {
  const message =
    `🚀 <b>BOT STARTED</b>\n\n` +
    `<b>Status:</b> ✅ Online and Ready\n` +
    (version ? `<b>Version:</b> <code>${version}</code>\n` : "") +
    `<b>Environment:</b> <code>${config.nodeEnv}</code>\n` +
    `<b>Lobby:</b> ${dynamicSettings.getLobbyName()}`;

  await sendBotLog(message);
}

/**
 * Log bot shutdown
 */
export async function logBotShutdown(reason?: string) {
  const message =
    `🔄 <b>BOT RESTARTING</b>\n\n` +
    `<b>Reason:</b> <i>${reason || "Normal shutdown"}</i>`;

  await sendBotLog(message);
}

/**
 * Log scheduled job execution
 */
export async function logScheduledJob(
  jobName: string,
  status: "started" | "completed" | "failed",
  details?: string
) {
  const icons = {
    started: "▶️",
    completed: "✅",
    failed: "❌",
  };

  const statusText = {
    started: "Started",
    completed: "Completed Successfully",
    failed: "Failed",
  };

  const message =
    `⏱️ <b>SCHEDULED JOB</b>\n\n` +
    `<b>Job:</b> ${jobName}\n` +
    `<b>Status:</b> ${icons[status]} ${statusText[status]}` +
    (details ? `\n<b>Details:</b> <i>${details}</i>` : "");

  await sendBotLog(message);
}

/**
 * Log quota enforcement results
 */
export async function logQuotaEnforcement(
  deletedCount: number,
  weeklyFailures?: Array<{ alias: string | null; id: number; telegram_id: number }>,
  initialFailures?: Array<{ alias: string | null; id: number; telegram_id: number }>,
  incompleteCount?: number
) {
  let message =
    `⏰ <b>QUOTA ENFORCEMENT</b>\n\n` +
    `<b>Status:</b> ✅ Completed\n` +
    `<b>Users Removed:</b> ${deletedCount}`;

  // Add breakdown if there are any deletions
  if (deletedCount > 0) {
    message += `\n\n<b>📊 Breakdown:</b>`;

    if (weeklyFailures && weeklyFailures.length > 0) {
      message += `\n• <b>Weekly Quota Failures:</b> ${weeklyFailures.length}`;
      weeklyFailures.forEach((user) => {
        message += `\n  └ ${user.alias || 'Unknown'} <code>(ID: ${user.telegram_id})</code>`;
      });
    }

    if (initialFailures && initialFailures.length > 0) {
      message += `\n• <b>Initial Quota Failures:</b> ${initialFailures.length}`;
      initialFailures.forEach((user) => {
        message += `\n  └ ${user.alias || 'Unknown'} <code>(ID: ${user.telegram_id})</code>`;
      });
    }

    if (incompleteCount && incompleteCount > 0) {
      message += `\n• <b>Incomplete Users:</b> ${incompleteCount} (never started approval)`;
    }
  } else {
    message += `\n\n<i>No users removed - all active users met their quotas.</i>`;
  }

  await sendBotLog(message);
}

/**
 * Log critical errors to bot log topic
 */
export async function logCriticalError(errorMessage: string, context?: Record<string, unknown>) {
  // Strip absolute paths from error message
  const cleanedErrorMessage = stripAbsolutePaths(errorMessage);

  const message =
    `🚨 <b>CRITICAL ERROR</b>\n\n` +
    `<i>${cleanedErrorMessage}</i>`;

  await sendBotLog(message, context);
}

/**
 * Send purchase log to admin group (purchase topic)
 * Used for tracking archive purchases and transactions
 */
export async function sendPurchaseLog(message: string, context?: Record<string, unknown>) {
  try {
    if (!botInstance) {
      logger.warn("Purchase log: Bot instance not set, logging to console only");
      logger.info(`PURCHASE_LOG: ${message}`, context);
      return;
    }

    const purchaseTopicId = dynamicSettings.getPurchaseTopicId();

    // Only send to Telegram if purchase_topic_id is configured
    if (!purchaseTopicId) {
      logger.debug(
        "Purchase topic not configured, skipping Telegram notification"
      );
      logger.info(`PURCHASE_LOG: ${message}`, context);
      return;
    }

    const now = new Date();
    const timestamp =
      now.toISOString().replace("T", " ").substring(0, 19) + " UTC";

    let logMessage =
      `💰 <b>PURCHASE LOG</b>\n` +
      `⏰ ${timestamp}\n\n` +
      message;

    if (context && Object.keys(context).length > 0) {
      logMessage += `\n\n<b>📋 Details</b>`;
      for (const [key, value] of Object.entries(context)) {
        logMessage += `\n• ${key}: <code>${value}</code>`;
      }
    }

    const sendOptions: { parse_mode: "HTML"; message_thread_id: number } = {
      parse_mode: "HTML",
      message_thread_id: parseInt(purchaseTopicId, 10),
    };

    const adminGroupChatId = dynamicSettings.getAdminGroupChatId();
    if (adminGroupChatId) {
      const sentMessage = await botInstance.api.sendMessage(
        adminGroupChatId,
        logMessage,
        sendOptions
      );

      // Track the message for cleanup
      const { saveTopicMessage } = await import("../db/index");
      await saveTopicMessage(
        sentMessage.message_id,
        parseInt(adminGroupChatId, 10),
        parseInt(purchaseTopicId, 10),
        "purchase_log"
      );
    }

    logger.info(`PURCHASE_LOG: ${message}`, context);
  } catch (error) {
    logger.error("Failed to send purchase log", { error, message, context });
  }
}

/**
 * Log when an invoice is created and sent
 */
export async function logPurchaseInvoice(
  userAlias: string,
  userId: number,
  purchaseType: string,
  totalStars: number,
  fileCounts?: Record<string, number>
) {
  let message =
    `📄 <b>INVOICE CREATED</b>\n\n` +
    `<b>User:</b> ${userAlias} <code>(ID: ${userId})</code>\n` +
    `<b>Type:</b> ${purchaseType}\n` +
    `<b>Amount:</b> ${totalStars} ⭐`;

  if (fileCounts && Object.keys(fileCounts).length > 0) {
    message += `\n\n<b>📦 Files:</b>`;
    for (const [type, count] of Object.entries(fileCounts)) {
      message += `\n• ${type}: ${count}`;
    }
  }

  await sendPurchaseLog(message);
}

/**
 * Log when a payment is successfully completed
 */
export async function logPurchaseComplete(
  userAlias: string,
  userId: number,
  purchaseType: string,
  totalStars: number,
  chargeId: string,
  filesDelivered: number,
  failedFiles: number
) {
  const message =
    `✅ <b>PURCHASE COMPLETED</b>\n\n` +
    `<b>User:</b> ${userAlias} <code>(ID: ${userId})</code>\n` +
    `<b>Type:</b> ${purchaseType}\n` +
    `<b>Amount:</b> ${totalStars} ⭐\n` +
    `<b>Charge ID:</b> <code>${chargeId}</code>\n\n` +
    `<b>📦 Delivery:</b>\n` +
    `• Successful: ${filesDelivered}\n` +
    `• Failed: ${failedFiles}`;

  await sendPurchaseLog(message);
}

/**
 * Log when a payment fails or is rejected
 */
export async function logPurchaseFailure(
  userAlias: string,
  userId: number,
  purchaseType: string,
  reason: string
) {
  const message =
    `❌ <b>PURCHASE FAILED</b>\n\n` +
    `<b>User:</b> ${userAlias} <code>(ID: ${userId})</code>\n` +
    `<b>Type:</b> ${purchaseType}\n` +
    `<b>Reason:</b> <i>${reason}</i>`;

  await sendPurchaseLog(message);
}

/**
 * Log when vouchers are generated
 */
export async function logVoucherGenerated(
  adminAlias: string,
  adminId: number,
  count: number,
  expiresInDays: number | undefined,
  codes: string[]
) {
  let message =
    `🎟️ <b>VOUCHERS GENERATED</b>\n\n` +
    `<b>Admin:</b> ${adminAlias} <code>(ID: ${adminId})</code>\n` +
    `<b>Count:</b> ${count}\n` +
    `<b>Expires:</b> ${expiresInDays ? `${expiresInDays} day${expiresInDays > 1 ? "s" : ""}` : "Never"}\n\n` +
    `<b>Codes:</b>`;

  for (const code of codes) {
    message += `\n<code>${code}</code>`;
  }

  await sendPurchaseLog(message);
}

/**
 * Log when a voucher is redeemed
 */
export async function logVoucherRedeemed(
  userAlias: string,
  userId: number,
  voucherCode: string,
  purchaseType: string,
  filesDelivered: number
) {
  const message =
    `✅ <b>VOUCHER REDEEMED</b>\n\n` +
    `<b>User:</b> ${userAlias} <code>(ID: ${userId})</code>\n` +
    `<b>Code:</b> <code>${voucherCode}</code>\n` +
    `<b>Type:</b> ${purchaseType}\n` +
    `<b>Files Delivered:</b> ${filesDelivered}`;

  await sendPurchaseLog(message);
}

/**
 * Log when a voucher is revoked
 */
export async function logVoucherRevoked(
  adminAlias: string,
  adminId: number,
  voucherCode: string
) {
  const message =
    `❌ <b>VOUCHER REVOKED</b>\n\n` +
    `<b>Admin:</b> ${adminAlias} <code>(ID: ${adminId})</code>\n` +
    `<b>Code:</b> <code>${voucherCode}</code>`;

  await sendPurchaseLog(message);
}
