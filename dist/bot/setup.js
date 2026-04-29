"use strict";
/**
 * Bot Setup and Middleware Configuration
 * Creates and configures the Telegraf bot instance with all middleware
 */
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.createBot = createBot;
exports.clearAllQueues = clearAllQueues;
const grammy_1 = require("grammy");
const config_1 = require("../utils/config");
const logger_1 = require("../utils/logger");
const telegram_1 = require("../utils/telegram");
const auditLog_1 = require("../utils/auditLog");
// Middleware
const auth_1 = require("./middleware/auth");
const autoThread_1 = require("./middleware/autoThread");
const relay_1 = require("./middleware/relay");
// Handlers
const commands_1 = require("./handlers/commands");
const moderation_1 = require("./handlers/moderation");
const callbacks_1 = require("./handlers/callbacks");
const paymentHandlers_1 = require("./handlers/paymentHandlers");
const settingsTextHandler_1 = require("./handlers/settingsTextHandler");
const deletedMessageImageHandler_1 = require("./handlers/deletedMessageImageHandler");
const textInput_1 = require("./handlers/textInput");
const introductionHandler_1 = require("./handlers/introductionHandler");
const pollCreationTextHandler_1 = require("./handlers/pollCreationTextHandler");
const reactionHandler_1 = require("./handlers/reactionHandler");
/**
 * Create and configure the bot with all middleware and handlers
 *
 * @returns Configured Telegraf bot instance
 */
function createBot() {
    const bot = new grammy_1.Bot(config_1.config.botToken, {
        client: {
            apiRoot: config_1.config.telegramApiRoot,
        },
    });
    // Handler timeout middleware (grammY has no built-in handlerTimeout)
    bot.use(async (ctx, next) => {
        const t = setTimeout(() => {
            logger_1.logger.error("Handler timeout exceeded (480s)", { updateId: ctx.update.update_id });
        }, 480000);
        try {
            await next();
        }
        finally {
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
    bot.use(auth_1.privateOnlyMiddleware);
    // Auto-thread: preserve message_thread_id in ctx.reply() for topic-enabled chats
    bot.use(autoThread_1.autoThreadMiddleware);
    bot.use(auth_1.authMiddleware);
    bot.use(auth_1.checkBannedMiddleware);
    // Commands (general users) - no role restrictions
    // PRIORITY: These run BEFORE relay, ensuring instant command response
    bot.use(commands_1.commandsHandler.middleware());
    // Moderation commands (with role checks applied within the handler)
    // PRIORITY: Admin/mod commands processed BEFORE relay for instant response
    // IMPORTANT: Must be before requireAliasMiddleware so admins can use commands without alias
    bot.use(moderation_1.moderationHandler.middleware());
    // Callback handlers (button presses)
    // PRIORITY: All button callbacks processed BEFORE relay for instant feedback
    bot.use(callbacks_1.callbacksHandler.middleware());
    // Payment handlers (Telegram Stars payments for archive purchases)
    // Note: pre_checkout_query handler is registered separately via registerPaymentHandlers()
    bot.use(paymentHandlers_1.paymentHandlers.middleware());
    // Settings photo handler (for admin setting edits via photo upload)
    // PRIORITY: Admin settings processed BEFORE relay to prevent accidental message relay
    bot.use(deletedMessageImageHandler_1.deletedMessageImageHandler.middleware());
    // Settings text handler (for admin setting edits via text input)
    // PRIORITY: Admin settings processed BEFORE relay to prevent accidental message relay
    bot.use(settingsTextHandler_1.settingsTextHandler.middleware());
    // Moderation text handler (for moderation action reasons via text input)
    // PRIORITY: Mod actions processed BEFORE relay to prevent accidental message relay
    bot.use(textInput_1.moderationTextHandler.middleware());
    // Introduction handler (for text introduction submissions)
    // PRIORITY: Text intro capture processed BEFORE relay
    bot.use(introductionHandler_1.introductionHandler.middleware());
    // Poll creation text handler (for poll builder text input)
    // PRIORITY: Poll creation input processed BEFORE relay
    bot.use(pollCreationTextHandler_1.pollCreationTextHandler.middleware());
    // Reaction handler (for message reactions)
    // PRIORITY: Process reactions before relay to capture emoji reactions
    bot.use(reactionHandler_1.reactionHandler.middleware());
    // Relay middleware (for regular messages - requires alias)
    // LAST IN CHAIN: Only reached if no command/callback/special handler matched
    // This ensures message relaying never blocks command processing
    bot.use(auth_1.requireAliasMiddleware);
    bot.use(relay_1.relayMiddleware);
    // Error handling
    bot.catch((botError) => {
        const ctx = botError.ctx;
        const err = botError.error;
        // Handle "user blocked the bot" errors silently
        if ((0, telegram_1.isBlockedByUserError)(err)) {
            logger_1.logger.info("User has blocked the bot", {
                userId: ctx.from?.id,
                username: ctx.from?.username,
                chatId: ctx.chat?.id,
            });
            return;
        }
        // Log other errors
        logger_1.logger.error("Bot error", { error: err, ctx });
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
        (0, auditLog_1.logCriticalError)(`Unhandled bot error: ${errorMessage}`, errorContext).catch((logErr) => {
            logger_1.logger.error("Failed to log error to botlog", { logErr });
        });
        // Try to send error message to user (if they haven't blocked the bot)
        ctx.reply("❌ An error occurred. Please try again later.").catch((replyError) => {
            if (!(0, telegram_1.isBlockedByUserError)(replyError)) {
                logger_1.logger.error("Failed to send error message to user", { replyError });
            }
        });
    });
    return bot;
}
/**
 * Clear all queues and reset bot state
 * Used for emergency recovery or when CLEAR_QUEUES_ON_RESTART is enabled
 */
async function clearAllQueues() {
    logger_1.logger.info("🧹 Clearing all queues and resetting bot state...");
    const { clearQueue } = await Promise.resolve().then(() => __importStar(require("./services/rateLimit")));
    const { clearAllSenderQueues } = await Promise.resolve().then(() => __importStar(require("./middleware/relay/senderThrottle")));
    const { clearAllRelayState } = await Promise.resolve().then(() => __importStar(require("./middleware/relay")));
    clearQueue(); // Rate limit queue
    clearAllSenderQueues(); // Sender throttle queue
    clearAllRelayState(); // Processing messages and media group buffers
    logger_1.logger.info("✅ All queues cleared and bot state reset");
}
