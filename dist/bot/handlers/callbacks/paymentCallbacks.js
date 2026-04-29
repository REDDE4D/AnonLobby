"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.paymentCallbacks = void 0;
const grammy_1 = require("grammy");
const logger_1 = require("../../../utils/logger");
const helpers_1 = require("./shared/helpers");
const paymentService_1 = require("../../services/paymentService");
const archiveService_1 = require("../../services/archiveService");
const config_1 = require("../../../utils/config");
const auditLog_1 = require("../../../utils/auditLog");
exports.paymentCallbacks = new grammy_1.Composer();
/**
 * Handle "Buy Full Archive" button
 * Pattern: buy_archive:full
 */
exports.paymentCallbacks.callbackQuery("buy_archive:full", async (ctx) => {
    const user = ctx.dbUser;
    try {
        await (0, helpers_1.safeAnswerCallback)(ctx, "Preparing invoice...");
        // Get all file counts
        const fileCounts = await (0, archiveService_1.getArchiveFileCounts)();
        const totalFiles = Object.values(fileCounts).reduce((a, b) => a + b, 0);
        if (totalFiles === 0) {
            await ctx.reply("❌ Archive is empty. No files to purchase.");
            return;
        }
        // Calculate price
        const { breakdown, total } = (0, paymentService_1.calculateArchivePrice)(fileCounts);
        // Create invoice payload (store purchase metadata as JSON)
        const invoicePayload = JSON.stringify({
            userId: user.id,
            purchaseType: "full",
            timestamp: Date.now(),
        });
        // Create purchase record
        const purchase = await (0, paymentService_1.createArchivePurchase)({
            userId: user.id,
            purchaseType: "full",
            priceBreakdown: breakdown,
            totalStars: total,
            fileCounts,
            invoicePayload,
        });
        // Build price breakdown for invoice description
        const priceLines = Object.entries(breakdown)
            .map(([type, price]) => `${type}: ${price}⭐`)
            .join(", ");
        // Send invoice with Telegram Stars
        // Currency: XTR (Telegram Stars)
        // Provider token: empty string for Telegram Stars
        await ctx.api.sendInvoice(user.telegram_id, `${config_1.config.lobbyName} - Full Archive`, `Download all ${totalFiles} files from the lobby archive.\n\nBreakdown: ${priceLines}`, invoicePayload, "XTR", // Telegram Stars currency code
        [
            {
                label: "Full Archive Access",
                amount: total, // Amount in stars (no conversion needed for XTR)
            },
        ], { provider_token: "" } // Empty for Telegram Stars
        );
        logger_1.logger.info(`Archive purchase invoice sent to user ${user.alias}`, {
            userId: user.id,
            purchaseType: "full",
            totalStars: total,
            totalFiles,
            purchaseId: purchase.id,
        });
        // Log to purchase topic
        await (0, auditLog_1.logPurchaseInvoice)(user.alias || "Unknown", user.id, "Full Archive", total, fileCounts);
    }
    catch (error) {
        logger_1.logger.error("Error creating archive invoice", { error, userId: user.id });
        await ctx.reply("❌ Failed to create payment invoice. Please try again later.", { parse_mode: "HTML" });
    }
});
/**
 * Handle "Buy Incremental Archive" button
 * Pattern: buy_archive:incremental
 */
