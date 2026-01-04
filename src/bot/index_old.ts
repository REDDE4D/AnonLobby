import { Telegraf } from "telegraf";
import cron from "node-cron";
import { config } from "../utils/config";
import { settingsManager } from "../utils/settingsManager";
import { logger } from "../utils/logger";
import { isBlockedByUserError } from "../utils/telegram";
import { delay } from "../utils/time";
import {
  setAuditBotInstance,
  auditSystemEvent,
  logBotStartup,
  logBotShutdown,
  logScheduledJob,
  logQuotaEnforcement,
  logCriticalError,
} from "../utils/auditLog";
import {
  closePool,
  startPoolMonitoring,
  stopPoolMonitoring,
  testConnection,
} from "../db";
import {
  startHealthCheckServer,
  stopHealthCheckServer,
  setHealthCheckBot,
} from "../utils/healthCheck";
import { startBullBoard, stopBullBoard } from "../queue/bullBoard";

// Middleware
import {
  authMiddleware,
  checkBannedMiddleware,
  requireAliasMiddleware,
  privateOnlyMiddleware,
  BotContext,
} from "./middleware/auth";
import { relayMiddleware } from "./middleware/relay";

// Handlers
import { commandsHandler } from "./handlers/commands";
import { moderationHandler } from "./handlers/moderation";
import { callbacksHandler } from "./handlers/callbacks";
import { paymentHandlers } from "./handlers/paymentHandlers";
import { settingsTextHandler } from "./handlers/settingsTextHandler";
import { deletedMessageImageHandler } from "./handlers/deletedMessageImageHandler";
import { moderationTextHandler } from "./handlers/textInput";
import { introductionHandler } from "./handlers/introductionHandler";
import { pollCreationTextHandler } from "./handlers/pollCreationTextHandler";
import { ticketTextHandler } from "./handlers/ticketTextHandler";
import { handleAdminTicketReply } from "./middleware/ticketReplyDetector";
import { setTicketBotInstance } from "./services/ticketService";
import { reactionHandler } from "./handlers/reactionHandler";

// Services
import {
  getUsersFailingWeeklyQuota,
  getUsersFailingInitialQuota,
  resetWeeklyQuota,
  needsWeeklyReset,
} from "./services/quotaService";
import { deleteUser } from "./services/user";
import { User } from "../types/database";

// Timing constants for cron jobs
const QUOTA_ENFORCEMENT_DELAY_MS = 100; // Delay between user deletions to prevent rate limiting

/**
 * Create and configure the bot
 */
