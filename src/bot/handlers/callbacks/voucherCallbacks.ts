// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { Composer, InlineKeyboard } from "grammy";
import { BotContext } from "../../middleware/auth";
import { logger } from "../../../utils/logger";
import { safeAnswerCallback } from "./shared/helpers";
import { validateVoucherById, redeemVoucher } from "../../services/voucherService";
import {
  getLastArchivePurchase,
  getArchiveFileCountsSince,
  createVoucherPurchase,
  updatePurchaseStatus,
} from "../../services/paymentService";
import { getArchiveFileCounts } from "../../services/archiveService";
import { enqueueArchiveDeliveryJob } from "../../../queue";

export const voucherCallbacks = new Composer<BotContext>();

// In-memory session storage for voucher entry
// Maps Telegram user ID to session timestamp
export const voucherEntrySessionsMap = new Map<number, { timestamp: number }>();

/**
 * Handle "Have a voucher code?" button
 * Pattern: voucher:enter
 */
voucherCallbacks.callbackQuery("voucher:enter", async (ctx) => {
  const user = ctx.dbUser!;
  const userId = ctx.from?.id;

  if (!userId) {
    await safeAnswerCallback(ctx, "Error: Unable to identify user");
    return;
  }

  try {
    await safeAnswerCallback(ctx, "Please enter your voucher code...");

    // Create voucher entry session
    voucherEntrySessionsMap.set(userId, { timestamp: Date.now() });

    await ctx.reply(
      "🎟️ <b>Enter Voucher Code</b>\n\n" +
        "Please enter your voucher code in the format:\n" +
        "<code>XXXX-XXXX-XXXX</code>\n\n" +
        "<i>💡 Tip: The code is case-insensitive</i>",
      {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard()
          .text("❌ Cancel", "voucher:cancel"),
      }
    );

    logger.info(`User ${user.alias} initiated voucher entry`, {
      userId: user.id,
    });
  } catch (error) {
    logger.error("Error handling voucher entry", { error, userId: user.id });
    await ctx.reply("❌ An error occurred. Please try again.");
  }
});

/**
 * Handle "Cancel" button during voucher entry
 * Pattern: voucher:cancel
 */
voucherCallbacks.callbackQuery("voucher:cancel", async (ctx) => {
  const userId = ctx.from?.id;

  if (userId) {
    voucherEntrySessionsMap.delete(userId);
  }

  await safeAnswerCallback(ctx, "Voucher entry cancelled");

  await ctx.reply(
    "❌ Voucher entry cancelled.\n\n" +
      "You can use /archive anytime to view archive options.",
    { parse_mode: "HTML" }
  );
});

/**
 * Handle purchase type selection after voucher validation
 * Pattern: voucher:select:{voucherId}
 */
voucherCallbacks.callbackQuery(/^voucher:select:(\d+)$/, async (ctx) => {
  const user = ctx.dbUser!;
  const voucherId = parseInt(ctx.match[1], 10);

  try {
    await safeAnswerCallback(ctx, "Loading purchase options...");

    // Re-validate voucher (ensure it's still valid)
    const validation = await validateVoucherById(voucherId);

    if (!validation.valid || !validation.voucher) {
      await ctx.editMessageText(
        `❌ <b>Voucher Invalid</b>\n\n${validation.error || "Voucher is no longer valid."}`,
        { parse_mode: "HTML" }
      );
      return;
    }

    // Get file counts
    const allCounts = await getArchiveFileCounts();
    const totalFiles = Object.values(allCounts).reduce((a, b) => a + b, 0);

    if (totalFiles === 0) {
      await ctx.editMessageText(
        "❌ <b>Archive Empty</b>\n\nNo media files are available to download.",
        { parse_mode: "HTML" }
      );
      return;
    }

    // Check if user has previous purchase for incremental option
    const lastPurchase = await getLastArchivePurchase(user.id);

    // Build message
    let message = "🎟️ <b>Select Download Type</b>\n\n";
    message += `✅ <b>Voucher:</b> <code>${validation.voucher.code}</code>\n`;
    if (validation.voucher.expires_at) {
      message += `⏰ <b>Expires:</b> ${new Date(validation.voucher.expires_at).toLocaleDateString()}\n`;
    }
    message += `\n📊 <b>Total files available:</b> ${totalFiles}\n`;
    message += `━━━━━━━━━━━━━━━━━━━━\n\n`;
    message += `<b>Choose what to download:</b>`;

    const keyboard = new InlineKeyboard();

    // Full archive option
    keyboard
      .text(
        `💎 Full Archive (${totalFiles} files)`,
        `voucher:confirm:${voucherId}:full`
      )
      .row();

    // Category selection option
    keyboard
      .text(
        "📁 Select by Category",
        `voucher:category:${voucherId}`
      )
      .row();

    // Incremental option if available
    if (lastPurchase) {
      const lastPurchaseDate = new Date(lastPurchase.created_at);
      const newCounts = await getArchiveFileCountsSince(lastPurchaseDate);
      const newTotal = Object.values(newCounts).reduce((a, b) => a + b, 0);

      if (newTotal > 0) {
        keyboard
          .text(
            `📥 Incremental (${newTotal} new files)`,
            `voucher:confirm:${voucherId}:incremental`
          )
          .row();
      }
    }

    keyboard.text("❌ Cancel", "voucher:cancel");

    await ctx.editMessageText(message, {
      parse_mode: "HTML",
      reply_markup: keyboard,
    });

    logger.info(`User ${user.alias} viewing voucher purchase options`, {
      userId: user.id,
      voucherId,
    });
  } catch (error) {
    logger.error("Error showing voucher purchase options", {
      error,
      userId: user.id,
      voucherId,
    });
    await ctx.reply("❌ An error occurred. Please try again.");
  }
});

