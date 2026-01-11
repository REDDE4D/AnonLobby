import { Composer, Markup } from "telegraf";
import { BotContext } from "../../../middleware/auth";
import { logger } from "../../../../utils/logger";
import {
  createVouchers,
  listVouchers,
  getVoucherByCode,
  revokeVoucher,
  getVoucherRedemptionHistory,
  getVoucherStats,
} from "../../../services/voucherService";
import {
  logVoucherGenerated,
  logVoucherRevoked,
} from "../../../../utils/auditLog";

export const voucherCommandsHandler = new Composer<BotContext>();

/**
 * /generatevoucher [count] [expires_in_days] [notes]
 * Generate one or more voucher codes
 *
 * Examples:
 * - /generatevoucher
 * - /generatevoucher 10
 * - /generatevoucher 5 30
 * - /generatevoucher 1 7 For contest winner
 */
voucherCommandsHandler.command("generatevoucher", async (ctx) => {
  const user = ctx.dbUser!;

  // Check admin role
  if (user.role !== "admin") {
    await ctx.reply("❌ This command is only available to administrators.");
    return;
  }

  try {
    // Parse command arguments
    const args = ctx.message.text.split(/\s+/).slice(1);
    const count = args[0] ? parseInt(args[0], 10) : 1;
    const expiresInDays = args[1] ? parseInt(args[1], 10) : undefined;
    const notes = args.slice(2).join(" ") || undefined;

    // Validate count
    if (isNaN(count) || count < 1 || count > 100) {
      await ctx.reply(
        "❌ <b>Invalid Count</b>\n\n" +
          "Please specify a number between 1 and 100.\n\n" +
          "<b>Usage:</b> <code>/generatevoucher [count] [expires_in_days] [notes]</code>",
        { parse_mode: "HTML" }
      );
      return;
    }

    // Validate expiration
    if (
      expiresInDays !== undefined &&
      (isNaN(expiresInDays) || expiresInDays < 1 || expiresInDays > 365)
    ) {
      await ctx.reply(
        "❌ <b>Invalid Expiration</b>\n\n" +
          "Please specify expiration between 1 and 365 days, or omit for permanent vouchers.\n\n" +
          "<b>Usage:</b> <code>/generatevoucher [count] [expires_in_days] [notes]</code>",
        { parse_mode: "HTML" }
      );
      return;
    }

    await ctx.reply(
      `⏳ <b>Generating ${count} voucher${count > 1 ? "s" : ""}...</b>`,
      { parse_mode: "HTML" }
    );

    // Generate vouchers
    const vouchers = await createVouchers({
      createdByUserId: user.id,
      count,
      expiresInDays,
      notes,
    });

    // Build response
    let message = `✅ <b>Voucher${vouchers.length > 1 ? "s" : ""} Generated!</b>\n\n`;
    message += `<b>📊 Details:</b>\n`;
    message += `  • Count: ${vouchers.length}\n`;
    message += `  • Expires: ${expiresInDays ? `${expiresInDays} day${expiresInDays > 1 ? "s" : ""}` : "Never"}\n`;
    if (notes) {
      message += `  • Notes: ${notes}\n`;
    }
    message += `\n<b>🎟️ Voucher Codes:</b>\n\n`;

    for (const voucher of vouchers) {
      message += `<code>${voucher.code}</code>\n`;
    }

    message += `\n<i>💡 Share these codes with users to redeem free archive access.</i>`;

    await ctx.reply(message, { parse_mode: "HTML" });

    logger.info(`Admin ${user.alias} generated ${vouchers.length} vouchers`, {
      userId: user.id,
      count: vouchers.length,
      expiresInDays,
      notes,
    });

    // Log to audit trail
    await logVoucherGenerated(
      user.alias || "Unknown",
      user.id,
      vouchers.length,
      expiresInDays,
      vouchers.map((v) => v.code)
    );
  } catch (error) {
    logger.error("Error generating vouchers", { error, userId: user.id });
    await ctx.reply(
      "❌ An error occurred while generating vouchers. Please try again.",
      { parse_mode: "HTML" }
    );
  }
});

/**
 * /listvouchers [status] [page]
 * List all vouchers with optional status filter
 *
 * Examples:
 * - /listvouchers
 * - /listvouchers unused
 * - /listvouchers redeemed
 * - /listvouchers all 2
 */