function createBot() {
  const bot = new Telegraf<BotContext>(config.botToken, {
    handlerTimeout: 480000, // 8 minutes timeout for self-hosted Bot API (allows time for media downloads/uploads)
    telegram: {
      apiRoot: config.telegramApiRoot,
    },
  });

  // ============================================================================
  // MIDDLEWARE CHAIN ORDER - CRITICAL FOR COMMAND PRIORITIZATION
  // ============================================================================
  // The order below ensures commands and callbacks are ALWAYS processed before
  // message relaying. This keeps the bot responsive to admin commands even during
  // high message volume or relay processing delays.
  //
  // Key principle: Commands/callbacks are terminal (don't call next()), so they
  // prevent reaching the relay middleware. Relay is intentionally placed LAST.
  // ============================================================================

  // Global middleware (authentication & access control)
  bot.use(privateOnlyMiddleware);
  bot.use(authMiddleware);
  bot.use(checkBannedMiddleware);

  // Commands (general users) - no role restrictions
  // PRIORITY: These run BEFORE relay, ensuring instant command response
  bot.use(commandsHandler.middleware());

  // Moderation commands (with role checks applied within the handler)
  // PRIORITY: Admin/mod commands processed BEFORE relay for instant response
  // IMPORTANT: Must be before requireAliasMiddleware so admins can use commands without alias
  bot.use(moderationHandler.middleware());

  // Callback handlers (button presses)
  // PRIORITY: All button callbacks processed BEFORE relay for instant feedback
  bot.use(callbacksHandler.middleware());

  // CRITICAL FIX: Register pre_checkout_query handler DIRECTLY on bot
  // There appears to be an issue with Telegraf Composer not receiving these updates
  bot.on("pre_checkout_query", async (ctx) => {
    logger.info("🔍 DIRECT HANDLER: pre_checkout_query received!", {
      updateId: ctx.update.update_id,
    });

    const query = ctx.preCheckoutQuery;
    const user = ctx.dbUser!;

    logger.info(`Pre-checkout query received from user ${user?.alias || "unknown"}`, {
      userId: user?.id,
      queryId: query.id,
      currency: query.currency,
      totalAmount: query.total_amount,
    });

    try {
      // Validate user state before processing payment
      if (!user) {
        logger.error("User not found for pre-checkout query");
        await ctx.answerPreCheckoutQuery(false, "User not found. Please /start the bot.");
        return;
      }

      if (!user.alias) {
        logger.warn("User attempted purchase without alias", { userId: user.id });
        await ctx.answerPreCheckoutQuery(false, "Please complete onboarding by setting an alias first.");
        return;
      }

      if (user.is_banned) {
        logger.warn("Banned user attempted purchase", { userId: user.id, alias: user.alias });
        await ctx.answerPreCheckoutQuery(false, "Banned users cannot make purchases.");
        return;
      }

      const payload = JSON.parse(query.invoice_payload);

      if (!payload.userId || !payload.purchaseType || !payload.timestamp) {
        logger.error("Invalid invoice payload", { payload, userId: user?.id });
        await ctx.answerPreCheckoutQuery(false, "Invalid payment data");
        return;
      }

      if (payload.userId !== user?.id) {
        logger.error("User ID mismatch in invoice payload", {
          payloadUserId: payload.userId,
          actualUserId: user?.id,
        });
        await ctx.answerPreCheckoutQuery(false, "Payment verification failed");
        return;
      }

      const invoiceAge = Date.now() - payload.timestamp;
      const MAX_INVOICE_AGE_MS = 60 * 60 * 1000;

      if (invoiceAge > MAX_INVOICE_AGE_MS) {
        logger.warn("Invoice expired", {
          userId: user?.id,
          invoiceAge,
          timestamp: payload.timestamp,
        });
        await ctx.answerPreCheckoutQuery(
          false,
          "Invoice expired. Please create a new purchase."
        );
        return;
      }

      await ctx.answerPreCheckoutQuery(true);

      logger.info(`Pre-checkout approved for user ${user?.alias}`, {
        userId: user?.id,
        queryId: query.id,
      });
    } catch (error) {
      logger.error("Error in pre-checkout handler", {
        error,
        userId: user?.id,
        queryId: query.id,
      });
      await ctx.answerPreCheckoutQuery(
        false,
        "Payment verification failed. Please try again."
      );
    }
  });

  // Payment handlers (Telegram Stars payments for archive purchases)
  // Note: pre_checkout_query is now handled above directly
  bot.use(paymentHandlers.middleware());

  // Settings photo handler (for admin setting edits via photo upload)
  // PRIORITY: Admin settings processed BEFORE relay to prevent accidental message relay
  bot.use(deletedMessageImageHandler.middleware());

  // Settings text handler (for admin setting edits via text input)
  // PRIORITY: Admin settings processed BEFORE relay to prevent accidental message relay
  bot.use(settingsTextHandler.middleware());

  // Moderation text handler (for moderation action reasons via text input)
  // PRIORITY: Mod actions processed BEFORE relay to prevent accidental message relay
  bot.use(moderationTextHandler.middleware());

  // Introduction handler (for text introduction submissions)
  // PRIORITY: Text intro capture processed BEFORE relay
  // Position ensures text introductions are captured before relay processing
  bot.use(introductionHandler.middleware());

  // Poll creation text handler (for poll builder text input)
  // PRIORITY: Poll creation input processed BEFORE relay to prevent accidental message relay
  bot.use(pollCreationTextHandler.middleware());

  // Ticket text handler (for support ticket message relay)
  // PRIORITY: Ticket messages processed BEFORE lobby relay to route to correct topic
  bot.use(ticketTextHandler.middleware());

  // Admin ticket reply detector (for admin replies in ticket topics)
  // Detects admin messages in ticket forum topics and relays them to users
  bot.on("message", handleAdminTicketReply);

  // Reaction handler (for message reactions)
  // PRIORITY: Process reactions before relay to capture emoji reactions on relayed messages
  bot.use(reactionHandler.middleware());

  // Relay middleware (for regular messages - requires alias)
  // LAST IN CHAIN: Only reached if no command/callback/special handler matched
  // This ensures message relaying never blocks command processing
  bot.use(requireAliasMiddleware);
  bot.use(relayMiddleware);

  // Error handling
  bot.catch(async (err, ctx) => {
    // Handle "user blocked the bot" errors silently
    if (isBlockedByUserError(err)) {
      logger.info("User has blocked the bot", {
        userId: ctx.from?.id,
        username: ctx.from?.username,
        chatId: ctx.chat?.id,
      });
      return; // Don't log as critical error or try to send message
    }

    // Log other errors
    logger.error("Bot error", { error: err, ctx });

    // Log critical errors to botlog topic
    const errorMessage = err instanceof Error ? err.message : String(err);
    const errorContext = {
      userId: ctx.from?.id,
      username: ctx.from?.username,
      chatId: ctx.chat?.id,
      messageType: ctx.message
        ? "message"
        : ctx.callbackQuery
        ? "callback"
        : "unknown",
      error: errorMessage,
      stack: err instanceof Error ? err.stack : undefined,
    };

    await logCriticalError(
      `Unhandled bot error: ${errorMessage}`,
      errorContext
    ).catch((logErr) => {
      logger.error("Failed to log error to botlog", { logErr });
    });

    // Try to send error message to user (if they haven't blocked the bot)
    try {
      await ctx.reply("❌ An error occurred. Please try again later.");
    } catch (replyError) {
      // Silently fail if we can't send the error message
      if (!isBlockedByUserError(replyError)) {
        logger.error("Failed to send error message to user", { replyError });
      }
    }
  });

  return bot;
}

