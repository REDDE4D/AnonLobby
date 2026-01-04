/**
 * Bot Setup and Middleware Configuration
 * Creates and configures the Telegraf bot instance with all middleware
 */

import { Telegraf } from "telegraf";
import { config } from "../utils/config";
import { logger } from "../utils/logger";
import { isBlockedByUserError } from "../utils/telegram";
import { logCriticalError } from "../utils/auditLog";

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
import { reactionHandler } from "./handlers/reactionHandler";

/**
 * Create and configure the bot with all middleware and handlers
 *
 * @returns Configured Telegraf bot instance
 */
export function createBot(): Telegraf<BotContext> {
  const bot = new Telegraf<BotContext>(config.botToken, {
    handlerTimeout: 480000, // 8 minutes timeout for self-hosted Bot API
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

  // Payment handlers (Telegram Stars payments for archive purchases)
  // Note: pre_checkout_query handler is registered separately via registerPaymentHandlers()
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
  bot.use(introductionHandler.middleware());

  // Poll creation text handler (for poll builder text input)
  // PRIORITY: Poll creation input processed BEFORE relay
  bot.use(pollCreationTextHandler.middleware());

  // Ticket text handler (for support ticket message relay)
  // PRIORITY: Ticket messages processed BEFORE lobby relay to route to correct topic
  bot.use(ticketTextHandler.middleware());

  // Admin ticket reply detector (for admin replies in ticket topics)
  // Detects admin messages in ticket forum topics and relays them to users
  bot.on("message", handleAdminTicketReply);

  // Reaction handler (for message reactions)
  // PRIORITY: Process reactions before relay to capture emoji reactions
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
      return;
    }

    // Log other errors
    logger.error("Bot error", { error: err, ctx });

    // Log critical errors to botlog topic
    const errorMessage = err instanceof Error ? err.message : String(err);
    const errorContext = {
      userId: ctx.from?.id,
      username: ctx.from?.username,
      chatId: ctx.chat?.id,
      messageType: ctx.message ? "message" : ctx.callbackQuery ? "callback" : "unknown",
      error: errorMessage,
      stack: err instanceof Error ? err.stack : undefined,
    };

    await logCriticalError(`Unhandled bot error: ${errorMessage}`, errorContext).catch((logErr) => {
      logger.error("Failed to log error to botlog", { logErr });
    });

    // Try to send error message to user (if they haven't blocked the bot)
    try {
      await ctx.reply("❌ An error occurred. Please try again later.");
    } catch (replyError) {
      if (!isBlockedByUserError(replyError)) {
        logger.error("Failed to send error message to user", { replyError });
      }
    }
  });

  return bot;
}

/**
 * Clear all queues and reset bot state
 * Used for emergency recovery or when CLEAR_QUEUES_ON_RESTART is enabled
 */
export async function clearAllQueues(): Promise<void> {
  logger.info("🧹 Clearing all queues and resetting bot state...");

  const { clearQueue } = await import("./services/rateLimit");
  const { clearAllSenderQueues } = await import("./middleware/relay/senderThrottle");
  const { clearAllRelayState } = await import("./middleware/relay");

  clearQueue(); // Rate limit queue
  clearAllSenderQueues(); // Sender throttle queue
  clearAllRelayState(); // Processing messages and media group buffers

  logger.info("✅ All queues cleared and bot state reset");
}
