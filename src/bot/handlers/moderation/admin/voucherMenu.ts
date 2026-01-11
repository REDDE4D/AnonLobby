import { Composer, Markup } from "telegraf";
import { BotContext } from "../../../middleware/auth";
import { logger } from "../../../../utils/logger";
import {
  createVouchers,
  listVouchers,
  getVoucherRedemptionHistory,
  getVoucherStats,
} from "../../../services/voucherService";
import {
  logVoucherGenerated,
} from "../../../../utils/auditLog";

export const voucherMenuHandler = new Composer<BotContext>();

// Session storage for interactive flows
const voucherGenerationSessions = new Map<number, {
  step: 'count' | 'expiry' | 'notes';
  count?: number;
  expiresInDays?: number;
  notes?: string;
}>();

const voucherRevokeSessions = new Map<number, { awaitingCode: boolean }>();
const voucherInfoSessions = new Map<number, { awaitingCode: boolean }>();

/**
 * /voucher command - Main voucher management menu
 */
voucherMenuHandler.command("voucher", async (ctx) => {
  const user = ctx.dbUser!;

  if (user.role !== "admin") {
    await ctx.reply("❌ This command is only available to administrators.");
    return;
  }

  try {
    const stats = await getVoucherStats();

    let message = "🎟️ <b>Voucher Management</b>\n\n";
    message += "<b>📊 Statistics:</b>\n";
    message += `  • Unused: ${stats.unused || 0}\n`;
    message += `  • Redeemed: ${stats.redeemed || 0}\n`;
    message += `  • Revoked: ${stats.revoked || 0}\n`;
    message += `  • Expired: ${stats.expired || 0}\n\n`;
    message += "━━━━━━━━━━━━━━━━━━━━\n\n";
    message += "<i>Select an option below:</i>";

    const buttons = [
      [Markup.button.callback("🎟️ Generate Vouchers", "voucher_menu:generate")],
      [Markup.button.callback("📋 List Vouchers", "voucher_menu:list:unused:1")],
      [
        Markup.button.callback("🔍 View Voucher Info", "voucher_menu:info"),
        Markup.button.callback("🚫 Revoke Voucher", "voucher_menu:revoke"),
      ],
      [Markup.button.callback("📜 Redemption History", "voucher_menu:history")],
      [Markup.button.callback("❌ Close", "voucher_menu:close")],
    ];

    await ctx.reply(message, {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
    });

    logger.info(`Admin ${user.alias} opened voucher menu`, {
      userId: user.id,
    });
  } catch (error) {
    logger.error("Error showing voucher menu", { error, userId: user.id });
    await ctx.reply("❌ An error occurred. Please try again.");
  }
});

/**
 * Handle "Close" button
 */
voucherMenuHandler.action("voucher_menu:close", async (ctx) => {
  const userId = ctx.from?.id;
  if (userId) {
    voucherGenerationSessions.delete(userId);
    voucherRevokeSessions.delete(userId);
    voucherInfoSessions.delete(userId);
  }

  await ctx.answerCbQuery("Menu closed");
  await ctx.deleteMessage().catch(() => {});
});

/**
 * Handle "Generate Vouchers" button
 */
voucherMenuHandler.action("voucher_menu:generate", async (ctx) => {
  const user = ctx.dbUser!;
  const userId = ctx.from?.id;

  if (!userId) return;

  try {
    await ctx.answerCbQuery();

    // Start generation flow
    voucherGenerationSessions.set(userId, { step: 'count' });

    let message = "🎟️ <b>Generate Vouchers</b>\n\n";
    message += "<b>Step 1/3:</b> How many vouchers to generate?\n\n";
    message += "<i>💡 Select a quantity or enter a custom number (1-100)</i>";

    const buttons = [
      [
        Markup.button.callback("1", "voucher_gen:count:1"),
        Markup.button.callback("5", "voucher_gen:count:5"),
        Markup.button.callback("10", "voucher_gen:count:10"),
      ],
      [
        Markup.button.callback("25", "voucher_gen:count:25"),
        Markup.button.callback("50", "voucher_gen:count:50"),
        Markup.button.callback("100", "voucher_gen:count:100"),
      ],
      [
        Markup.button.callback("« Back to Menu", "voucher_menu:back"),
        Markup.button.callback("❌ Cancel", "voucher_menu:close"),
      ],
    ];

    await ctx.editMessageText(message, {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
    });
  } catch (error) {
    logger.error("Error in generate vouchers menu", { error, userId: user.id });
    await ctx.answerCbQuery("❌ An error occurred");
  }
});

/**
 * Handle voucher count selection
 */