/**
 * Mutex flags to prevent concurrent cron job execution
 * Prevents data corruption and resource exhaustion from overlapping jobs
 */
let quotaEnforcementRunning = false;
let weeklyResetRunning = false;
let topicCleanupRunning = false;
let pollMaintenanceRunning = false;

/**
 * Timestamps for cron job start times (for stuck detection)
 * If a job hasn't completed in MAX_JOB_DURATION_MS, force reset the flag
 */
let quotaEnforcementStartTime = 0;
let weeklyResetStartTime = 0;
let topicCleanupStartTime = 0;
let pollMaintenanceStartTime = 0;

/**
 * Maximum duration for cron jobs before considering them stuck (2 hours)
 */
const MAX_JOB_DURATION_MS = 2 * 60 * 60 * 1000;

/**
 * Check and reset stuck cron job flags
 * Prevents permanent deadlock if a job crashes without clearing its flag
 */
function checkStuckJobs(): void {
  const now = Date.now();

  if (quotaEnforcementRunning && quotaEnforcementStartTime > 0) {
    if (now - quotaEnforcementStartTime > MAX_JOB_DURATION_MS) {
      logger.error("⚠️ STUCK JOB DETECTED: Remove Inactive Users job is stuck", {
        duration: Math.round((now - quotaEnforcementStartTime) / 1000 / 60) + " minutes",
        action: "Force resetting flag to allow next run",
      });
      quotaEnforcementRunning = false;
      quotaEnforcementStartTime = 0;
    }
  }

  if (weeklyResetRunning && weeklyResetStartTime > 0) {
    if (now - weeklyResetStartTime > MAX_JOB_DURATION_MS) {
      logger.error("⚠️ STUCK JOB DETECTED: Weekly Activity Reset job is stuck", {
        duration: Math.round((now - weeklyResetStartTime) / 1000 / 60) + " minutes",
        action: "Force resetting flag to allow next run",
      });
      weeklyResetRunning = false;
      weeklyResetStartTime = 0;
    }
  }

  if (topicCleanupRunning && topicCleanupStartTime > 0) {
    if (now - topicCleanupStartTime > MAX_JOB_DURATION_MS) {
      logger.error("⚠️ STUCK JOB DETECTED: Database Maintenance job is stuck", {
        duration: Math.round((now - topicCleanupStartTime) / 1000 / 60) + " minutes",
        action: "Force resetting flag to allow next run",
      });
      topicCleanupRunning = false;
      topicCleanupStartTime = 0;
    }
  }

  if (pollMaintenanceRunning && pollMaintenanceStartTime > 0) {
    if (now - pollMaintenanceStartTime > MAX_JOB_DURATION_MS) {
      logger.error("⚠️ STUCK JOB DETECTED: Poll Maintenance job is stuck", {
        duration: Math.round((now - pollMaintenanceStartTime) / 1000 / 60) + " minutes",
        action: "Force resetting flag to allow next run",
      });
      pollMaintenanceRunning = false;
      pollMaintenanceStartTime = 0;
    }
  }
}

// Check for stuck jobs every 30 minutes
setInterval(checkStuckJobs, 30 * 60 * 1000);

/**
 * Setup scheduled quota enforcement
 */