voucherCommandsHandler.command("listvouchers", async (ctx) => {
  const user = ctx.dbUser!;

  // Check admin role
  if (user.role !== "admin") {
    await ctx.reply("❌ This command is only available to administrators.");
    return;
  }

  try {
    // Parse arguments
    const args = ctx.message.text.split(/\s+/).slice(1);
    const statusArg = args[0]?.toLowerCase();
    const pageArg = args[1] ? parseInt(args[1], 10) : 1;

    // Determine status filter
    let status: "unused" | "redeemed" | "revoked" | "expired" | undefined =
      undefined;

    if (statusArg && statusArg !== "all") {
      if (
        ["unused", "redeemed", "revoked", "expired"].includes(statusArg)
      ) {
        status = statusArg as "unused" | "redeemed" | "revoked" | "expired";
      } else {
        await ctx.reply(
          "❌ <b>Invalid Status</b>\n\n" +
            "Valid statuses: <code>unused</code>, <code>redeemed</code>, <code>revoked</code>, <code>expired</code>, <code>all</code>\n\n" +
            "<b>Usage:</b> <code>/listvouchers [status] [page]</code>",
          { parse_mode: "HTML" }
        );
        return;
      }
    }

    // Pagination
    const page = pageArg > 0 ? pageArg : 1;
    const limit = 20;
    const offset = (page - 1) * limit;

    // Fetch vouchers
    const vouchers = await listVouchers({
      status,
      limit: limit + 1, // Fetch one extra to check if there's a next page
      offset,
    });

    const hasNextPage = vouchers.length > limit;
    const displayVouchers = vouchers.slice(0, limit);

    if (displayVouchers.length === 0) {
      await ctx.reply(
        `📋 <b>No Vouchers Found</b>\n\n` +
          `${status ? `Filter: ${status}` : "Showing all vouchers"}\n\n` +
          `<i>Use /generatevoucher to create new vouchers.</i>`,
        { parse_mode: "HTML" }
      );
      return;
    }

    // Get stats
    const stats = await getVoucherStats();

    // Build message
    let message = `📋 <b>Voucher List</b>\n\n`;
    message += `<b>📊 Stats:</b>\n`;
    message += `  • Unused: ${stats.unused || 0}\n`;
    message += `  • Redeemed: ${stats.redeemed || 0}\n`;
    message += `  • Revoked: ${stats.revoked || 0}\n`;
    message += `  • Expired: ${stats.expired || 0}\n\n`;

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

      // Mask code for unused vouchers (security)
      let displayCode = voucher.code;
      if (voucher.status === "unused") {
        const parts = voucher.code.split("-");
        displayCode = `${parts[0]}-****-${parts[2]}`;
      }

      message += `${emoji} <code>${displayCode}</code>\n`;
      message += `  Status: ${voucher.status}\n`;

      if (voucher.expires_at) {
        const expiresAt = new Date(voucher.expires_at);
        const isExpired = expiresAt < new Date();
        message += `  Expires: ${expiresAt.toLocaleDateString()} ${isExpired ? "(expired)" : ""}\n`;
      }

      if (voucher.redeemed_by_user_id) {
        message += `  Redeemed by: ${voucher.redeemer_alias || "Unknown"}\n`;
      }

      message += `\n`;
    }

    // Pagination buttons
    const buttons: any[][] = [];

    const paginationRow: any[] = [];
    if (page > 1) {
      paginationRow.push(
        Markup.button.callback(
          "« Prev",
          `voucher_list:${status || "all"}:${page - 1}`
        )
      );
    }
    if (hasNextPage) {
      paginationRow.push(
        Markup.button.callback(
          "Next »",
          `voucher_list:${status || "all"}:${page + 1}`
        )
      );
    }

    if (paginationRow.length > 0) {
      buttons.push(paginationRow);
    }

    // Status filter buttons
    buttons.push([
      Markup.button.callback("All", `voucher_list:all:1`),
      Markup.button.callback("Unused", `voucher_list:unused:1`),
      Markup.button.callback("Redeemed", `voucher_list:redeemed:1`),
    ]);

    message += `\n<i>💡 Use /voucherinfo &lt;code&gt; to view details</i>`;

    await ctx.reply(message, {
      parse_mode: "HTML",
      reply_markup: buttons.length > 0 ? Markup.inlineKeyboard(buttons).reply_markup : undefined,
    });

    logger.info(`Admin ${user.alias} viewed voucher list`, {
      userId: user.id,
      status,
      page,
    });
  } catch (error) {
    logger.error("Error listing vouchers", { error, userId: user.id });
    await ctx.reply(
      "❌ An error occurred while listing vouchers. Please try again.",
      { parse_mode: "HTML" }
    );
  }
});

