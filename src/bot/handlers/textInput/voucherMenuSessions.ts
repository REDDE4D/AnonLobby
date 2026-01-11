import { BotContext } from "../../middleware/auth";
import { logger } from "../../../utils/logger";
import { Markup } from "telegraf";
import {
  getVoucherByCode,
  createVouchers,
} from "../../services/voucherService";
import {
  voucherGenerationSessions,
  voucherRevokeSessions,
  voucherInfoSessions,
} from "../moderation/admin/voucherMenu";
import { logVoucherGenerated } from "../../../utils/auditLog";

/**
 * Handle voucher info lookup via text input
 */
export async function handleVoucherInfoLookup(
  ctx: BotContext,
  user: any,
  userId: number
): Promise<void> {
  try {
    const text = ("text" in ctx.message! ? ctx.message.text : "")?.trim().toUpperCase();

    if (!text) {
      await ctx.reply("❌ Please enter a valid voucher code.");
      return;
    }

    // Delete user's message
    try {
      await ctx.deleteMessage();
    } catch (error) {
      // Ignore deletion errors
    }

    // Fetch voucher
    const voucher = await getVoucherByCode(text);

    if (!voucher) {
      await ctx.reply(
        `❌ <b>Voucher Not Found</b>\n\n` +
          `Code: <code>${text}</code>\n\n` +
          `<i>This voucher does not exist.</i>`,
        {
          parse_mode: "HTML",
          reply_markup: Markup.inlineKeyboard([
            [Markup.button.callback("🔍 Try Again", "voucher_menu:info")],
            [Markup.button.callback("« Back to Menu", "voucher_menu:back")],
          ]).reply_markup,
        }
      );
      voucherInfoSessions.delete(userId);
      return;
    }

    // Clear session
    voucherInfoSessions.delete(userId);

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

    const buttons: any[][] = [];

    if (voucher.status === "unused") {
      buttons.push([
        Markup.button.callback("🚫 Revoke This Voucher", `voucher_menu:revoke_confirm:${voucher.id}`)
      ]);
    }

    buttons.push([
      Markup.button.callback("🔍 View Another", "voucher_menu:info"),
      Markup.button.callback("« Back to Menu", "voucher_menu:back"),
    ]);

    await ctx.reply(message, {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard(buttons).reply_markup,
    });

    logger.info(`Admin ${user.alias} viewed voucher info`, {
      userId: user.id,
      voucherId: voucher.id,
      code: voucher.code,
    });
  } catch (error) {
    logger.error("Error handling voucher info lookup", { error, userId: user.id });
    voucherInfoSessions.delete(userId);
    await ctx.reply("❌ An error occurred. Please try again.");
  }
}

/**
 * Handle voucher revocation via text input
 */
export async function handleVoucherRevocation(
  ctx: BotContext,
  user: any,
  userId: number
): Promise<void> {
  try {
    const text = ("text" in ctx.message! ? ctx.message.text : "")?.trim().toUpperCase();

    if (!text) {
      await ctx.reply("❌ Please enter a valid voucher code.");
      return;
    }

    // Delete user's message
    try {
      await ctx.deleteMessage();
    } catch (error) {
      // Ignore deletion errors
    }

    // Fetch voucher
    const voucher = await getVoucherByCode(text);

    if (!voucher) {
      await ctx.reply(
        `❌ <b>Voucher Not Found</b>\n\n` +
          `Code: <code>${text}</code>`,
        {
          parse_mode: "HTML",
          reply_markup: Markup.inlineKeyboard([
            [Markup.button.callback("🚫 Try Again", "voucher_menu:revoke")],
            [Markup.button.callback("« Back to Menu", "voucher_menu:back")],
          ]).reply_markup,
        }
      );
      voucherRevokeSessions.delete(userId);
      return;
    }

    if (voucher.status !== "unused") {
      await ctx.reply(
        `❌ <b>Cannot Revoke Voucher</b>\n\n` +
          `Code: <code>${voucher.code}</code>\n` +
          `Status: ${voucher.status}\n\n` +
          `<i>Only unused vouchers can be revoked.</i>`,
        {
          parse_mode: "HTML",
          reply_markup: Markup.inlineKeyboard([
            [Markup.button.callback("🚫 Try Another", "voucher_menu:revoke")],
            [Markup.button.callback("« Back to Menu", "voucher_menu:back")],
          ]).reply_markup,
        }
      );
      voucherRevokeSessions.delete(userId);
      return;
    }

    // Clear session
    voucherRevokeSessions.delete(userId);

    // Show confirmation
    await ctx.reply(
      `⚠️ <b>Confirm Revocation</b>\n\n` +
        `Code: <code>${voucher.code}</code>\n` +
        `Status: ${voucher.status}\n\n` +
        `<i>Are you sure you want to revoke this voucher?\nThis action cannot be undone.</i>`,
      {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard([
          [Markup.button.callback("✅ Yes, Revoke", `voucher_menu:revoke_confirm:${voucher.id}`)],
          [
            Markup.button.callback("🚫 Revoke Another", "voucher_menu:revoke"),
            Markup.button.callback("« Back to Menu", "voucher_menu:back"),
          ],
        ]).reply_markup,
      }
    );

    logger.info(`Admin ${user.alias} initiated voucher revocation`, {
      userId: user.id,
      voucherId: voucher.id,
      code: voucher.code,
    });
  } catch (error) {
    logger.error("Error handling voucher revocation", { error, userId: user.id });
    voucherRevokeSessions.delete(userId);
    await ctx.reply("❌ An error occurred. Please try again.");
  }
}

/**
 * Handle notes input for voucher generation
 */
export async function handleVoucherGenerationNotes(
  ctx: BotContext,
  user: any,
  userId: number
): Promise<void> {
  try {
    const text = ("text" in ctx.message! ? ctx.message.text : "")?.trim();

    if (!text) {
      await ctx.reply("❌ Please enter notes or click 'Skip Notes' button.");
      return;
    }

    // Delete user's message
    try {
      await ctx.deleteMessage();
    } catch (error) {
      // Ignore deletion errors
    }

    const session = voucherGenerationSessions.get(userId);
    if (!session || !session.count) {
      await ctx.reply("❌ Session expired. Please start over.");
      voucherGenerationSessions.delete(userId);
      return;
    }

    session.notes = text;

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
    message += `  • Expires: ${expiryText}\n`;
    if (session.notes) {
      message += `  • Notes: ${session.notes}\n`;
    }
    message += `\n<b>🎟️ Voucher Codes:</b>\n\n`;

    for (const voucher of vouchers) {
      message += `<code>${voucher.code}</code>\n`;
    }

    message += `\n<i>💡 Share these codes with users to redeem free archive access.</i>`;

    await ctx.reply(message, {
      parse_mode: "HTML",
      reply_markup: Markup.inlineKeyboard([
        [Markup.button.callback("🎟️ Generate More", "voucher_menu:generate")],
        [Markup.button.callback("« Back to Menu", "voucher_menu:back")],
      ]).reply_markup,
    });

    logger.info(`Admin ${user.alias} generated ${vouchers.length} vouchers`, {
      userId: user.id,
      count: vouchers.length,
      expiresInDays: session.expiresInDays,
      notes: session.notes,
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
    logger.error("Error handling voucher notes input", { error, userId: user.id });
    voucherGenerationSessions.delete(userId);
    await ctx.reply("❌ An error occurred. Please try again.");
  }
}
