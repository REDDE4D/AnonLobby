import { Composer } from "telegraf";
import { BotContext } from "../middleware/auth";
import { logger } from "../../utils/logger";
import { LRUCache } from "../../utils/lruCache";
import { relayUserMessageToTopic } from "../services/ticketService";

/**
 * Session cache for active ticket context
 * Users in ticket mode have their messages routed to the ticket topic
 * instead of the lobby
 */
const ticketSessionCache = new LRUCache<number, { ticketId: number }>({
  maxSize: 1000,
  ttlMs: 30 * 60 * 1000, // 30 minutes
});

// Start auto-cleanup of expired sessions
ticketSessionCache.startAutoCleanup();

/**
 * Text handler for ticket conversations
 * This middleware intercepts text messages when a user has an active ticket session
 * and routes them to the ticket topic instead of the lobby.
 *
 * IMPORTANT: This must be placed BEFORE the relay middleware in the middleware chain
 * to prevent ticket messages from being relayed to the lobby.
 */
export const ticketTextHandler = new Composer<BotContext>();

ticketTextHandler.on("text", async (ctx, next) => {
  const user = ctx.dbUser!;

  // Check if user has an active ticket session
  const session = ticketSessionCache.get(user.telegram_id);

  if (!session) {
    // No active session, pass to next middleware (relay)
    return next();
  }

  // User is in ticket conversation mode
  const messageText = ctx.message.text;

  // Check for cancel/exit commands
  if (
    messageText.toLowerCase() === "/exitticket" ||
    messageText.toLowerCase() === "/cancel"
  ) {
    ticketSessionCache.delete(user.telegram_id);
    await ctx.reply(
      `✅ <b>Exited Ticket Mode</b>\n\n` +
        `You can now send messages to the lobby normally.\n` +
        `To continue this ticket conversation, use /tickets`,
      { parse_mode: "HTML" }
    );
    return;
  }

  // Relay message to ticket topic
  try {
    await relayUserMessageToTopic(ctx, session.ticketId, user, messageText);

    // Confirm receipt
    await ctx.reply("✅ Message sent to support team");
  } catch (error) {
    logger.error("Failed to relay message to ticket", {
      error,
      userId: user.id,
      ticketId: session.ticketId,
    });
    await ctx.reply("❌ Failed to send message. Please try again.");
  }
});

// Export session management functions
export function setTicketSession(telegramId: number, ticketId: number): void {
  ticketSessionCache.set(telegramId, { ticketId });
  logger.debug(`Set ticket session for user ${telegramId}`, { ticketId });
}

export function getTicketSession(
  telegramId: number
): { ticketId: number } | undefined {
  return ticketSessionCache.get(telegramId);
}

export function clearTicketSession(telegramId: number): void {
  ticketSessionCache.delete(telegramId);
  logger.debug(`Cleared ticket session for user ${telegramId}`);
}