/**
 * /voucherinfo <code>
 * View detailed information about a specific voucher
 *
 * Example: /voucherinfo ABCD-EFGH-IJKL
 */
voucherCommandsHandler.command("voucherinfo", async (ctx) => {
  const user = ctx.dbUser!;

  // Check admin role
  if (user.role !== "admin") {
    await ctx.reply("❌ This command is only available to administrators.");
    return;
  }

  try {
    // Parse code from command
    const args = ctx.message.text.split(/\s+/).slice(1);
    const code = args[0];

    if (!code) {
      await ctx.reply(
        "❌ <b>Voucher Code Required</b>\n\n" +
          "<b>Usage:</b> <code>/voucherinfo &lt;code&gt;</code>\n\n" +
          "<b>Example:</b> <code>/voucherinfo ABCD-EFGH-IJKL</code>",
        { parse_mode: "HTML" }
      );
      return;
    }

    // Fetch voucher
    const voucher = await getVoucherByCode(code);

    if (!voucher) {
      await ctx.reply(
        `❌ <b>Voucher Not Found</b>\n\n` +
          `Code: <code>${code}</code>\n\n` +
          `<i>This voucher does not exist.</i>`,
        { parse_mode: "HTML" }
      );
      return;
    }

    // Build detailed message
    const statusEmoji: Record<string, string> = {
      unused: "🟢 Unused",
      redeemed: "✅ Redeemed",
      revoked: "❌ Revoked",
      expired: "⏰ Expired",
    };

    let message = `🎟️ <b>Voucher Details</b>\n\n`;
    message += `<b>Code:</b> <code>${voucher.code}</code>\n`;
    message += `<b>Status:</b> ${statusEmoji[voucher.status] || voucher.status}\n\n`;

    message += `<b>📅 Creation:</b>\n`;
    message += `  • Created by: ${voucher.creator_alias || "Unknown"}\n`;
    message += `  • Created at: ${new Date(voucher.created_at).toLocaleString()}\n\n`;

    if (voucher.expires_at) {
      const expiresAt = new Date(voucher.expires_at);
      const isExpired = expiresAt < new Date();
      message += `<b>⏰ Expiration:</b>\n`;
      message += `  • Expires at: ${expiresAt.toLocaleString()} ${isExpired ? "(expired)" : ""}\n\n`;
    } else {
      message += `<b>⏰ Expiration:</b> Never\n\n`;
    }

    if (voucher.notes) {
      message += `<b>📝 Notes:</b>\n${voucher.notes}\n\n`;
    }

    if (voucher.status === "redeemed") {
      message += `<b>✅ Redemption:</b>\n`;
      message += `  • Redeemed by: ${voucher.redeemer_alias || "Unknown"}\n`;
      message += `  • Redeemed at: ${new Date(voucher.redeemed_at).toLocaleString()}\n`;

      if (voucher.purchase_id) {
        message += `  • Purchase ID: #${voucher.purchase_id}\n`;
      }
    }

    // Add action buttons for unused vouchers
    const buttons: any[][] = [];
    if (voucher.status === "unused") {
      buttons.push([
        Markup.button.callback(
          "🚫 Revoke Voucher",
          `voucher_revoke:${voucher.id}`
        ),
      ]);
    }

    await ctx.reply(message, {
      parse_mode: "HTML",
      reply_markup: buttons.length > 0 ? Markup.inlineKeyboard(buttons).reply_markup : undefined,
    });

    logger.info(`Admin ${user.alias} viewed voucher info`, {
      userId: user.id,
      voucherId: voucher.id,
      code: voucher.code,
    });
  } catch (error) {
    logger.error("Error viewing voucher info", { error, userId: user.id });
    await ctx.reply(
      "❌ An error occurred while retrieving voucher information. Please try again.",
      { parse_mode: "HTML" }
    );
  }
});

/**
 * /revokevoucher <code>
 * Revoke an unused voucher
 *
 * Example: /revokevoucher ABCD-EFGH-IJKL
 */
