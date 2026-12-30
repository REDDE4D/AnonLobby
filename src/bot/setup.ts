// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Bot Setup and Middleware Configuration
 * Creates and configures the Telegraf bot instance with all middleware
 */

import { Bot, BotError } from "grammy";
import { config } from "../utils/config";
import * as dynamicSettings from "../utils/dynamicSettings";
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
import { autoThreadMiddleware } from "./middleware/autoThread";
import { relayMiddleware } from "./middleware/relay";
import { federationGate } from "./middleware/relay/federationGate";
import { isSyncedRelayEnabled } from "./services/federationService";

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
import { reactionHandler } from "./handlers/reactionHandler";
import { hubGateMiddleware } from "./middleware/hubGate";
import { registerHubChatMemberHandler } from "./handlers/hubChatMemberHandler";

/**
 * Create and configure the bot with all middleware and handlers
 *
 * @returns Configured Telegraf bot instance
 */
export function createBot(): Bot<BotContext> {
  const bot = new Bot<BotContext>(config.botToken, {
    client: {
      apiRoot: dynamicSettings.getTelegramApiRoot(),
    },
  });

  // Handler timeout middleware (grammY has no built-in handlerTimeout)
  bot.use(async (ctx, next) => {
    const t = setTimeout(() => {
      logger.error("Handler timeout exceeded (480s)", { updateId: ctx.update.update_id });
    }, 480000);
    try {
      await next();
    } finally {
      clearTimeout(t);
    }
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
  // Auto-thread: preserve message_thread_id in ctx.reply() for topic-enabled chats
  bot.use(autoThreadMiddleware);
  bot.use(authMiddleware);
  bot.use(checkBannedMiddleware);
  bot.use(hubGateMiddleware);

  // Federation gate — runs BEFORE requireAliasMiddleware so peer-bot messages
  // (which have no local alias) are validated and ctx.state.federated is set
  // before any alias check can drop them.
  // Guard: only invoked when synced-relay is enabled and the message is from a
  // bot with a username (i.e. a potential peer), keeping overhead zero for
  // normal user messages.
  bot.use(async (ctx, next) => {
    if (
      isSyncedRelayEnabled() &&
      ctx.message?.from?.is_bot &&
      ctx.message?.from?.username
    ) {
      let gatePassed = false;
      await federationGate(ctx, async () => {
        gatePassed = true;
      });
      if (!gatePassed) return; // gate dropped or routed to controlBus
    }
    return next();
  });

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

  // Reaction handler (for message reactions)
  // PRIORITY: Process reactions before relay to capture emoji reactions
  bot.use(reactionHandler.middleware());

  // Relay middleware (for regular messages - requires alias)
  // LAST IN CHAIN: Only reached if no command/callback/special handler matched
  // This ensures message relaying never blocks command processing
  bot.use(requireAliasMiddleware);
  bot.use(relayMiddleware);

  // Hub-group chat_member event handler — revokes verification when users leave
  // the hub. Requires 'chat_member' in allowed_updates (configured in launchBot).
  registerHubChatMemberHandler(bot);

  // Error handling
  bot.catch((botError: BotError<BotContext>) => {
    const ctx = botError.ctx;
    const err = botError.error;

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

    logCriticalError(`Unhandled bot error: ${errorMessage}`, errorContext).catch((logErr) => {
      logger.error("Failed to log error to botlog", { logErr });
    });

    // Try to send error message to user (if they haven't blocked the bot)
    ctx.reply("❌ An error occurred. Please try again later.").catch((replyError) => {
      if (!isBlockedByUserError(replyError)) {
        logger.error("Failed to send error message to user", { replyError });
      }
    });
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