/**
 * Handle category selection menu
 * Pattern: voucher:category:{voucherId}
 */
voucherCallbacks.callbackQuery(/^voucher:category:(\d+)$/, async (ctx) => {
  const user = ctx.dbUser!;
  const voucherId = parseInt(ctx.match[1], 10);

  try {
    await safeAnswerCallback(ctx, "Loading categories...");

    // Get file counts by category
    const allCounts = await getArchiveFileCounts();

    // Category labels
    const categoryLabels: Record<string, string> = {
      photo: "📸 Photos",
      video: "🎥 Videos",
      document: "📄 Documents",
      audio: "🎵 Audio",
      voice: "🎙️ Voice Messages",
      animation: "🎬 GIFs",
      video_note: "📹 Video Notes",
      sticker: "🎨 Stickers",
    };

    let message = "📁 <b>Select Category</b>\n\n";
    message += "Choose a category to download:\n\n";

    const keyboard = new InlineKeyboard();
    let hasCategories = false;

    // Add button for each category with files
    for (const [type, count] of Object.entries(allCounts)) {
      if (count > 0) {
        const label = categoryLabels[type] || type;
        keyboard
          .text(
            `${label} (${count} files)`,
            `voucher:confirm:${voucherId}:category:${type}`
          )
          .row();
        hasCategories = true;
      }
    }

    if (!hasCategories) {
      await ctx.editMessageText("❌ No files available in any category.", {
        parse_mode: "HTML",
      });
      return;
    }

    message += "<i>💡 Select one category to download</i>";

    keyboard
      .text("« Back", `voucher:select:${voucherId}`)
      .row()
      .text("❌ Cancel", "voucher:cancel");

    await ctx.editMessageText(message, {
      parse_mode: "HTML",
      reply_markup: keyboard,
    });

    logger.info(`User ${user.alias} viewing voucher category menu`, {
      userId: user.id,
      voucherId,
    });
  } catch (error) {
    logger.error("Error showing voucher category menu", {
      error,
      userId: user.id,
      voucherId,
    });
    await ctx.reply("❌ An error occurred. Please try again.");
  }
});

/**
 * Handle confirmation dialog before redemption
 * Patterns:
 * - voucher:confirm:{voucherId}:full
 * - voucher:confirm:{voucherId}:incremental
 * - voucher:confirm:{voucherId}:category:{type}
 */
