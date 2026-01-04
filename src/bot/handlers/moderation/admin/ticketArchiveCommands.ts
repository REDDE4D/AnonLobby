import { Composer } from "telegraf";
import { BotContext } from "../../../middleware/auth";
import { logger } from "../../../../utils/logger";
import { isMod, isAdmin } from "../shared";
import { escapeHtml } from "../../../../utils/telegram";

export const ticketArchiveCommandsHandler = new Composer<BotContext>();

/**
 * /listtickets command - List all support tickets (mod/admin only)
 */
ticketArchiveCommandsHandler.command("listtickets", async (ctx) => {
  if (!isMod(ctx)) {
    await ctx.reply("❌ This command is only available to mods and admins.");
    return;
  }

  try {
    const { getAllTickets } = await import("../../../services/ticketService");
    const { TICKET_CATEGORIES } = await import("../../../../types/ticket");
    const { getUserById } = await import("../../../services/user");

    const tickets = await getAllTickets();

    // Group by status
    const openTickets = tickets.filter((t) => t.status === "open");
    const assignedTickets = tickets.filter((t) => t.status === "assigned");
    const resolvedTickets = tickets.filter((t) => t.status === "resolved");

    let message = `🎫 <b>All Support Tickets</b>\n\n`;
    message += `📂 Open: ${openTickets.length}\n`;
    message += `👤 Assigned: ${assignedTickets.length}\n`;
    message += `✅ Resolved: ${resolvedTickets.length}\n\n`;

    if (openTickets.length > 0) {
      message += `<b>🆕 Unassigned Tickets:</b>\n`;
      for (const ticket of openTickets.slice(0, 10)) {
        const category = TICKET_CATEGORIES[ticket.category];
        const ticketUser = await getUserById(ticket.user_id);
        message += `${category.icon} #${ticket.ticket_number} - ${escapeHtml(
          ticketUser?.alias || "Unknown"
        )}\n`;
        message += `   Created: ${new Date(
          ticket.created_at
        ).toLocaleDateString()}\n`;
      }
      if (openTickets.length > 10) {
        message += `\n<i>...and ${openTickets.length - 10} more</i>\n`;
      }
    }

    if (assignedTickets.length > 0) {
      message += `\n<b>👤 Assigned Tickets:</b>\n`;
      for (const ticket of assignedTickets.slice(0, 5)) {
        const category = TICKET_CATEGORIES[ticket.category];
        const ticketUser = await getUserById(ticket.user_id);
        const assignedUser = ticket.assigned_to_user_id
          ? await getUserById(ticket.assigned_to_user_id)
          : null;
        message += `${category.icon} #${ticket.ticket_number} - ${escapeHtml(
          ticketUser?.alias || "Unknown"
        )}\n`;
        message += `   Assigned to: ${escapeHtml(
          assignedUser?.alias || "Unknown"
        )}\n`;
      }
      if (assignedTickets.length > 5) {
        message += `\n<i>...and ${assignedTickets.length - 5} more</i>\n`;
      }
    }

    if (tickets.length === 0) {
      message += `\n<i>No tickets found.</i>`;
    }

    await ctx.reply(message, { parse_mode: "HTML" });

    logger.info(`Admin ${ctx.dbUser!.alias} listed all tickets`, {
      adminId: ctx.dbUser!.id,
      totalTickets: tickets.length,
    });
  } catch (error) {
    logger.error("Failed to list tickets", {
      error,
      adminId: ctx.dbUser!.id,
    });
    await ctx.reply("❌ Failed to retrieve tickets. Please try again later.");
  }
});

/**
 * /archive command - retrieve all lobby files with filtering (admin only)
 */
ticketArchiveCommandsHandler.command("archive", async (ctx) => {
  if (!isAdmin(ctx)) {
    await ctx.reply("❌ This command is only available to admins.");
    return;
  }

  const user = ctx.dbUser!;

  try {
    const { getArchiveFileCounts } = await import(
      "../../../services/archiveService"
    );
    const { Markup } = await import("telegraf");

    // Get file counts by type
    const counts = await getArchiveFileCounts();

    // Calculate total
    const total = Object.values(counts).reduce((a, b) => a + b, 0);

    if (total === 0) {
      await ctx.reply(
        "📁 <b>Archive Empty</b>\n\n" +
          "No media files have been sent to the lobby yet.",
        { parse_mode: "HTML" }
      );
      return;
    }

    // Build message with counts
    let message = "📁 <b>Media Archive</b>\n\n";
    message += "<b>File Counts by Type:</b>\n\n";
    message += `📸 Photos: ${counts.photo || 0}\n`;
    message += `🎥 Videos: ${counts.video || 0}\n`;
    message += `📄 Documents: ${counts.document || 0}\n`;
    message += `🎵 Audio: ${counts.audio || 0}\n`;
    message += `🎙️ Voice: ${counts.voice || 0}\n`;
    message += `🎬 GIFs: ${counts.animation || 0}\n`;
    message += `📹 Video Notes: ${counts.video_note || 0}\n`;
    message += `🎨 Stickers: ${counts.sticker || 0}\n\n`;
    message += `━━━━━━━━━━━━━━━━━━━━\n`;
    message += `<b>Total Files:</b> ${total}\n\n`;
    message += `<i>Select a filter to download files:</i>`;

    // Create inline keyboard with filter buttons
    const keyboard = Markup.inlineKeyboard([
      [Markup.button.callback("📸 Images Only", "archive:photo")],
      [Markup.button.callback("🎥 Videos Only", "archive:video")],
      [Markup.button.callback("📄 Documents Only", "archive:document")],
      [Markup.button.callback("📁 All Media", "archive:all")],
    ]);

    await ctx.reply(message, {
      parse_mode: "HTML",
      reply_markup: keyboard.reply_markup,
    });

    logger.info(`Archive command used by ${user.alias}`, {
      adminId: user.id,
      totalFiles: total,
    });
  } catch (error) {
    logger.error("Error in /archive command", { error, adminId: user.id });
    await ctx.reply(
      "❌ An error occurred while retrieving archive statistics. Check the logs for details."
    );
  }
});