voucherMenuHandler.action(/^voucher_gen:count:(\d+)$/, async (ctx) => {
  const user = ctx.dbUser!;
  const userId = ctx.from?.id;
  const count = parseInt(ctx.match[1], 10);

  if (!userId) return;

  try {
    await ctx.answerCbQuery();

    const session = voucherGenerationSessions.get(userId);
    if (!session) return;

    session.count = count;
    session.step = 'expiry';
    voucherGenerationSessions.set(userId, session);

    let message = "🎟️ <b>Generate Vouchers</b>\n\n";
    message += `<b>Quantity:</b> ${count}\n\n`;
    message += "<b>Step 2/3:</b> Expiration period?\n\n";
    message += "<i>💡 Select how long vouchers will be valid</i>";

    const buttons = [
      [
        Markup.button.callback("1 day", "voucher_gen:expiry:1"),
        Markup.button.callback("7 days", "voucher_gen:expiry:7"),
        Markup.button.callback("30 days", "voucher_gen:expiry:30"),
      ],
      [
        Markup.button.callback("90 days", "voucher_gen:expiry:90"),
        Markup.button.callback("Never expires", "voucher_gen:expiry:never"),
      ],
      [
        Markup.button.callback("« Back", "voucher_menu:generate"),
        Markup.button.callback("❌ Cancel", "voucher_menu:close"),
      ],
    ];

    await ctx.editMessageText(message, {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
    });
  } catch (error) {
    logger.error("Error setting voucher count", { error, userId: user.id });
    await ctx.answerCbQuery("❌ An error occurred");
  }
});

/**
 * Handle expiry selection
 */
voucherMenuHandler.action(/^voucher_gen:expiry:(.+)$/, async (ctx) => {
  const user = ctx.dbUser!;
  const userId = ctx.from?.id;
  const expiryArg = ctx.match[1];

  if (!userId) return;

  try {
    await ctx.answerCbQuery();

    const session = voucherGenerationSessions.get(userId);
    if (!session) return;

    session.expiresInDays = expiryArg === 'never' ? undefined : parseInt(expiryArg, 10);
    session.step = 'notes';
    voucherGenerationSessions.set(userId, session);

    const expiryText = session.expiresInDays ? `${session.expiresInDays} days` : "Never";

    let message = "🎟️ <b>Generate Vouchers</b>\n\n";
    message += `<b>Quantity:</b> ${session.count}\n`;
    message += `<b>Expires:</b> ${expiryText}\n\n`;
    message += "<b>Step 3/3:</b> Add notes? (Optional)\n\n";
    message += "<i>💡 You can skip notes or type a description for these vouchers</i>";

    const buttons = [
      [Markup.button.callback("⏭️ Skip Notes", "voucher_gen:notes:skip")],
      [
        Markup.button.callback("« Back", "voucher_gen:back_expiry"),
        Markup.button.callback("❌ Cancel", "voucher_menu:close"),
      ],
    ];

    await ctx.editMessageText(message, {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
    });
  } catch (error) {
    logger.error("Error setting voucher expiry", { error, userId: user.id });
    await ctx.answerCbQuery("❌ An error occurred");
  }
});

/**
 * Handle skip notes or generate
 */
voucherMenuHandler.action("voucher_gen:notes:skip", async (ctx) => {
  const user = ctx.dbUser!;
  const userId = ctx.from?.id;

  if (!userId) return;

  try {
    await ctx.answerCbQuery("Generating vouchers...");

    const session = voucherGenerationSessions.get(userId);
    if (!session || !session.count) return;

    // Generate vouchers
    const vouchers = await createVouchers({
      createdByUserId: user.id,
      count: session.count,
      expiresInDays: session.expiresInDays,
      notes: session.notes,
    });

    // Clear session
    voucherGenerationSessions.delete(userId);

    // Build success message
    const expiryText = session.expiresInDays ? `${session.expiresInDays} days` : "Never";

    let message = "✅ <b>Vouchers Generated!</b>\n\n";
    message += `<b>📊 Details:</b>\n`;
    message += `  • Count: ${vouchers.length}\n`;
    message += `  • Expires: ${expiryText}\n\n`;
    message += `<b>🎟️ Voucher Codes:</b>\n\n`;

    for (const voucher of vouchers) {
      message += `<code>${voucher.code}</code>\n`;
    }

    message += `\n<i>💡 Share these codes with users to redeem free archive access.</i>`;

    const buttons = [
      [Markup.button.callback("🎟️ Generate More", "voucher_menu:generate")],
      [Markup.button.callback("« Back to Menu", "voucher_menu:back")],
    ];

    await ctx.editMessageText(message, {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
    });

    logger.info(`Admin ${user.alias} generated ${vouchers.length} vouchers`, {
      userId: user.id,
      count: vouchers.length,
      expiresInDays: session.expiresInDays,
    });

    // Log to audit trail
    await logVoucherGenerated(
      user.alias || "Unknown",
      user.id,
      vouchers.length,
      session.expiresInDays,
      vouchers.map((v) => v.code)
    );
  } catch (error) {
    logger.error("Error generating vouchers", { error, userId: user.id });
    await ctx.answerCbQuery("❌ An error occurred");
  }
});