voucherCommandsHandler.command("revokevoucher", async (ctx) => {
  const user = ctx.dbUser!;

  // Check admin role
  if (user.role !== "admin") {
    await ctx.reply("❌ This command is only available to administrators.");
    return;
  }

  try {
    // Parse code from command
    const args = ctx.message.text.split(/\s+/).slice(1);
    const code = args[0];

    if (!code) {
      await ctx.reply(
        "❌ <b>Voucher Code Required</b>\n\n" +
          "<b>Usage:</b> <code>/revokevoucher &lt;code&gt;</code>\n\n" +
          "<b>Example:</b> <code>/revokevoucher ABCD-EFGH-IJKL</code>",
        { parse_mode: "HTML" }
      );
      return;
    }

    // Fetch voucher
    const voucher = await getVoucherByCode(code);

    if (!voucher) {
      await ctx.reply(
        `❌ <b>Voucher Not Found</b>\n\n` +
          `Code: <code>${code}</code>`,
        { parse_mode: "HTML" }
      );
      return;
    }

    if (voucher.status !== "unused") {
      await ctx.reply(
        `❌ <b>Cannot Revoke Voucher</b>\n\n` +
          `Code: <code>${voucher.code}</code>\n` +
          `Status: ${voucher.status}\n\n` +
          `<i>Only unused vouchers can be revoked.</i>`,
        { parse_mode: "HTML" }
      );
      return;
    }

    // Revoke voucher
    const success = await revokeVoucher(voucher.id);

    if (!success) {
      await ctx.reply(
        `❌ <b>Revocation Failed</b>\n\n` +
          `Failed to revoke voucher <code>${voucher.code}</code>. Please try again.`,
        { parse_mode: "HTML" }
      );
      return;
    }

    await ctx.reply(
      `✅ <b>Voucher Revoked</b>\n\n` +
        `Code: <code>${voucher.code}</code>\n\n` +
        `<i>This voucher can no longer be redeemed.</i>`,
      { parse_mode: "HTML" }
    );

    logger.info(`Admin ${user.alias} revoked voucher ${voucher.code}`, {
      userId: user.id,
      voucherId: voucher.id,
      code: voucher.code,
    });

    // Log to audit trail
    await logVoucherRevoked(
      user.alias || "Unknown",
      user.id,
      voucher.code
    );
  } catch (error) {
    logger.error("Error revoking voucher", { error, userId: user.id });
    await ctx.reply(
      "❌ An error occurred while revoking the voucher. Please try again.",
      { parse_mode: "HTML" }
    );
  }
});

/**
 * /voucherhistory [limit]
 * View redemption history
 *
 * Examples:
 * - /voucherhistory
 * - /voucherhistory 50
 */
voucherCommandsHandler.command("voucherhistory", async (ctx) => {
  const user = ctx.dbUser!;

  // Check admin role
  if (user.role !== "admin") {
    await ctx.reply("❌ This command is only available to administrators.");
    return;
  }

  try {
    // Parse limit
    const args = ctx.message.text.split(/\s+/).slice(1);
    const limit = args[0] ? parseInt(args[0], 10) : 20;

    if (isNaN(limit) || limit < 1 || limit > 100) {
      await ctx.reply(
        "❌ <b>Invalid Limit</b>\n\n" +
          "Please specify a number between 1 and 100.\n\n" +
          "<b>Usage:</b> <code>/voucherhistory [limit]</code>",
        { parse_mode: "HTML" }
      );
      return;
    }

    // Fetch redemption history
    const history = await getVoucherRedemptionHistory(limit);

    if (history.length === 0) {
      await ctx.reply(
        `📜 <b>No Redemption History</b>\n\n` +
          `<i>No vouchers have been redeemed yet.</i>`,
        { parse_mode: "HTML" }
      );
      return;
    }

    // Build message
    let message = `📜 <b>Voucher Redemption History</b>\n\n`;
    message += `<b>Last ${history.length} redemptions:</b>\n`;
    message += `━━━━━━━━━━━━━━━━━━━━\n\n`;

    for (const redemption of history) {
      message += `🎟️ <code>${redemption.code}</code>\n`;
      message += `  • Redeemed by: ${redemption.redeemer_alias || "Unknown"}\n`;
      message += `  • Date: ${new Date(redemption.redeemed_at).toLocaleString()}\n`;

      if (redemption.purchase_type) {
        const typeLabels: Record<string, string> = {
          full: "Full Archive",
          incremental: "Incremental",
          category: "Category",
        };
        message += `  • Type: ${typeLabels[redemption.purchase_type] || redemption.purchase_type}\n`;
      }

      if (redemption.file_counts) {
        try {
          const counts =
            typeof redemption.file_counts === "string"
              ? JSON.parse(redemption.file_counts)
              : redemption.file_counts;
          const total = Object.values(counts).reduce(
            (a: number, b: any) => a + (parseInt(b) || 0),
            0
          );
          message += `  • Files delivered: ${total}\n`;
        } catch (e) {
          // Ignore parse errors
        }
      }

      message += `\n`;
    }

    await ctx.reply(message, { parse_mode: "HTML" });

    logger.info(`Admin ${user.alias} viewed voucher history`, {
      userId: user.id,
      limit,
    });
  } catch (error) {
    logger.error("Error viewing voucher history", { error, userId: user.id });
    await ctx.reply(
      "❌ An error occurred while retrieving redemption history. Please try again.",
      { parse_mode: "HTML" }
    );
  }
});