function setupQuotaEnforcement() {
  // Run daily at midnight
  cron.schedule("0 0 * * *", async () => {
    // Check if quota enforcement is enabled
    if (!settingsManager.getQuotaEnforcementEnabled()) {
      logger.info("⏭️ Quota enforcement is disabled, skipping user removal");
      await logScheduledJob(
        "🧹 Remove Inactive Users (Daily Activity Check)",
        "completed",
        "Quota enforcement is disabled - no users removed"
      );
      return;
    }

    // Prevent concurrent execution
    if (quotaEnforcementRunning) {
      logger.warn("⚠️ Remove Inactive Users job already running, skipping this execution to prevent conflicts");
      return;
    }

    quotaEnforcementRunning = true;
    quotaEnforcementStartTime = Date.now();
    const startTime = quotaEnforcementStartTime;

    logger.info("Running Remove Inactive Users job (daily activity check)");
    await logScheduledJob("🧹 Remove Inactive Users (Daily Activity Check)", "started");

    try {
      // Check weekly quota failures
      const weeklyFailures = await getUsersFailingWeeklyQuota();
      const failedWeeklyDeletes: typeof weeklyFailures = [];

      for (const user of weeklyFailures) {
        try {
          await deleteUser(user.id);
          logger.info(`Deleted user ${user.alias} for failing weekly quota`);
          // Add delay to prevent rate limiting
          await delay(QUOTA_ENFORCEMENT_DELAY_MS);
        } catch (error) {
          logger.error(`Error deleting user ${user.id}`, { error });
          failedWeeklyDeletes.push(user); // Track failed deletions
          await logCriticalError(
            `Failed to delete user ${user.alias} (ID: ${user.id}) for weekly quota failure`,
            { error: error instanceof Error ? error.message : String(error) }
          ).catch(() => {});
        }
      }

      // Retry failed deletions once after a delay (database might have recovered)
      if (failedWeeklyDeletes.length > 0) {
        logger.warn(
          `Retrying ${failedWeeklyDeletes.length} failed weekly quota deletions after delay`
        );
        await delay(5000); // Wait 5 seconds for database to recover

        for (const user of failedWeeklyDeletes) {
          try {
            await deleteUser(user.id);
            logger.info(
              `[RETRY] Successfully deleted user ${user.alias} for failing weekly quota`
            );
            await delay(QUOTA_ENFORCEMENT_DELAY_MS);
          } catch (error) {
            logger.error(
              `[RETRY] Still failed to delete user ${user.id} after retry`,
              { error }
            );
            // Don't log to botlog again, already logged above
          }
        }
      }

      // Check initial quota failures
      const initialFailures = await getUsersFailingInitialQuota();
      const failedInitialDeletes: typeof initialFailures = [];

      for (const user of initialFailures) {
        try {
          await deleteUser(user.id);
          logger.info(`Deleted user ${user.alias} for failing initial quota`);
          // Add delay to prevent rate limiting
          await delay(QUOTA_ENFORCEMENT_DELAY_MS);
        } catch (error) {
          logger.error(`Error deleting user ${user.id}`, { error });
          failedInitialDeletes.push(user); // Track failed deletions
          await logCriticalError(
            `Failed to delete user ${user.alias} (ID: ${user.id}) for initial quota failure`,
            { error: error instanceof Error ? error.message : String(error) }
          ).catch(() => {});
        }
      }

      // Retry failed deletions once after a delay
      if (failedInitialDeletes.length > 0) {
        logger.warn(
          `Retrying ${failedInitialDeletes.length} failed initial quota deletions after delay`
        );
        await delay(5000); // Wait 5 seconds for database to recover

        for (const user of failedInitialDeletes) {
          try {
            await deleteUser(user.id);
            logger.info(
              `[RETRY] Successfully deleted user ${user.alias} for failing initial quota`
            );
            await delay(QUOTA_ENFORCEMENT_DELAY_MS);
          } catch (error) {
            logger.error(
              `[RETRY] Still failed to delete user ${user.id} after retry`,
              { error }
            );
            // Don't log to botlog again, already logged above
          }
        }
      }

      // Remove incomplete users (null alias AND null joined_at)
      const { query } = await import("../db");
      const incompleteResult = await query(
        `DELETE FROM users
         WHERE alias IS NULL
         AND joined_at IS NULL
         RETURNING id, telegram_id`
      );
      const incompleteDeleted = incompleteResult.rowCount || 0;

      if (incompleteDeleted > 0) {
        logger.info(
          `Deleted ${incompleteDeleted} incomplete users who never started approval flow`
        );
      }

      const totalDeleted =
        weeklyFailures.length + initialFailures.length + incompleteDeleted;
      logger.info(
        `Quota enforcement complete. Weekly failures: ${weeklyFailures.length}, Initial failures: ${initialFailures.length}, Incomplete users: ${incompleteDeleted}`
      );
      await logScheduledJob(
        "🧹 Remove Inactive Users (Daily Activity Check)",
        "completed",
        `Removed ${totalDeleted} inactive users: ${weeklyFailures.length} didn't meet weekly activity, ${initialFailures.length} didn't complete onboarding, ${incompleteDeleted} never started`
      );
      await logQuotaEnforcement(
        totalDeleted,
        weeklyFailures,
        initialFailures,
        incompleteDeleted
      );
    } catch (error) {
      logger.error("Error in quota enforcement job", { error });
      const errorMsg = error instanceof Error ? error.message : String(error);
      await logScheduledJob("🧹 Remove Inactive Users (Daily Activity Check)", "failed", errorMsg);
      await logCriticalError(`Quota enforcement job failed: ${errorMsg}`, {
        error: errorMsg,
        stack: error instanceof Error ? error.stack : undefined,
      }).catch(() => {});
    } finally {
      quotaEnforcementRunning = false;
      quotaEnforcementStartTime = 0;
      logger.info(`Remove Inactive Users job completed in ${Date.now() - startTime}ms`);
    }
  });

  // Reset weekly quotas for users who need it (run every hour)
  cron.schedule("0 * * * *", async () => {
    // Prevent concurrent execution
    if (weeklyResetRunning) {
      logger.warn("⚠️ Weekly Activity Reset job already running, skipping this execution to prevent conflicts");
      return;
    }

    weeklyResetRunning = true;
    weeklyResetStartTime = Date.now();
    const startTime = weeklyResetStartTime;

    logger.info("Running Weekly Activity Reset check (hourly)");

    try {
      const { queryMany } = await import("../db");
      const users = await queryMany<User>(
        "SELECT * FROM users WHERE weekly_period_start IS NOT NULL"
      );

      let resetCount = 0;
      for (const user of users) {
        try {
          if (needsWeeklyReset(user)) {
            await resetWeeklyQuota(user.id);
            resetCount++;
            // Add delay to prevent rate limiting
            await delay(50);
          }
        } catch (error) {
          logger.error(`Failed to reset quota for user ${user.id}`, { error });
        }
      }

      if (resetCount > 0) {
        logger.info(`Reset weekly quota for ${resetCount} users`);
        await logScheduledJob(
          "🔄 Renew Weekly Activity Requirements (Hourly Check)",
          "completed",
          `Renewed activity period for ${resetCount} users (resets their 7-day activity counter)`
        );
      }
    } catch (error) {
      logger.error("Error in weekly quota reset job", { error });
      const errorMsg = error instanceof Error ? error.message : String(error);
      await logScheduledJob("🔄 Renew Weekly Activity Requirements (Hourly Check)", "failed", errorMsg);
      await logCriticalError(`Weekly quota reset job failed: ${errorMsg}`, {
        error: errorMsg,
        stack: error instanceof Error ? error.stack : undefined,
      }).catch(() => {});
    } finally {
      weeklyResetRunning = false;
      weeklyResetStartTime = 0;
      logger.info(`Weekly Activity Reset job completed in ${Date.now() - startTime}ms`);
    }
  });

  // Clean up old topic messages from database (run every 6 hours)
  cron.schedule("0 */6 * * *", async () => {
    // Prevent concurrent execution
    if (topicCleanupRunning) {
      logger.warn("⚠️ Database Maintenance job already running, skipping this execution to prevent conflicts");
      return;
    }

    topicCleanupRunning = true;
    topicCleanupStartTime = Date.now();
    const startTime = topicCleanupStartTime;

    logger.info("Running Database Maintenance job (clean old admin messages)");
    await logScheduledJob("🗄️ Database Maintenance (Clean Old Admin Messages)", "started");

    try {
      const { cleanupOldTopicMessages } = await import("../db");
      const deletedCount = await cleanupOldTopicMessages();

      if (deletedCount > 0) {
        logger.info(
          `Cleaned up ${deletedCount} old topic message records from database`
        );
      }
      await logScheduledJob(
        "🗄️ Database Maintenance (Clean Old Admin Messages)",
        "completed",
        `Removed ${deletedCount} old message records to keep database clean and fast`
      );
    } catch (error) {
      logger.error("Error in topic message cleanup job", { error });
      const errorMsg = error instanceof Error ? error.message : String(error);
      await logScheduledJob("🗄️ Database Maintenance (Clean Old Admin Messages)", "failed", errorMsg);
      await logCriticalError(`Topic message cleanup job failed: ${errorMsg}`, {
        error: errorMsg,
        stack: error instanceof Error ? error.stack : undefined,
      }).catch(() => {});
    } finally {
      topicCleanupRunning = false;
      topicCleanupStartTime = 0;
      logger.info(`Database Maintenance job completed in ${Date.now() - startTime}ms`);
    }
  });

  // Poll maintenance: auto-close expired polls and auto-repost active polls (run every 5 minutes)
  // Combined into single job to reduce notification spam - only logs when work is done
  cron.schedule("*/5 * * * *", async () => {
    // Prevent concurrent execution
    if (pollMaintenanceRunning) {
      logger.warn("⚠️ Poll Maintenance job already running, skipping this execution to prevent conflicts");
      return;
    }

    pollMaintenanceRunning = true;
    pollMaintenanceStartTime = Date.now();
    const startTime = pollMaintenanceStartTime;

    logger.info("Running Poll Maintenance check (every 5 minutes)");

    try {
      const { getExpiredActivePolls, closePoll, getPollsDueForRepost } = await import(
        "./services/pollService"
      );
      const { enqueueAdminOpsJob } = await import("../queue");

      // Check for expired polls to close
      const expiredPolls = await getExpiredActivePolls();
      let closedCount = 0;

      if (expiredPolls.length > 0) {
        logger.info(`Found ${expiredPolls.length} expired polls to close`);

        for (const poll of expiredPolls) {
          try {
            await closePoll(poll.id);
            closedCount++;
            logger.info(`Auto-closed poll ${poll.id}: "${poll.question}"`);
          } catch (error) {
            logger.error(`Failed to auto-close poll ${poll.id}`, { error });
          }
        }
      }

      // Check for polls due for repost
      const duePolls = await getPollsDueForRepost();
      let repostedCount = 0;

      if (duePolls.length > 0) {
        logger.info(`Found ${duePolls.length} polls due for automatic repost`);

        for (const poll of duePolls) {
          try {
            // Enqueue repost job via adminOpsQueue
            const result = await enqueueAdminOpsJob({
              adminUserId: poll.created_by_user_id,
              adminChatId: 0,
              adminAlias: poll.created_by_alias,
              operation: "repostPoll",
              data: {
                pollId: poll.id,
                isManualRepost: false,
              },
              createdAt: Date.now(),
            });

            if (result.success) {
              repostedCount++;
              logger.info(
                `Queued auto-repost for poll ${poll.id}: "${poll.question}" (job: ${result.jobId})`
              );
            } else {
              logger.warn(
                `Failed to queue auto-repost for poll ${poll.id}: ${result.error}`
              );
            }
          } catch (error) {
            logger.error(`Failed to auto-repost poll ${poll.id}`, { error });
          }
        }
      }

      // Only log to bot log topic if there was actual work done (reduces spam)
      if (closedCount > 0 || repostedCount > 0) {
        const actions = [];
        if (closedCount > 0) {
          actions.push(`closed ${closedCount} expired poll${closedCount !== 1 ? "s" : ""}`);
        }
        if (repostedCount > 0) {
          actions.push(`reposted ${repostedCount} active poll${repostedCount !== 1 ? "s" : ""}`);
        }

        await logScheduledJob(
          "📊 Poll Maintenance (Every 5 Minutes)",
          "completed",
          `${actions.join(" and ").charAt(0).toUpperCase() + actions.join(" and ").slice(1)}`
        );
      }
      // If no work was done, only log to console (not to bot log topic)
    } catch (error) {
      logger.error("Error in poll maintenance job", { error });
      const errorMsg = error instanceof Error ? error.message : String(error);
      await logScheduledJob("📊 Poll Maintenance (Every 5 Minutes)", "failed", errorMsg);
      await logCriticalError(`Poll maintenance job failed: ${errorMsg}`, {
        error: errorMsg,
        stack: error instanceof Error ? error.stack : undefined,
      }).catch(() => {});
    } finally {
      pollMaintenanceRunning = false;
      pollMaintenanceStartTime = 0;
      logger.info(`Poll Maintenance job completed in ${Date.now() - startTime}ms`);
    }
  });

  logger.info("✅ All automated maintenance jobs scheduled successfully");
}