/**
 * Handle "Back to Menu" button
 */
voucherMenuHandler.action("voucher_menu:back", async (ctx) => {
  const user = ctx.dbUser!;
  const userId = ctx.from?.id;

  if (userId) {
    voucherGenerationSessions.delete(userId);
    voucherRevokeSessions.delete(userId);
    voucherInfoSessions.delete(userId);
  }

  try {
    await ctx.answerCbQuery();

    const stats = await getVoucherStats();

    let message = "🎟️ <b>Voucher Management</b>\n\n";
    message += "<b>📊 Statistics:</b>\n";
    message += `  • Unused: ${stats.unused || 0}\n`;
    message += `  • Redeemed: ${stats.redeemed || 0}\n`;
    message += `  • Revoked: ${stats.revoked || 0}\n`;
    message += `  • Expired: ${stats.expired || 0}\n\n`;
    message += "━━━━━━━━━━━━━━━━━━━━\n\n";
    message += "<i>Select an option below:</i>";

    const buttons = [
      [Markup.button.callback("🎟️ Generate Vouchers", "voucher_menu:generate")],
      [Markup.button.callback("📋 List Vouchers", "voucher_menu:list:unused:1")],
      [
        Markup.button.callback("🔍 View Voucher Info", "voucher_menu:info"),
        Markup.button.callback("🚫 Revoke Voucher", "voucher_menu:revoke"),
      ],
      [Markup.button.callback("📜 Redemption History", "voucher_menu:history")],
      [Markup.button.callback("❌ Close", "voucher_menu:close")],
    ];

    await ctx.editMessageText(message, {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
    });
  } catch (error) {
    logger.error("Error returning to menu", { error, userId: user.id });
    await ctx.answerCbQuery("❌ An error occurred");
  }
});

/**
 * Handle "List Vouchers" button
 */
voucherMenuHandler.action(/^voucher_menu:list:(.+):(\d+)$/, async (ctx) => {
  const user = ctx.dbUser!;
  const statusFilter = ctx.match[1];
  const page = parseInt(ctx.match[2], 10);

  try {
    await ctx.answerCbQuery();

    const status: "unused" | "redeemed" | "revoked" | "expired" | undefined =
      statusFilter === "all" || !["unused", "redeemed", "revoked", "expired"].includes(statusFilter)
        ? undefined
        : (statusFilter as any);

    const limit = 10;
    const offset = (page - 1) * limit;

    const vouchers = await listVouchers({
      status,
      limit: limit + 1,
      offset,
    });

    const hasNextPage = vouchers.length > limit;
    const displayVouchers = vouchers.slice(0, limit);

    if (displayVouchers.length === 0) {
      await ctx.editMessageText(
        `📋 <b>No Vouchers Found</b>\n\n` +
          `${status ? `Filter: ${status}` : "Showing all vouchers"}\n\n` +
          `<i>Use "Generate Vouchers" to create new vouchers.</i>`,
        {
          parse_mode: "HTML",
          reply_markup: Markup.inlineKeyboard([
            [Markup.button.callback("« Back to Menu", "voucher_menu:back")],
          ]).reply_markup,
        }
      );
      return;
    }

    const stats = await getVoucherStats();

    let message = `📋 <b>Voucher List</b>\n\n`;
    message += `<b>📊 Stats:</b> Unused: ${stats.unused || 0} | Redeemed: ${stats.redeemed || 0}\n`;
    message += `<b>Filter:</b> ${status || "all"} | <b>Page:</b> ${page}\n`;
    message += `━━━━━━━━━━━━━━━━━━━━\n\n`;

    const statusEmoji: Record<string, string> = {
      unused: "🟢",
      redeemed: "✅",
      revoked: "❌",
      expired: "⏰",
    };

    for (const voucher of displayVouchers) {
      const emoji = statusEmoji[voucher.status] || "❓";
      let displayCode = voucher.code;
      if (voucher.status === "unused") {
        const parts = voucher.code.split("-");
        displayCode = `${parts[0]}-****-${parts[2]}`;
      }

      message += `${emoji} <code>${displayCode}</code> (${voucher.status})`;
      if (voucher.expires_at) {
        const expiresAt = new Date(voucher.expires_at);
        message += `\n   Expires: ${expiresAt.toLocaleDateString()}`;
      }
      message += `\n`;
    }

    const buttons: any[][] = [];

    // Pagination
    const paginationRow: any[] = [];
    if (page > 1) {
      paginationRow.push(
        Markup.button.callback("« Prev", `voucher_menu:list:${statusFilter}:${page - 1}`)
      );
    }
    if (hasNextPage) {
      paginationRow.push(
        Markup.button.callback("Next »", `voucher_menu:list:${statusFilter}:${page + 1}`)
      );
    }
    if (paginationRow.length > 0) {
      buttons.push(paginationRow);
    }

    // Filters
    buttons.push([
      Markup.button.callback("All", "voucher_menu:list:all:1"),
      Markup.button.callback("Unused", "voucher_menu:list:unused:1"),
      Markup.button.callback("Redeemed", "voucher_menu:list:redeemed:1"),
    ]);

    buttons.push([Markup.button.callback("« Back to Menu", "voucher_menu:back")]);

    await ctx.editMessageText(message, {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
    });
  } catch (error) {
    logger.error("Error listing vouchers", { error, userId: user.id });
    await ctx.answerCbQuery("❌ An error occurred");
  }
});

