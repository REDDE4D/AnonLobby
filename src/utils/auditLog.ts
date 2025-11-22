import { Telegraf } from "telegraf";
import { config } from "./config";
import { logger } from "./logger";

let botInstance: Telegraf | null = null;

/**
 * Set the bot instance for audit logging
 */
export function setAuditBotInstance(bot: Telegraf): void {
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
    let auditMessage = `🔍 <b>Audit Log</b>\n`;
    auditMessage += `📅 ${timestamp}\n\n`;
    auditMessage += message;

    if (context && Object.keys(context).length > 0) {
      auditMessage += `\n\n<b>Details:</b>\n`;
      for (const [key, value] of Object.entries(context)) {
        auditMessage += `• ${key}: <code>${value}</code>\n`;
      }
    }

    const sendOptions: { parse_mode: "HTML"; message_thread_id?: number } = { parse_mode: "HTML" };

    // If using a forum/topics group, specify the audit log topic ID
    if (config.auditLogTopicId) {
      sendOptions.message_thread_id = config.auditLogTopicId;
    }

    const sentMessage = await botInstance.telegram.sendMessage(
      config.adminGroupChatId,
      auditMessage,
      sendOptions
    );

    // Track the message for cleanup
    if (config.auditLogTopicId) {
      const { saveTopicMessage } = await import("../db/index");
      await saveTopicMessage(
        sentMessage.message_id,
        parseInt(config.adminGroupChatId, 10),
        config.auditLogTopicId,
        "audit"
      );
    }

    logger.info(`AUDIT: ${message}`, context);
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
    `👤 <b>User Action</b>\n` +
    `User: <b>${alias}</b> (ID: ${userId})\n` +
    `Action: ${action}` +
    (details ? `\nDetails: ${details}` : "");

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
    `╔═══════════════════════════════╗\n` +
    `   ${actionIcon} <b>MODERATION ACTION</b> ${actionIcon}\n` +
    `╚═══════════════════════════════╝\n\n` +
    `┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓\n` +
    `┃ <b>👤 TARGET USER</b>\n` +
    `┣━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┫\n` +
    `┃ <b>Alias:</b> <code>${targetAlias}</code>\n` +
    `${targetUserId ? `┃ <b>User ID:</b> <code>${targetUserId}</code>\n` : ""}` +
    `┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛\n\n` +
    `┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓\n` +
    `┃ <b>🛡️ MODERATOR</b>\n` +
    `┣━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┫\n` +
    `┃ <b>${modAlias}</b>\n` +
    `┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛\n\n` +
    `┏━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┓\n` +
    `┃ <b>📋 ACTION DETAILS</b>\n` +
    `┣━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┫\n` +
    `┃ <b>Type:</b> ${actionIcon} <b>${action.toUpperCase()}</b>\n` +
    `${reason ? `┃ <b>Reason:</b> <i>${reason}</i>\n` : ""}` +
    `┃ <b>Time:</b> ${timestamp}\n` +
    `┗━━━━━━━━━━━━━━━━━━━━━━━━━━━━━┛`;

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
    `🔧 <b>Admin Action</b>\n` +
    `Admin: <b>${adminAlias}</b>\n` +
    `Action: ${action}` +
    (details ? `\nDetails: ${details}` : "");

  await sendAuditLog(message);
}

/**
 * Log system event to audit channel
 */
export async function auditSystemEvent(event: string, details?: string) {
  const message =
    `⚙️ <b>System Event</b>\n` +
    `Event: ${event}` +
    (details ? `\nDetails: ${details}` : "");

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
    `${icon} <b>User ${actionText}</b>\n` +
    `${"═".repeat(30)}\n\n` +
    `<b>👤 User Details:</b>\n` +
    `├ Alias: <code>${userAlias || "Not set"}</code>\n` +
    `├ User ID: <code>${userId}</code>\n` +
    `└ Telegram ID: <code>${userTelegramId || "Unknown"}</code>\n\n` +
    `<b>⚖️ Action Details:</b>\n` +
    `├ Decision: <b>${actionText}</b>\n` +
    `├ Admin: <b>${adminAlias}</b>\n` +
    `└ Time: ${timestamp}\n\n`;

  if (action === "approved") {
    message += `<i>✓ User can now participate in the lobby</i>`;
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

    // Only send to Telegram if BOT_LOG_TOPIC_ID is configured
    if (!config.botLogTopicId) {
      logger.debug(
        "Bot log topic not configured, skipping Telegram notification"
      );
      logger.info(`BOT_LOG: ${message}`, context);
      return;
    }

    const now = new Date();
    const timestamp =
      now.toISOString().replace("T", " ").substring(0, 19) + " UTC";
    let logMessage = `🤖 <b>Bot Operational Log</b>\n`;
    logMessage += `📅 ${timestamp}\n\n`;
    logMessage += message;

    if (context && Object.keys(context).length > 0) {
      logMessage += `\n\n<b>Details:</b>\n`;
      for (const [key, value] of Object.entries(context)) {
        logMessage += `• ${key}: <code>${value}</code>\n`;
      }
    }

    const sendOptions: { parse_mode: "HTML"; message_thread_id: number } = {
      parse_mode: "HTML",
      message_thread_id: config.botLogTopicId,
    };

    const sentMessage = await botInstance.telegram.sendMessage(
      config.adminGroupChatId,
      logMessage,
      sendOptions
    );

    // Track the message for cleanup
    if (config.botLogTopicId) {
      const { saveTopicMessage } = await import("../db/index");
      await saveTopicMessage(
        sentMessage.message_id,
        parseInt(config.adminGroupChatId, 10),
        config.botLogTopicId,
        "bot_log"
      );
    }

    logger.info(`BOT_LOG: ${message}`, context);
  } catch (error) {
    logger.error("Failed to send bot log", { error, message, context });
  }
}

/**
 * Log bot startup
 */
export async function logBotStartup(version?: string) {
  const message =
    `🚀 <b>Bot Started Successfully</b>\n` +
    `Status: ✅ Online and Ready\n` +
    (version ? `Version: ${version}\n` : "") +
    `Environment: ${config.nodeEnv}`;

  await sendBotLog(message);
}

/**
 * Log bot shutdown
 */
export async function logBotShutdown(reason?: string) {
  const message =
    `🔄 <b>Bot Restarting</b>\n` +
    (reason ? `Reason: ${reason}` : "Reason: Normal shutdown");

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
    `${icons[status]} <b>Scheduled Job: ${jobName}</b>\n` +
    `Status: ${statusText[status]}` +
    (details ? `\n${details}` : "");

  await sendBotLog(message);
}

/**
 * Log quota enforcement results
 */
export async function logQuotaEnforcement(
  deletedCount: number,
  details?: string
) {
  const message =
    `⏰ <b>Quota Enforcement Completed</b>\n` +
    `Inactive users removed: ${deletedCount}` +
    (details ? `\n${details}` : "");

  await sendBotLog(message);
}

/**
 * Log critical errors to bot log topic
 */
export async function logCriticalError(errorMessage: string, context?: Record<string, unknown>) {
  const message = `🚨 <b>Critical Error</b>\n\n` + errorMessage;

  await sendBotLog(message, context);
}
