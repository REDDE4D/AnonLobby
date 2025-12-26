import { Composer, Markup } from "telegraf";
import { BotContext } from "../../middleware/auth";
import { logger } from "../../../utils/logger";
import {
  hasModerationPermission,
  safeAnswerCallback,
  safeEditMessageText,
} from "./shared/helpers";
import {
  createTicket,
  getTicketById,
  assignTicket,
  resolveTicket,
  closeTicket,
  reopenTicket,
  deleteTicketTopicMessages,
  getUserActiveTickets,
} from "../../services/ticketService";
import { setTicketSession, clearTicketSession } from "../ticketTextHandler";
import { TICKET_CATEGORIES, TicketCategory } from "../../../types/ticket";
import { config } from "../../../utils/config";

export const ticketCallbacks = new Composer<BotContext>();

/**
 * Start ticket creation (from help menu button)
 * Same as /ticket command
 */
ticketCallbacks.action("ticket_start", async (ctx) => {
  const user = ctx.dbUser!;

  if (!user.alias) {
    await safeAnswerCallback(ctx, "Please set your alias first with /start");
    return;
  }

  // Check if user has existing open tickets
  const activeTickets = await getUserActiveTickets(user.id);

  // Limit: Max 3 open tickets per user
  if (activeTickets.length >= 3) {
    await safeAnswerCallback(ctx, "You have reached the ticket limit", true);
    await ctx.reply(
      `⚠️ <b>Ticket Limit Reached</b>\n\n` +
        `You already have ${activeTickets.length} open ticket(s).\n` +
        `Please wait for a response or close existing tickets before creating a new one.\n\n` +
        `Use /mytickets to view your tickets.`,
      { parse_mode: "HTML" }
    );
    return;
  }

  // Display category selection
  const buttons = Object.entries(TICKET_CATEGORIES).map(([key, cat]) => [
    Markup.button.callback(`${cat.icon} ${cat.label}`, `ticket_create:${key}`),
  ]);

  buttons.push([Markup.button.callback("❌ Cancel", "ticket_cancel")]);

  await safeAnswerCallback(ctx);
  await ctx.reply(
    `🎫 <b>Create Support Ticket</b>\n\n` + `Select a category for your ticket:`,
    {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
    }
  );
});

/**
 * Create ticket with selected category
 * Format: ticket_create:category_key
 */
ticketCallbacks.action(/^ticket_create:(.+)$/, async (ctx) => {
  const categoryKey = ctx.match[1] as TicketCategory;
  const user = ctx.dbUser!;

  // Validate category
  if (!(categoryKey in TICKET_CATEGORIES)) {
    await safeAnswerCallback(ctx, "Invalid category", true);
    return;
  }

  const categoryInfo = TICKET_CATEGORIES[categoryKey];

  try {
    // Create ticket without initial message (user can add it later)
    const ticket = await createTicket(user.id, categoryKey);

    // Set user's ticket session
    setTicketSession(user.telegram_id, ticket.id);

    await safeAnswerCallback(ctx, "Ticket created!");
    await safeEditMessageText(
      ctx,
      `✅ <b>Ticket #${ticket.ticket_number} Created</b>\n\n` +
        `<b>Category:</b> ${categoryInfo.icon} ${categoryInfo.label}\n\n` +
        `Your ticket has been created and sent to the support team.\n\n` +
        `You can now send messages and they will be forwarded to the support team.\n` +
        `Use /exitticket when you want to return to lobby chat.`,
      { parse_mode: "HTML" }
    );

    logger.info(`User ${user.alias} created ticket #${ticket.ticket_number}`, {
      userId: user.id,
      ticketId: ticket.id,
      category: categoryKey,
    });
  } catch (error) {
    logger.error("Failed to create ticket", {
      error,
      userId: user.id,
      category: categoryKey,
    });
    await safeAnswerCallback(ctx, "Failed to create ticket", true);
    await ctx.reply("❌ Failed to create ticket. Please try again later.");
  }
});

/**
 * Continue an existing ticket
 * Format: ticket_continue:ticketId
 */
