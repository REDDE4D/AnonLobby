import { BotContext } from "./auth";
import { logger } from "../../utils/logger";
import {
  getTicketByTopicId,
  relayAdminMessageToUser,
} from "../services/ticketService";
import { config } from "../../utils/config";

/**
 * Detect replies in ticket topics and relay to users
 * This middleware runs in the admin group context to detect when
 * admins reply to ticket topics and forwards those messages to the user
 */
export async function handleAdminTicketReply(
  ctx: BotContext,
  next: () => Promise<void>
): Promise<void> {
  // Only process messages in admin group
  if (ctx.chat?.id.toString() !== config.adminGroupChatId) {
    return next();
  }

  // Only process text messages for now (can extend to media later)
  if (!ctx.message || !("text" in ctx.message)) {
    return next();
  }

  // Check if message is in a forum topic
  const threadId = ctx.message.message_thread_id;
  if (!threadId) {
    return next(); // Not in a topic
  }

  const admin = ctx.dbUser;
  if (!admin) {
    logger.debug("Admin ticket reply from non-authenticated user", {
      chatId: ctx.chat?.id,
      threadId,
    });
    return next();
  }

  try {
    // Check if topic belongs to a ticket
    const ticket = await getTicketByTopicId(threadId);

    if (!ticket) {
      // Not a ticket topic, ignore
      return next();
    }

    // Check if ticket is still open
    if (ticket.status === "closed") {
      // Optionally notify admin that ticket is closed
      logger.debug(`Admin ${admin.alias} tried to reply to closed ticket #${ticket.ticket_number}`, {
        adminId: admin.id,
        ticketId: ticket.id,
      });
      return next();
    }

    const messageText = ctx.message.text;

    // Relay message to user
    await relayAdminMessageToUser(
      ctx.telegram,
      ticket.id,
      admin,
      messageText,
      ctx.message.message_id
    );

    logger.info(`Admin ${admin.alias} replied to ticket #${ticket.ticket_number}`, {
      adminId: admin.id,
      ticketId: ticket.id,
    });
  } catch (error) {
    logger.error("Failed to relay admin message to user", {
      error,
      adminId: admin?.id,
      threadId,
    });
  }

  // Always call next() to allow the middleware chain to continue
  return next();
}