/**
 * Clear all queues and reset bot state
 * Used for emergency recovery or on restart when CLEAR_QUEUES_ON_RESTART is enabled
 */
async function clearAllQueues() {
  logger.info("🧹 Clearing all queues and resetting bot state...");

  // Import clear functions
  const { clearQueue } = await import("./services/rateLimit");
  const { clearAllSenderQueues } = await import(
    "./middleware/relay/senderThrottle"
  );
  const { clearAllRelayState } = await import("./middleware/relay");

  // Clear all queues
  clearQueue(); // Rate limit queue
  clearAllSenderQueues(); // Sender throttle queue
  clearAllRelayState(); // Processing messages and media group buffers

  logger.info("✅ All queues cleared and bot state reset");
}

/**
 * Main function to start the bot
 */
async function main() {
  // ============================================================================
  // PROCESS-LEVEL ERROR HANDLERS
  // ============================================================================
  // Handle unhandled promise rejections to prevent silent failures
  process.on("unhandledRejection", (reason, promise) => {
    logger.error("⚠️ UNHANDLED PROMISE REJECTION", {
      reason: reason instanceof Error ? reason.message : String(reason),
      stack: reason instanceof Error ? reason.stack : undefined,
      promise: promise.toString(),
    });

    // Log to admin channel for critical visibility
    logCriticalError(
      "Unhandled Promise Rejection",
      {
        reason: reason instanceof Error ? reason.message : String(reason),
        stack: reason instanceof Error ? reason.stack : undefined,
      }
    ).catch((logErr) => {
      logger.error("Failed to log unhandled rejection to admin channel", {
        logErr,
      });
    });
  });

  // Handle uncaught exceptions (should not happen with proper error handling)
  process.on("uncaughtException", (error) => {
    logger.error("⚠️ UNCAUGHT EXCEPTION - CRITICAL", {
      error: error.message,
      stack: error.stack,
    });

    // Log to admin channel
    logCriticalError(
      "Uncaught Exception - Bot may be unstable",
      {
        error: error.message,
        stack: error.stack,
      }
    ).catch(() => {
      // If we can't log, just exit
      logger.error("Failed to log uncaught exception, exiting...");
      process.exit(1);
    });

    // Give time for logging, then exit
    setTimeout(() => {
      logger.error("Exiting due to uncaught exception");
      process.exit(1);
    }, 1000);
  });

  logger.info("=".repeat(60));
  logger.info("Starting AnonLobby Bot...");
  logger.info("=".repeat(60));
  logger.info(`Environment: ${config.nodeEnv}`);
  logger.info(`Lobby name: ${config.lobbyName}`);
  logger.info(`Admin Group Chat ID: ${config.adminGroupChatId}`);
  logger.info(`Mod Group Chat ID: ${config.modGroupChatId}`);
  logger.info(
    `Initial Media Requirement: ${settingsManager.getInitialMediaRequirement()}`
  );
  logger.info(
    `Weekly Media Requirement: ${settingsManager.getWeeklyMediaRequirement()}`
  );
  logger.info(
    `Initial Window Minutes: ${settingsManager.getInitialMediaWindowMinutes()}`
  );

  // Log topic IDs if configured (for forum groups)
  if (config.approvalTopicId) {
    logger.info(`📍 Approval Topic ID: ${config.approvalTopicId}`);
  }
  if (config.auditLogTopicId) {
    logger.info(`📍 Audit Log Topic ID: ${config.auditLogTopicId}`);
  }
  if (config.botLogTopicId) {
    logger.info(`📍 Bot Log Topic ID: ${config.botLogTopicId}`);
  }
  if (config.flagTopicId) {
    logger.info(`📍 Flag Topic ID: ${config.flagTopicId}`);
  }

  logger.info("=".repeat(60));

  try {
    // Test database connection and get limits
    logger.info("Testing database connection...");
    const dbTest = await testConnection();
    if (!dbTest.connected) {
      logger.error("❌ Database connection test failed!", {
        error: dbTest.error,
      });
      throw new Error(`Database connection failed: ${dbTest.error}`);
    }

    if (dbTest.maxConnections && dbTest.maxConnections < 10) {
      logger.warn("⚠️ WARNING: Database connection limit is low", {
        databaseLimit: dbTest.maxConnections,
        poolMax: 10,
        recommendation: `Consider reducing pool max to ${Math.max(
          1,
          dbTest.maxConnections - 2
        )}`,
      });
      await logCriticalError("Low database connection limit detected", {
        databaseLimit: dbTest.maxConnections,
        poolMax: 10,
        currentConnections: dbTest.currentConnections,
      }).catch(() => {});
    }

    // Initialize settings manager
    logger.info("Initializing settings manager...");
    const { settingsManager } = await import("../utils/settingsManager");
    await settingsManager.initialize();
    settingsManager.startAutoRefresh(5 * 60 * 1000); // Refresh every 5 minutes
    logger.info("✅ Settings manager initialized");

    // Apply log level from settings
    const logLevel = settingsManager.getLogLevel();
    const { setLogLevel } = await import("../utils/logger");
    setLogLevel(logLevel);
    logger.info(`Log level set to: ${logLevel}`);

    const bot = createBot();

    // Set bot instance for audit logging, health checks, and tickets
    setAuditBotInstance(bot);
    setHealthCheckBot(bot);
    setTicketBotInstance(bot);

    // Clear all queues if configured
    if (config.clearQueuesOnRestart) {
      await clearAllQueues();
      logger.info(
        "⚠️ CLEAR_QUEUES_ON_RESTART is enabled - all queues have been cleared"
      );
    }

    // Start database pool monitoring
    startPoolMonitoring(5 * 60 * 1000); // Check every 5 minutes

    // Setup scheduled jobs
    setupQuotaEnforcement();

    // Graceful shutdown
    process.once("SIGINT", async () => {
      logger.info("SIGINT received, shutting down gracefully...");
      try {
        stopPoolMonitoring();
        settingsManager.stopAutoRefresh();
        await stopHealthCheckServer();
        await stopBullBoard();
        await logBotShutdown("Manual restart or Ctrl+C");
        bot.stop("SIGINT");
        await closePool();
        process.exit(0);
      } catch (error) {
        logger.error("Error during SIGINT shutdown", { error });
        process.exit(1);
      }
    });

    process.once("SIGTERM", async () => {
      logger.info("SIGTERM received, shutting down gracefully...");
      try {
        stopPoolMonitoring();
        settingsManager.stopAutoRefresh();
        await stopHealthCheckServer();
        await stopBullBoard();
        await logBotShutdown("System shutdown or deployment");
        bot.stop("SIGTERM");
        await closePool();
        process.exit(0);
      } catch (error) {
        logger.error("Error during SIGTERM shutdown", { error });
        process.exit(1);
      }
    });

    // Clear pending updates if configured
    if (config.skipPendingUpdatesOnRestart) {
      logger.info("🗑️  Deleting all pending updates...");
      try {
        // Get bot info to ensure connection works
        const botInfo = await bot.telegram.getMe();
        logger.info(`Bot username: @${botInfo.username}`);

        // Delete webhook and drop all pending updates
        // This is the official way to clear all pending updates
        await bot.telegram.deleteWebhook({ drop_pending_updates: true });
        logger.info(
          "✅ Successfully deleted all pending updates from Telegram servers"
        );
      } catch (error) {
        logger.error("Failed to delete pending updates", { error });
        await logCriticalError("Failed to delete pending updates on restart", {
          error: error instanceof Error ? error.message : String(error),
        }).catch(() => {});
        // Continue with bot startup even if deletion fails
      }
    }

    // Start bot (don't await - it's a long-running promise)
    const allowedUpdates = [
      "message",
      "edited_message",
      "callback_query",
      "poll",
      "poll_answer",
      "pre_checkout_query",
      "message_reaction",
    ] as const;

    logger.info(`📋 Configuring allowed updates: ${allowedUpdates.join(", ")}`);

    // Force Telegram to refresh allowed_updates by making an explicit getUpdates call
    // This clears any cached configuration from previous sessions
    try {
      logger.info("🔄 Forcing Telegram to refresh allowed updates configuration...");
      await bot.telegram.callApi("getUpdates", {
        offset: -1,
        limit: 1,
        allowed_updates: allowedUpdates,
      });
      logger.info("✅ Telegram allowed updates refreshed successfully");
    } catch (error) {
      logger.warn("Failed to refresh allowed updates, continuing anyway", { error });
    }

    bot.launch({
      dropPendingUpdates: config.skipPendingUpdatesOnRestart,
      allowedUpdates: allowedUpdates as any,
    });
    logger.info("✅ Bot started successfully!");
    logger.info("💳 Payment updates (pre_checkout_query) are now enabled");
    if (config.skipPendingUpdatesOnRestart) {
      logger.info(
        "⏭️  All pending updates from previous session have been deleted (SKIP_PENDING_UPDATES_ON_RESTART=true)"
      );
    }

    // Start health check server
    startHealthCheckServer(config.healthCheckPort);

    // Start Bull Board dashboard (if enabled)
    if (config.bullBoardEnabled) {
      try {
        await startBullBoard();
      } catch (error) {
        logger.error(
          `Failed to start Bull Board dashboard: ${
            error instanceof Error ? error.message : String(error)
          }`,
          { error }
        );
        // Continue bot startup even if Bull Board fails
      }
    }

    logger.info("Press Ctrl+C to stop");

    // Log startup to audit channel
    await auditSystemEvent(
      "Bot Started",
      `${config.lobbyName} bot is now online`
    );

    // Log startup to bot log topic
    const { version } = await import("../../package.json");
    await logBotStartup(version);
  } catch (error) {
    logger.error("Failed to start bot", { error });
    process.exit(1);
  }
}

// Start the bot
if (require.main === module) {
  main();
}

export { createBot, main };