ticketCallbacks.action(/^ticket_continue:(\d+)$/, async (ctx) => {
  const ticketId = parseInt(ctx.match[1]);
  const user = ctx.dbUser!;

  try {
    const ticket = await getTicketById(ticketId);

    if (!ticket) {
      await safeAnswerCallback(ctx, "Ticket not found", true);
      return;
    }

    // Verify ticket belongs to user
    if (ticket.user_id !== user.id) {
      await safeAnswerCallback(ctx, "Unauthorized", true);
      return;
    }

    // Check if ticket is closed
    if (ticket.status === "closed") {
      await safeAnswerCallback(ctx, "Ticket is closed", true);
      await ctx.reply(
        `🔒 <b>Ticket Closed</b>\n\n` +
          `Ticket #${ticket.ticket_number} is closed.\n` +
          `Create a new ticket with /ticket if you need further assistance.`,
        { parse_mode: "HTML" }
      );
      return;
    }

    // Set ticket session
    setTicketSession(user.telegram_id, ticketId);

    const categoryInfo = TICKET_CATEGORIES[ticket.category];

    await safeAnswerCallback(ctx, "Ticket session activated");
    await ctx.reply(
      `🎫 <b>Ticket #${ticket.ticket_number}</b>\n\n` +
        `<b>Category:</b> ${categoryInfo.icon} ${categoryInfo.label}\n` +
        `<b>Status:</b> ${getStatusEmoji(ticket.status)} ${ticket.status.charAt(0).toUpperCase() + ticket.status.slice(1)}\n\n` +
        `You can now send messages and they will be forwarded to the support team.\n` +
        `Use /exitticket to return to lobby chat.`,
      { parse_mode: "HTML" }
    );

    logger.info(`User ${user.alias} continued ticket #${ticket.ticket_number}`, {
      userId: user.id,
      ticketId,
    });
  } catch (error) {
    logger.error("Failed to continue ticket", {
      error,
      userId: user.id,
      ticketId,
    });
    await safeAnswerCallback(ctx, "Error", true);
  }
});

/**
 * Cancel ticket creation
 */
ticketCallbacks.action("ticket_cancel", async (ctx) => {
  await safeAnswerCallback(ctx, "Cancelled");
  await safeEditMessageText(ctx, "❌ Ticket creation cancelled.", {
    parse_mode: "HTML",
  });
});

/**
 * Assign ticket to admin
 * Format: ticket_assign:ticketId
 */
ticketCallbacks.action(/^ticket_assign:(\d+)$/, async (ctx) => {
  const ticketId = parseInt(ctx.match[1]);
  const admin = ctx.dbUser!;

  if (!hasModerationPermission(admin)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized", true);
    return;
  }

  try {
    const ticket = await assignTicket(ticketId, admin.id);
    await safeAnswerCallback(ctx, `✅ Ticket assigned to you`);

    logger.info(`Admin ${admin.alias} assigned ticket #${ticket.ticket_number}`, {
      adminId: admin.id,
      ticketId,
    });
  } catch (error) {
    logger.error("Error assigning ticket", { error, ticketId, adminId: admin.id });
    await safeAnswerCallback(ctx, "❌ Error assigning ticket", true);
  }
});

/**
 * Resolve ticket
 * Format: ticket_resolve:ticketId
 */
ticketCallbacks.action(/^ticket_resolve:(\d+)$/, async (ctx) => {
  const ticketId = parseInt(ctx.match[1]);
  const admin = ctx.dbUser!;

  if (!hasModerationPermission(admin)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized", true);
    return;
  }

  try {
    const ticket = await resolveTicket(ticketId);
    await safeAnswerCallback(ctx, `✅ Ticket marked as resolved`);

    // Notify user
    const { getUserById } = await import("../../services/user");
    const user = await getUserById(ticket.user_id);

    if (user) {
      try {
        await ctx.telegram.sendMessage(
          user.telegram_id,
          `✅ <b>Ticket #${ticket.ticket_number} Resolved</b>\n\n` +
            `Your support ticket has been marked as resolved.\n\n` +
            `If your issue is not fully resolved, you can reply to continue the conversation.`,
          { parse_mode: "HTML" }
        );
      } catch (sendError) {
        logger.debug("Failed to notify user about ticket resolution", {
          error: sendError,
          userId: user.id,
        });
      }
    }

    logger.info(`Admin ${admin.alias} resolved ticket #${ticket.ticket_number}`, {
      adminId: admin.id,
      ticketId,
    });
  } catch (error) {
    logger.error("Error resolving ticket", { error, ticketId });
    await safeAnswerCallback(ctx, "❌ Error", true);
  }
});