/**
 * Handle "View Voucher Info" button
 */
voucherMenuHandler.action("voucher_menu:info", async (ctx) => {
  const userId = ctx.from?.id;

  if (!userId) return;

  try {
    await ctx.answerCbQuery();

    voucherInfoSessions.set(userId, { awaitingCode: true });

    await ctx.editMessageText(
      "🔍 <b>View Voucher Info</b>\n\n" +
        "Please type the voucher code you want to view.\n\n" +
        "<i>Format: XXXX-XXXX-XXXX</i>",
      {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard([
          [Markup.button.callback("« Back to Menu", "voucher_menu:back")],
          [Markup.button.callback("❌ Cancel", "voucher_menu:close")],
        ]).reply_markup,
      }
    );
  } catch (error) {
    await ctx.answerCbQuery("❌ An error occurred");
  }
});

/**
 * Handle "Revoke Voucher" button
 */
voucherMenuHandler.action("voucher_menu:revoke", async (ctx) => {
  const userId = ctx.from?.id;

  if (!userId) return;

  try {
    await ctx.answerCbQuery();

    voucherRevokeSessions.set(userId, { awaitingCode: true });

    await ctx.editMessageText(
      "🚫 <b>Revoke Voucher</b>\n\n" +
        "Please type the voucher code you want to revoke.\n\n" +
        "<i>⚠️ Only unused vouchers can be revoked.\nFormat: XXXX-XXXX-XXXX</i>",
      {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard([
          [Markup.button.callback("« Back to Menu", "voucher_menu:back")],
          [Markup.button.callback("❌ Cancel", "voucher_menu:close")],
        ]).reply_markup,
      }
    );
  } catch (error) {
    await ctx.answerCbQuery("❌ An error occurred");
  }
});

/**
 * Handle "Redemption History" button
 */
voucherMenuHandler.action("voucher_menu:history", async (ctx) => {
  const user = ctx.dbUser!;

  try {
    await ctx.answerCbQuery();

    const history = await getVoucherRedemptionHistory(20);

    if (history.length === 0) {
      await ctx.editMessageText(
        `📜 <b>No Redemption History</b>\n\n<i>No vouchers have been redeemed yet.</i>`,
        {
          parse_mode: "HTML",
          reply_markup: Markup.inlineKeyboard([
            [Markup.button.callback("« Back to Menu", "voucher_menu:back")],
          ]).reply_markup,
        }
      );
      return;
    }

    let message = `📜 <b>Voucher Redemption History</b>\n\n`;
    message += `<b>Last ${history.length} redemptions:</b>\n`;
    message += `━━━━━━━━━━━━━━━━━━━━\n\n`;

    for (const redemption of history.slice(0, 10)) {
      message += `🎟️ <code>${redemption.code}</code>\n`;
      message += `  • By: ${redemption.redeemer_alias || "Unknown"}\n`;
      message += `  • Date: ${new Date(redemption.redeemed_at).toLocaleDateString()}\n\n`;
    }

    await ctx.editMessageText(message, {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [Markup.button.callback("« Back to Menu", "voucher_menu:back")],
      ]).reply_markup,
    });
  } catch (error) {
    logger.error("Error viewing redemption history", { error, userId: user.id });
    await ctx.answerCbQuery("❌ An error occurred");
  }
});

// Export session maps for text input handler
export { voucherGenerationSessions, voucherRevokeSessions, voucherInfoSessions };