// Callback handler for revoke button
voucherCommandsHandler.action(/^voucher_revoke:(\d+)$/, async (ctx) => {
  const user = ctx.dbUser!;
  const voucherId = parseInt(ctx.match[1], 10);

  if (user.role !== "admin") {
    await ctx.answerCbQuery("❌ Admin only");
    return;
  }

  try {
    const success = await revokeVoucher(voucherId);

    if (success) {
      await ctx.answerCbQuery("✅ Voucher revoked");
      await ctx.editMessageText(
        `✅ <b>Voucher Revoked</b>\n\n<i>This voucher has been revoked and can no longer be redeemed.</i>`,
        { parse_mode: "HTML" }
      );

      logger.info(`Admin ${user.alias} revoked voucher via callback`, {
        userId: user.id,
        voucherId,
      });
    } else {
      await ctx.answerCbQuery("❌ Revocation failed");
    }
  } catch (error) {
    logger.error("Error in voucher revoke callback", { error, userId: user.id });
    await ctx.answerCbQuery("❌ An error occurred");
  }
});

// Callback handler for list pagination
voucherCommandsHandler.action(/^voucher_list:(.+):(\d+)$/, async (ctx) => {
  const user = ctx.dbUser!;
  const statusFilter = ctx.match[1];
  const page = parseInt(ctx.match[2], 10);

  if (user.role !== "admin") {
    await ctx.answerCbQuery("❌ Admin only");
    return;
  }

  try {
    await ctx.answerCbQuery();

    // Execute the list logic directly (instead of modifying ctx.message)
    const status: "unused" | "redeemed" | "revoked" | "expired" | undefined =
      statusFilter === "all" || !["unused", "redeemed", "revoked", "expired"].includes(statusFilter)
        ? undefined
        : (statusFilter as any);

    const limit = 20;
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
          `${status ? `Filter: ${status}` : "Showing all vouchers"}`,
        { parse_mode: "HTML" }
      );
      return;
    }

    const stats = await getVoucherStats();

    let message = `📋 <b>Voucher List</b>\n\n`;
    message += `<b>📊 Stats:</b>\n`;
    message += `  • Unused: ${stats.unused || 0}\n`;
    message += `  • Redeemed: ${stats.redeemed || 0}\n`;
    message += `  • Revoked: ${stats.revoked || 0}\n`;
    message += `  • Expired: ${stats.expired || 0}\n\n`;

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

      message += `${emoji} <code>${displayCode}</code>\n`;
      message += `  Status: ${voucher.status}\n`;

      if (voucher.expires_at) {
        const expiresAt = new Date(voucher.expires_at);
        const isExpired = expiresAt < new Date();
        message += `  Expires: ${expiresAt.toLocaleDateString()} ${isExpired ? "(expired)" : ""}\n`;
      }

      if (voucher.redeemed_by_user_id) {
        message += `  Redeemed by: ${voucher.redeemer_alias || "Unknown"}\n`;
      }

      message += `\n`;
    }

    const buttons: any[][] = [];

    const paginationRow: any[] = [];
    if (page > 1) {
      paginationRow.push(
        Markup.button.callback(
          "« Prev",
          `voucher_list:${statusFilter}:${page - 1}`
        )
      );
    }
    if (hasNextPage) {
      paginationRow.push(
        Markup.button.callback(
          "Next »",
          `voucher_list:${statusFilter}:${page + 1}`
        )
      );
    }

    if (paginationRow.length > 0) {
      buttons.push(paginationRow);
    }

    buttons.push([
      Markup.button.callback("All", `voucher_list:all:1`),
      Markup.button.callback("Unused", `voucher_list:unused:1`),
      Markup.button.callback("Redeemed", `voucher_list:redeemed:1`),
    ]);

    message += `\n<i>💡 Use /voucherinfo &lt;code&gt; to view details</i>`;

    await ctx.editMessageText(message, {
      parse_mode: "HTML",
      reply_markup: buttons.length > 0 ? Markup.inlineKeyboard(buttons).reply_markup : undefined,
    });
  } catch (error) {
    logger.error("Error in voucher list pagination callback", {
      error,
      userId: user.id,
    });
    await ctx.answerCbQuery("❌ An error occurred");
  }
});