/**
 * Close ticket
 * Format: ticket_close:ticketId
 */
ticketCallbacks.action(/^ticket_close:(\d+)$/, async (ctx) => {
  const ticketId = parseInt(ctx.match[1]);
  const admin = ctx.dbUser!;

  if (!hasModerationPermission(admin)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized", true);
    return;
  }

  try {
    const ticket = await closeTicket(ticketId, admin.id);
    await safeAnswerCallback(ctx, `✅ Ticket #${ticket.ticket_number} closed`);

    // Close the forum topic
    try {
      if (ticket.topic_id) {
        await ctx.telegram.closeForumTopic(
          parseInt(config.adminGroupChatId),
          ticket.topic_id
        );
      }
    } catch (topicError) {
      logger.debug("Failed to close forum topic", {
        error: topicError,
        ticketId,
        topicId: ticket.topic_id,
      });
    }

    // Delete all messages in topic
    await deleteTicketTopicMessages(ctx.telegram, ticket);

    // Notify user
    const { getUserById } = await import("../../services/user");
    const user = await getUserById(ticket.user_id);

    if (user) {
      // Clear user's ticket session
      clearTicketSession(user.telegram_id);

      try {
        const categoryInfo = TICKET_CATEGORIES[ticket.category];
        await ctx.telegram.sendMessage(
          user.telegram_id,
          `🔒 <b>Ticket #${ticket.ticket_number} Closed</b>\n\n` +
            `Your support ticket has been closed by the admin team.\n\n` +
            `<b>Category:</b> ${categoryInfo.label}\n` +
            `<b>Status:</b> Closed\n\n` +
            `If you need further assistance, create a new ticket with /ticket`,
          { parse_mode: "HTML" }
        );
      } catch (sendError) {
        logger.debug("Failed to notify user about ticket closure", {
          error: sendError,
          userId: user.id,
        });
      }
    }

    logger.info(`Admin ${admin.alias} closed ticket #${ticket.ticket_number}`, {
      adminId: admin.id,
      ticketId,
    });
  } catch (error) {
    logger.error("Error closing ticket", { error, ticketId });
    await safeAnswerCallback(ctx, "❌ Error closing ticket", true);
  }
});

/**
 * Reopen ticket
 * Format: ticket_reopen:ticketId
 */
ticketCallbacks.action(/^ticket_reopen:(\d+)$/, async (ctx) => {
  const ticketId = parseInt(ctx.match[1]);
  const admin = ctx.dbUser!;

  if (!hasModerationPermission(admin)) {
    await safeAnswerCallback(ctx, "⛔ Unauthorized", true);
    return;
  }

  try {
    const ticket = await reopenTicket(ticketId);
    await safeAnswerCallback(ctx, `✅ Ticket #${ticket.ticket_number} reopened`);

    // Reopen the forum topic if it exists
    try {
      if (ticket.topic_id) {
        await ctx.telegram.reopenForumTopic(
          parseInt(config.adminGroupChatId),
          ticket.topic_id
        );
      }
    } catch (topicError) {
      logger.debug("Failed to reopen forum topic", {
        error: topicError,
        ticketId,
        topicId: ticket.topic_id,
      });
    }

    // Notify user
    const { getUserById } = await import("../../services/user");
    const user = await getUserById(ticket.user_id);

    if (user) {
      try {
        await ctx.telegram.sendMessage(
          user.telegram_id,
          `🔓 <b>Ticket #${ticket.ticket_number} Reopened</b>\n\n` +
            `Your support ticket has been reopened.\n` +
            `You can continue the conversation.`,
          { parse_mode: "HTML" }
        );
      } catch (sendError) {
        logger.debug("Failed to notify user about ticket reopening", {
          error: sendError,
          userId: user.id,
        });
      }
    }

    logger.info(`Admin ${admin.alias} reopened ticket #${ticket.ticket_number}`, {
      adminId: admin.id,
      ticketId,
    });
  } catch (error) {
    logger.error("Error reopening ticket", { error, ticketId });
    await safeAnswerCallback(ctx, "❌ Error", true);
  }
});

/**
 * Get status emoji
 */
function getStatusEmoji(status: string): string {
  const emojis: Record<string, string> = {
    open: "🆕",
    assigned: "👤",
    resolved: "✅",
    closed: "🔒",
  };
  return emojis[status] || "❓";
}
