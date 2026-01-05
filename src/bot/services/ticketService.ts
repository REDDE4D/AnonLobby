import { queryOne, queryMany } from "../../db";
import {
  SupportTicket,
  TicketMessage,
  TicketCategory,
  User,
} from "../../types/database";
import { TICKET_CATEGORIES } from "../../types/ticket";
import { logger } from "../../utils/logger";
import { escapeHtml } from "../../utils/telegram";
import { BotContext } from "../middleware/auth";
import type { Telegraf, Telegram } from "telegraf";

// Bot instance for creating topics
let botInstance: Telegraf | null = null;

/**
 * Set the bot instance for ticket operations
 */
export function setTicketBotInstance(bot: Telegraf): void {
  botInstance = bot;
}

/**
 * Create a new support ticket
 * @param userId - User creating the ticket
 * @param category - Ticket category
 * @param initialMessage - Optional initial message
 * @param createTopic - Whether to create the forum topic immediately (default: false)
 */
export async function createTicket(
  userId: number,
  category: TicketCategory,
  initialMessage?: string,
  createTopic: boolean = false
): Promise<SupportTicket> {
  const { getUserById } = await import("./user");
  const user = await getUserById(userId);
  if (!user) throw new Error("User not found");

  // Create ticket record (ticket_number assigned by trigger)
  const ticket = await queryOne<SupportTicket>(
    `INSERT INTO support_tickets (user_id, category, initial_message)
     VALUES ($1, $2, $3)
     RETURNING *`,
    [userId, category, initialMessage || null]
  );

  if (!ticket) throw new Error("Failed to create ticket");

  logger.info(`Created ticket #${ticket.ticket_number} for user ${user.alias}`, {
    ticketId: ticket.id,
    userId: user.id,
    category,
    topicCreated: createTopic,
  });

  // Create forum topic if requested
  if (createTopic) {
    return await createTicketTopic(ticket, user);
  }

  return ticket;
}

/**
 * Create forum topic for an existing ticket
 * This is called lazily when the user sends their first message
 */
export async function createTicketTopic(
  ticket: SupportTicket,
  user?: User
): Promise<SupportTicket> {
  // Get user if not provided
  if (!user) {
    const { getUserById } = await import("./user");
    user = (await getUserById(ticket.user_id)) || undefined;
    if (!user) throw new Error("User not found");
  }

  const { config } = await import("../../utils/config");

  if (!botInstance) {
    throw new Error("Bot instance not set. Call setTicketBotInstance first.");
  }

  const chatId = parseInt(config.adminGroupChatId);

  // Get category info
  const categoryInfo = TICKET_CATEGORIES[ticket.category];
  const topicName = formatTopicName(ticket.ticket_number, user, categoryInfo.icon);

  try {
    // Create topic
    const forumTopic = await botInstance.telegram.createForumTopic(
      chatId,
      topicName
    );

    // Send initial message to topic
    const initialTopicMessage = await botInstance.telegram.sendMessage(
      chatId,
      formatTicketDetailsMessage(ticket, user, categoryInfo),
      {
        message_thread_id: forumTopic.message_thread_id,
        parse_mode: "HTML",
      }
    );

    // Update ticket with topic ID and message ID
    const updatedTicket = await queryOne<SupportTicket>(
      `UPDATE support_tickets
       SET topic_id = $1, topic_message_id = $2
       WHERE id = $3
       RETURNING *`,
      [forumTopic.message_thread_id, initialTopicMessage.message_id, ticket.id]
    );

    logger.info(`Created forum topic for ticket #${ticket.ticket_number}`, {
      ticketId: ticket.id,
      topicId: forumTopic.message_thread_id,
    });

    return updatedTicket || ticket;
  } catch (error) {
    logger.error("Failed to create forum topic for ticket", {
      error,
      ticketId: ticket.id,
      userId: ticket.user_id,
    });
    throw error;
  }
}

/**
 * Get ticket by ID
 */
export async function getTicketById(
  ticketId: number
): Promise<SupportTicket | null> {
  return queryOne<SupportTicket>(
    "SELECT * FROM support_tickets WHERE id = $1",
    [ticketId]
  );
}

/**
 * Get ticket by topic ID
 */
export async function getTicketByTopicId(
  topicId: number
): Promise<SupportTicket | null> {
  return queryOne<SupportTicket>(
    "SELECT * FROM support_tickets WHERE topic_id = $1",
    [topicId]
  );
}

/**
 * Get user's active tickets
 */
export async function getUserActiveTickets(
  userId: number
): Promise<SupportTicket[]> {
  return queryMany<SupportTicket>(
    `SELECT * FROM support_tickets
     WHERE user_id = $1 AND status IN ('open', 'assigned')
     ORDER BY created_at DESC`,
    [userId]
  );
}