voucherCallbacks.callbackQuery(/^voucher:confirm:(\d+):(full|incremental|category)(?::(.+))?$/, async (ctx) => {
  const user = ctx.dbUser!;
  const voucherId = parseInt(ctx.match[1], 10);
  const purchaseType = ctx.match[2] as "full" | "incremental" | "category";
  const category = ctx.match[3] || undefined;

  try {
    await safeAnswerCallback(ctx, "Loading confirmation...");

    // Get file counts
    const allCounts = await getArchiveFileCounts();
    let fileCount = 0;
    let description = "";

    const categoryLabels: Record<string, string> = {
      photo: "Photos",
      video: "Videos",
      document: "Documents",
      audio: "Audio",
      voice: "Voice Messages",
      animation: "GIFs",
      video_note: "Video Notes",
      sticker: "Stickers",
    };

    if (purchaseType === "full") {
      fileCount = Object.values(allCounts).reduce((a, b) => a + b, 0);
      description = "All files in the archive";
    } else if (purchaseType === "incremental") {
      const lastPurchase = await getLastArchivePurchase(user.id);
      if (lastPurchase) {
        const newCounts = await getArchiveFileCountsSince(new Date(lastPurchase.created_at));
        fileCount = Object.values(newCounts).reduce((a, b) => a + b, 0);
        description = `New files since ${new Date(lastPurchase.created_at).toLocaleDateString()}`;
      }
    } else if (purchaseType === "category" && category) {
      fileCount = allCounts[category] || 0;
      description = `All ${categoryLabels[category] || category}`;
    }

    let message = "✅ <b>Confirm Redemption</b>\n\n";
    message += "━━━━━━━━━━━━━━━━━━━━\n";
    message += `📦 <b>Download:</b> ${description}\n`;
    message += `📊 <b>Files:</b> ${fileCount}\n`;
    message += `🎟️ <b>Cost:</b> FREE (Voucher)\n`;
    message += "━━━━━━━━━━━━━━━━━━━━\n\n";
    message += "<i>⚠️ This will use your voucher code.\nProceed with redemption?</i>";

    const keyboard = new InlineKeyboard()
      .text(
        "✅ Confirm & Download",
        `voucher:redeem:${voucherId}:${purchaseType}${category ? `:${category}` : ""}`
      )
      .row()
      .text("« Back", `voucher:select:${voucherId}`)
      .text("❌ Cancel", "voucher:cancel");

    await ctx.editMessageText(message, {
      parse_mode: "HTML",
      reply_markup: keyboard,
    });

    logger.info(`User ${user.alias} confirming voucher redemption`, {
      userId: user.id,
      voucherId,
      purchaseType,
      category,
      fileCount,
    });
  } catch (error) {
    logger.error("Error showing confirmation dialog", {
      error,
      userId: user.id,
      voucherId,
    });
    await ctx.reply("❌ An error occurred. Please try again.");
  }
});

/**
 * Handle voucher redemption and file delivery
 * Patterns:
 * - voucher:redeem:{voucherId}:full
 * - voucher:redeem:{voucherId}:incremental
 * - voucher:redeem:{voucherId}:category:{type}
 */