exports.paymentCallbacks.callbackQuery("buy_archive:incremental", async (ctx) => {
    const user = ctx.dbUser;
    try {
        await (0, helpers_1.safeAnswerCallback)(ctx, "Preparing invoice...");
        // Get last purchase
        const lastPurchase = await (0, paymentService_1.getLastArchivePurchase)(user.id);
        if (!lastPurchase) {
            await ctx.reply("❌ No previous purchase found. Please purchase the full archive first.", { parse_mode: "HTML" });
            return;
        }
        const cutoffTimestamp = new Date(lastPurchase.created_at);
        // Get new file counts since last purchase
        const fileCounts = await (0, paymentService_1.getArchiveFileCountsSince)(cutoffTimestamp);
        const totalFiles = Object.values(fileCounts).reduce((a, b) => a + b, 0);
        if (totalFiles === 0) {
            await ctx.reply("❌ No new files since your last purchase. Nothing to download.", { parse_mode: "HTML" });
            return;
        }
        // Calculate price
        const { breakdown, total } = (0, paymentService_1.calculateArchivePrice)(fileCounts);
        // Create invoice payload
        const invoicePayload = JSON.stringify({
            userId: user.id,
            purchaseType: "incremental",
            cutoffTimestamp: cutoffTimestamp.toISOString(),
            timestamp: Date.now(),
        });
        // Create purchase record
        const purchase = await (0, paymentService_1.createArchivePurchase)({
            userId: user.id,
            purchaseType: "incremental",
            priceBreakdown: breakdown,
            totalStars: total,
            fileCounts,
            cutoffTimestamp,
            invoicePayload,
        });
        // Build price breakdown for invoice description
        const priceLines = Object.entries(breakdown)
            .map(([type, price]) => `${type}: ${price}⭐`)
            .join(", ");
        // Send invoice
        await ctx.api.sendInvoice(user.telegram_id, `${config_1.config.lobbyName} - Incremental Archive`, `Download ${totalFiles} new files added since ${cutoffTimestamp.toLocaleDateString()}.\n\nBreakdown: ${priceLines}`, invoicePayload, "XTR", [
            {
                label: "Incremental Archive Access",
                amount: total,
            },
        ], { provider_token: "" });
        logger_1.logger.info(`Archive purchase invoice sent to user ${user.alias}`, {
            userId: user.id,
            purchaseType: "incremental",
            totalStars: total,
            totalFiles,
            purchaseId: purchase.id,
            cutoffTimestamp: cutoffTimestamp.toISOString(),
        });
        // Log to purchase topic
        await (0, auditLog_1.logPurchaseInvoice)(user.alias || "Unknown", user.id, "Incremental Archive", total, fileCounts);
    }
    catch (error) {
        logger_1.logger.error("Error creating incremental archive invoice", {
            error,
            userId: user.id,
        });
        await ctx.reply("❌ Failed to create payment invoice. Please try again later.", { parse_mode: "HTML" });
    }
});
/**
 * Handle "Buy Category Archive" button
 * Pattern: buy_archive:category:<type>
 * Examples: buy_archive:category:photo, buy_archive:category:video
 */
exports.paymentCallbacks.callbackQuery(/^buy_archive:category:(.+)$/, async (ctx) => {
    const user = ctx.dbUser;
    const category = ctx.match[1]; // e.g., "photo", "video", "document"
    try {
        await (0, helpers_1.safeAnswerCallback)(ctx, "Preparing invoice...");
        // Get file counts for this specific category
        const allCounts = await (0, archiveService_1.getArchiveFileCounts)();
        const categoryCount = allCounts[category] || 0;
        if (categoryCount === 0) {
            await ctx.reply(`❌ No ${category} files available in the archive.`, { parse_mode: "HTML" });
            return;
        }
        // Calculate price for this category only
        const fileCounts = { [category]: categoryCount };
        const { breakdown, total } = (0, paymentService_1.calculateArchivePrice)(fileCounts);
        // Create invoice payload
        const invoicePayload = JSON.stringify({
            userId: user.id,
            purchaseType: "category",
            category,
            timestamp: Date.now(),
        });
        // Create purchase record
        const purchase = await (0, paymentService_1.createArchivePurchase)({
            userId: user.id,
            purchaseType: "category",
            priceBreakdown: breakdown,
            totalStars: total,
            fileCounts,
            invoicePayload,
            purchasedCategory: category,
        });
        // Category labels for display
        const categoryLabels = {
            photo: "Photos",
            video: "Videos",
            document: "Documents",
            audio: "Audio",
            voice: "Voice Messages",
            animation: "GIFs",
            video_note: "Video Notes",
            sticker: "Stickers",
        };
        const categoryLabel = categoryLabels[category] || category;
        // Send invoice
        await ctx.api.sendInvoice(user.telegram_id, `${config_1.config.lobbyName} - ${categoryLabel}`, `Download ${categoryCount} ${categoryLabel.toLowerCase()} from the lobby archive.\n\nPrice: ${total} ⭐`, invoicePayload, "XTR", [
            {
                label: `${categoryLabel} Archive`,
                amount: total,
            },
        ], { provider_token: "" });
        logger_1.logger.info(`Category archive invoice sent to user ${user.alias}`, {
            userId: user.id,
            category,
            totalStars: total,
            fileCount: categoryCount,
            purchaseId: purchase.id,
        });
        // Log to purchase topic
        const categoryLabelsLog = {
            photo: "Photos",
            video: "Videos",
            document: "Documents",
            audio: "Audio",
            voice: "Voice Messages",
            animation: "GIFs",
            video_note: "Video Notes",
            sticker: "Stickers",
        };
        await (0, auditLog_1.logPurchaseInvoice)(user.alias || "Unknown", user.id, `${categoryLabelsLog[category] || category} Category`, total, fileCounts);
    }
    catch (error) {
        logger_1.logger.error("Error creating category archive invoice", {
            error,
            userId: user.id,
            category,
        });
        await ctx.reply("❌ Failed to create payment invoice. Please try again later.", { parse_mode: "HTML" });
    }
});