/**
 * Get all user tickets
 */
export async function getUserTickets(
  userId: number
): Promise<SupportTicket[]> {
  return queryMany<SupportTicket>(
    `SELECT * FROM support_tickets
     WHERE user_id = $1
     ORDER BY created_at DESC`,
    [userId]
  );
}

/**
 * Get all tickets (for admin view)
 */
export async function getAllTickets(): Promise<SupportTicket[]> {
  return queryMany<SupportTicket>(
    `SELECT * FROM support_tickets
     ORDER BY status ASC, updated_at DESC`
  );
}

/**
 * Assign ticket to admin
 */
export async function assignTicket(
  ticketId: number,
  adminUserId: number
): Promise<SupportTicket> {
  const ticket = await queryOne<SupportTicket>(
    `UPDATE support_tickets
     SET assigned_to_user_id = $1, assigned_at = NOW(), status = 'assigned'
     WHERE id = $2
     RETURNING *`,
    [adminUserId, ticketId]
  );

  if (!ticket) throw new Error("Ticket not found");

  logger.info(`Ticket #${ticket.ticket_number} assigned to admin ${adminUserId}`, {
    ticketId,
    adminUserId,
  });

  return ticket;
}

/**
 * Close ticket
 */
export async function closeTicket(
  ticketId: number,
  closedByUserId: number
): Promise<SupportTicket> {
  const ticket = await queryOne<SupportTicket>(
    `UPDATE support_tickets
     SET status = 'closed', closed_at = NOW(), closed_by_user_id = $1
     WHERE id = $2
     RETURNING *`,
    [closedByUserId, ticketId]
  );

  if (!ticket) throw new Error("Ticket not found");

  logger.info(`Ticket #${ticket.ticket_number} closed by user ${closedByUserId}`, {
    ticketId,
    closedByUserId,
  });

  return ticket;
}

/**
 * Resolve ticket (mark as resolved but keep open for feedback)
 */
export async function resolveTicket(ticketId: number): Promise<SupportTicket> {
  const ticket = await queryOne<SupportTicket>(
    `UPDATE support_tickets
     SET status = 'resolved', resolved_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [ticketId]
  );

  if (!ticket) throw new Error("Ticket not found");

  logger.info(`Ticket #${ticket.ticket_number} marked as resolved`, {
    ticketId,
  });

  return ticket;
}

/**
 * Reopen ticket
 */
export async function reopenTicket(ticketId: number): Promise<SupportTicket> {
  const ticket = await queryOne<SupportTicket>(
    `UPDATE support_tickets
     SET status = 'open', resolved_at = NULL, closed_at = NULL, closed_by_user_id = NULL
     WHERE id = $1
     RETURNING *`,
    [ticketId]
  );

  if (!ticket) throw new Error("Ticket not found");

  logger.info(`Ticket #${ticket.ticket_number} reopened`, { ticketId });

  return ticket;
}

/**
 * Save ticket message
 */
export async function saveTicketMessage(
  ticketId: number,
  senderUserId: number,
  senderTelegramId: number,
  messageText: string,
  messageType: string,
  userMessageId?: number,
  adminMessageId?: number
): Promise<TicketMessage> {
  const message = await queryOne<TicketMessage>(
    `INSERT INTO ticket_messages
     (ticket_id, sender_user_id, sender_telegram_id, message_text, message_type, user_telegram_message_id, admin_telegram_message_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING *`,
    [
      ticketId,
      senderUserId,
      senderTelegramId,
      messageText,
      messageType,
      userMessageId || null,
      adminMessageId || null,
    ]
  );

  if (!message) throw new Error("Failed to save ticket message");
  return message;
}

/**
 * Get ticket messages
 */
export async function getTicketMessages(
  ticketId: number
): Promise<TicketMessage[]> {
  return queryMany<TicketMessage>(
    `SELECT * FROM ticket_messages
     WHERE ticket_id = $1
     ORDER BY created_at ASC`,
    [ticketId]
  );
}

/**
 * Relay user message to admin topic
 * Creates the topic if it doesn't exist yet (lazy creation)
 */