voucherCallbacks.callbackQuery(/^voucher:redeem:(\d+):(full|incremental|category)(?::(.+))?$/, async (ctx) => {
  const user = ctx.dbUser!;
  const voucherId = parseInt(ctx.match[1], 10);
  const purchaseType = ctx.match[2] as "full" | "incremental" | "category";
  const category = ctx.match[3] || undefined;

  try {
    await safeAnswerCallback(ctx, "Processing voucher redemption...");

    // Final validation of voucher
    const validation = await validateVoucherById(voucherId);

    if (!validation.valid || !validation.voucher) {
      await ctx.reply(
        `❌ <b>Voucher Invalid</b>\n\n${validation.error || "Voucher is no longer valid."}`,
        { parse_mode: "HTML" }
      );
      return;
    }

    // Determine timestamp filter for incremental purchases
    let timestampFilter: Date | undefined = undefined;
    let categoryFilter: string | undefined = undefined;
    let fileCounts: Record<string, number> = {};

    if (purchaseType === "incremental") {
      const lastPurchase = await getLastArchivePurchase(user.id);

      if (!lastPurchase) {
        await ctx.reply(
          "❌ <b>Incremental Purchase Unavailable</b>\n\n" +
            "No previous purchase found. Please select Full Archive instead.",
          { parse_mode: "HTML" }
        );
        return;
      }

      timestampFilter = new Date(lastPurchase.created_at);
      fileCounts = await getArchiveFileCountsSince(timestampFilter);

      const totalNew = Object.values(fileCounts).reduce((a, b) => a + b, 0);
      if (totalNew === 0) {
        await ctx.reply(
          "❌ <b>No New Files</b>\n\n" +
            "There are no new files since your last purchase.",
          { parse_mode: "HTML" }
        );
        return;
      }
    } else if (purchaseType === "category" && category) {
      categoryFilter = category;
      const allCounts = await getArchiveFileCounts();
      const categoryCount = allCounts[category] || 0;

      if (categoryCount === 0) {
        await ctx.reply(
          `❌ <b>No Files</b>\n\nNo ${category} files available.`,
          { parse_mode: "HTML" }
        );
        return;
      }

      fileCounts = { [category]: categoryCount };
    } else {
      // Full archive
      fileCounts = await getArchiveFileCounts();
    }

    const totalFiles = Object.values(fileCounts).reduce((a, b) => a + b, 0);

    if (totalFiles === 0) {
      await ctx.reply(
        "❌ <b>No Files</b>\n\nNo files available to download.",
        { parse_mode: "HTML" }
      );
      return;
    }

    // Create voucher purchase record
    const purchase = await createVoucherPurchase({
      userId: user.id,
      voucherId,
      purchaseType,
      fileCounts,
      cutoffTimestamp: timestampFilter,
      purchasedCategory: categoryFilter,
    });

    if (!purchase) {
      await ctx.reply(
        "❌ Failed to create purchase record. Please try again.",
        { parse_mode: "HTML" }
      );
      return;
    }

    // Redeem voucher (atomic operation)
    const redeemedVoucher = await redeemVoucher(
      voucherId,
      user.id,
      purchase.id
    );

    if (!redeemedVoucher) {
      // Voucher redemption failed - mark purchase as failed
      await updatePurchaseStatus(
        purchase.id,
        "failed",
        "Voucher redemption failed"
      );

      await ctx.reply(
        "❌ <b>Redemption Failed</b>\n\n" +
          "This voucher may have already been redeemed or is no longer valid.",
        { parse_mode: "HTML" }
      );
      return;
    }

    // Clear voucher entry session if exists
    const userId = ctx.from?.id;
    if (userId) {
      voucherEntrySessionsMap.delete(userId);
    }

    // Determine purchase type label
    let purchaseTypeLabel = "";
    if (purchaseType === "full") {
      purchaseTypeLabel = "Full Archive";
    } else if (purchaseType === "incremental") {
      purchaseTypeLabel = "Incremental (New Files)";
    } else if (purchaseType === "category") {
      const categoryLabels: Record<string, string> = {
        photo: "Photos",
        video: "Videos",
        document: "Documents",
        audio: "Audio",
        voice: "Voice Messages",
        animation: "GIFs",
        video_note: "Video Notes",
        sticker: "Stickers",
      };
      const categoryLabel = categoryLabels[category || ""] || category;
      purchaseTypeLabel = `${categoryLabel} Only`;
    }

    // Send confirmation
    await ctx.editMessageText(
      "✅ <b>Voucher Redeemed!</b>\n\n" +
        `📦 Preparing your archive download...\n` +
        `<i>This will be delivered as a ZIP file shortly.</i>`,
      { parse_mode: "HTML" }
    );

    // Enqueue archive delivery job (processed by background worker)
    const enqueueResult = await enqueueArchiveDeliveryJob({
      purchaseId: purchase.id,
      userId: user.id,
      userTelegramId: ctx.chat!.id,
      userAlias: user.alias || "Unknown",
      purchaseType,
      purchaseTypeLabel,
      timestampFilter: timestampFilter?.getTime(),
      categoryFilter,
      voucherCode: redeemedVoucher.code,
      createdAt: Date.now(),
    });

    if (!enqueueResult.success) {
      logger.error("Failed to enqueue archive delivery job for voucher", {
        purchaseId: purchase.id,
        userId: user.id,
        error: enqueueResult.error,
      });
      await updatePurchaseStatus(purchase.id, "failed", "Failed to enqueue delivery job");
      await ctx.reply(
        "❌ Failed to start archive delivery. Please contact support.",
        { parse_mode: "HTML" }
      );
      return;
    }

    logger.info(`Voucher archive delivery job enqueued for ${user.alias}`, {
      userId: user.id,
      voucherId,
      purchaseId: purchase.id,
      purchaseType,
      jobId: enqueueResult.jobId,
    });
  } catch (error) {
    logger.error("Error redeeming voucher", {
      error,
      userId: user.id,
      voucherId,
      purchaseType,
      category,
    });

    await ctx.reply(
      "❌ An error occurred during voucher redemption. Please contact support.",
      { parse_mode: "HTML" }
    );
  }
});