export async function relayUserMessageToTopic(
  ctx: BotContext,
  ticketId: number,
  user: User,
  messageText: string
): Promise<void> {
  const { config } = await import("../../utils/config");
  let ticket = await getTicketById(ticketId);

  if (!ticket) {
    throw new Error("Ticket not found");
  }

  // Create topic if it doesn't exist yet (lazy creation on first message)
  if (!ticket.topic_id) {
    logger.info(`Creating topic for ticket #${ticket.ticket_number} on first message`, {
      ticketId: ticket.id,
      userId: user.id,
    });
    ticket = await createTicketTopic(ticket, user);
  }

  if (!ticket.topic_id) {
    throw new Error("Failed to create ticket topic");
  }

  // Send to admin topic
  const adminMessage = await ctx.telegram.sendMessage(
    parseInt(config.adminGroupChatId),
    `💬 <b>${escapeHtml(user.alias!)}</b>:\n\n${escapeHtml(messageText)}`,
    {
      message_thread_id: ticket.topic_id,
      parse_mode: "HTML",
    }
  );

  // Save message
  await saveTicketMessage(
    ticketId,
    user.id,
    user.telegram_id,
    messageText,
    "text",
    ctx.message!.message_id,
    adminMessage.message_id
  );

  logger.info(`User ${user.alias} sent message to ticket #${ticket.ticket_number}`, {
    ticketId,
    userId: user.id,
  });
}

/**
 * Relay admin message to user
 */
export async function relayAdminMessageToUser(
  telegram: Telegram,
  ticketId: number,
  admin: User,
  messageText: string,
  adminMessageId: number
): Promise<void> {
  const ticket = await getTicketById(ticketId);
  if (!ticket) throw new Error("Ticket not found");

  const { getUserById } = await import("./user");
  const user = await getUserById(ticket.user_id);
  if (!user) throw new Error("User not found");

  // Send to user
  const userMessage = await telegram.sendMessage(
    user.telegram_id,
    `📩 <b>Support Team Reply</b> (Ticket #${ticket.ticket_number}):\n\n${escapeHtml(messageText)}\n\n<i>Reply to continue conversation or use /exitticket to return to lobby</i>`,
    { parse_mode: "HTML" }
  );

  // Save message
  await saveTicketMessage(
    ticketId,
    admin.id,
    admin.telegram_id,
    messageText,
    "text",
    userMessage.message_id,
    adminMessageId
  );

  // Set user's ticket session so replies go to this ticket
  const { setTicketSession } = await import("../handlers/ticketTextHandler");
  setTicketSession(user.telegram_id, ticketId);

  logger.info(`Admin ${admin.alias} replied to ticket #${ticket.ticket_number}`, {
    ticketId,
    adminId: admin.id,
  });
}

/**
 * Delete all messages in ticket topic
 */
export async function deleteTicketTopicMessages(
  telegram: Telegram,
  ticket: SupportTicket
): Promise<void> {
  const { config } = await import("../../utils/config");
  const messages = await getTicketMessages(ticket.id);

  const chatId = parseInt(config.adminGroupChatId);
  let deletedCount = 0;

  for (const msg of messages) {
    if (msg.admin_telegram_message_id) {
      try {
        await telegram.deleteMessage(chatId, msg.admin_telegram_message_id);
        deletedCount++;
        // Add small delay to avoid rate limiting
        await new Promise((resolve) => setTimeout(resolve, 50));
      } catch (error) {
        // Message likely too old or already deleted
        logger.debug(
          `Failed to delete message ${msg.admin_telegram_message_id}`,
          { error }
        );
      }
    }
  }

  // Delete initial topic message
  if (ticket.topic_message_id) {
    try {
      await telegram.deleteMessage(chatId, ticket.topic_message_id);
      deletedCount++;
    } catch (error) {
      logger.debug("Failed to delete topic initial message", { error });
    }
  }

  logger.info(
    `Deleted ${deletedCount} messages from ticket #${ticket.ticket_number} topic`,
    { ticketId: ticket.id, deletedCount }
  );
}

/**
 * Format topic name for forum
 */
function formatTopicName(
  ticketNumber: number,
  user: User,
  categoryIcon: string
): string {
  const alias = user.alias || "Unknown";
  const username = user.username ? `@${user.username}` : "No Username";
  return `${categoryIcon} #${ticketNumber} ${alias} - ${username}`;
}

/**
 * Format ticket details message for admin topic
 */
function formatTicketDetailsMessage(
  ticket: SupportTicket,
  user: User,
  categoryInfo: { icon: string; label: string }
): string {
  return (
    `🎫 <b>New Support Ticket #${ticket.ticket_number}</b>\n\n` +
    `👤 <b>User:</b> ${escapeHtml(user.alias!)} (@${user.username || "none"})\n` +
    `📧 <b>User ID:</b> ${user.id}\n` +
    `📱 <b>Telegram ID:</b> ${user.telegram_id}\n` +
    `🏷️ <b>Category:</b> ${categoryInfo.icon} ${categoryInfo.label}\n` +
    `📅 <b>Created:</b> ${new Date(ticket.created_at).toLocaleString()}\n\n` +
    `<i>Messages from the user will appear below.</i>`
  );
}
