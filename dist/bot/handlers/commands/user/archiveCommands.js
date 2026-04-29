"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.archiveCommands = void 0;
const grammy_1 = require("grammy");
const logger_1 = require("../../../../utils/logger");
exports.archiveCommands = new grammy_1.Composer();
/**
 * /purchases command - View purchase history
 */
exports.archiveCommands.command("purchases", async (ctx) => {
    const user = ctx.dbUser;
    if (!user.alias) {
        await ctx.reply("Please set your alias first with /start");
        return;
    }
    try {
        const { queryMany } = await Promise.resolve().then(() => __importStar(require("../../../../db")));
        const purchases = await queryMany(`SELECT * FROM archive_purchases
       WHERE user_id = $1
       ORDER BY created_at DESC
       LIMIT 20`, [user.id]);
        if (purchases.length === 0) {
            await ctx.reply("📁 <b>Purchase History</b>\n\n" +
                "You haven't made any archive purchases yet.\n\n" +
                "Use /archive to view available files and pricing.", { parse_mode: "HTML" });
            return;
        }
        let message = "📁 <b>Purchase History</b>\n\n";
        message += `Total purchases: ${purchases.length}\n\n`;
        for (const purchase of purchases.slice(0, 10)) {
            const purchaseDate = new Date(purchase.created_at);
            const fileCounts = JSON.parse(purchase.file_counts);
            const totalFiles = Object.values(fileCounts).reduce((a, b) => a + b, 0);
            const statusEmoji = purchase.delivery_status === "completed"
                ? "✅"
                : purchase.delivery_status === "failed"
                    ? "❌"
                    : purchase.delivery_status === "delivering"
                        ? "⏳"
                        : "⏸️";
            const typeLabel = purchase.purchase_type === "full" ? "Full Archive" : "Incremental";
            message += `${statusEmoji} <b>${typeLabel}</b>\n`;
            message += `📅 ${purchaseDate.toLocaleDateString()} ${purchaseDate.toLocaleTimeString()}\n`;
            message += `💰 ${purchase.total_stars} ⭐ | 📦 ${totalFiles} files\n`;
            if (purchase.delivery_status === "failed" && purchase.delivery_error) {
                message += `⚠️ Error: ${purchase.delivery_error}\n`;
            }
            message += `\n`;
        }
        if (purchases.length > 10) {
            message += `<i>Showing 10 of ${purchases.length} purchases</i>\n\n`;
        }
        message += `\n<i>💡 Use /archive to purchase more files</i>`;
        await ctx.reply(message, { parse_mode: "HTML" });
        logger_1.logger.info(`User ${user.alias} viewed purchase history`, {
            userId: user.id,
            totalPurchases: purchases.length,
        });
    }
    catch (error) {
        logger_1.logger.error("Error in /purchases command", { error, userId: user.id });
        await ctx.reply("❌ An error occurred while retrieving your purchase history. Please try again later.");
    }
});
/**
 * /archive command - Purchase and download lobby archive (user version)
 */
exports.archiveCommands.command("archive", async (ctx) => {
    const user = ctx.dbUser;
    const { isArchivePaymentsEnabled } = await Promise.resolve().then(() => __importStar(require("../../../services/paymentService")));
    if (!isArchivePaymentsEnabled()) {
        await ctx.reply("❌ The archive purchase feature is currently disabled.", {
            parse_mode: "HTML",
        });
        return;
    }
    if (!user.alias) {
        await ctx.reply("Please set your alias first with /start");
        return;
    }
    try {
        const { getArchiveFileCounts } = await Promise.resolve().then(() => __importStar(require("../../../services/archiveService")));
        const { calculateArchivePrice, getLastArchivePurchase, getArchiveFileCountsSince, } = await Promise.resolve().then(() => __importStar(require("../../../services/paymentService")));
        const { InlineKeyboard } = await Promise.resolve().then(() => __importStar(require("grammy")));
        const allCounts = await getArchiveFileCounts();
        const totalFiles = Object.values(allCounts).reduce((a, b) => a + b, 0);
        if (totalFiles === 0) {
            await ctx.reply("📁 <b>Archive Empty</b>\n\n" +
                "No media files have been sent to the lobby yet.", { parse_mode: "HTML" });
            return;
        }
        const lastPurchase = await getLastArchivePurchase(user.id);
        const fullPrice = calculateArchivePrice(allCounts);
        let message = "📁 <b>Lobby Archive</b>\n\n";
        message += "<b>📊 Available Files:</b>\n\n";
        message += `📸 Photos: ${allCounts.photo || 0}\n`;
        message += `🎥 Videos: ${allCounts.video || 0}\n`;
        message += `📄 Documents: ${allCounts.document || 0}\n`;
        message += `🎵 Audio: ${allCounts.audio || 0}\n`;
        message += `🎙️ Voice: ${allCounts.voice || 0}\n`;
        message += `🎬 GIFs: ${allCounts.animation || 0}\n`;
        message += `📹 Video Notes: ${allCounts.video_note || 0}\n`;
        message += `🎨 Stickers: ${allCounts.sticker || 0}\n\n`;
        message += `━━━━━━━━━━━━━━━━━━━━\n`;
        message += `<b>Total Files:</b> ${totalFiles}\n\n`;
        message += "<b>💰 Full Archive Price:</b>\n";
        for (const [type, price] of Object.entries(fullPrice.breakdown)) {
            message += `  • ${type}: ${price} ⭐\n`;
        }
        message += `\n<b>Total:</b> ${fullPrice.total} ⭐ Telegram Stars\n\n`;
        const archiveKeyboard = new InlineKeyboard()
            .text(`💎 Buy Full Archive (${fullPrice.total} ⭐)`, `buy_archive:full`);
        const categoryLabels = {
            photo: "📸 Photos",
            video: "🎥 Videos",
            document: "📄 Documents",
            audio: "🎵 Audio",
            voice: "🎙️ Voice",
            animation: "🎬 GIFs",
            video_note: "📹 Video Notes",
            sticker: "🎨 Stickers",
        };
        for (const [type, count] of Object.entries(allCounts)) {
            if (count > 0) {
                const categoryPrice = calculateArchivePrice({ [type]: count });
                const label = categoryLabels[type] || type;
                archiveKeyboard.row().text(`${label} (${count}) - ${categoryPrice.total} ⭐`, `buy_archive:category:${type}`);
            }
        }
        if (lastPurchase) {
            const lastPurchaseDate = new Date(lastPurchase.created_at);
            const newCounts = await getArchiveFileCountsSince(lastPurchaseDate);
            const newTotal = Object.values(newCounts).reduce((a, b) => a + b, 0);
            if (newTotal > 0) {
                const incrementalPrice = calculateArchivePrice(newCounts);
                message += `\n<b>🔄 New Since Last Purchase:</b>\n`;
                message += `Last purchase: ${lastPurchaseDate.toLocaleDateString()}\n`;
                message += `New files: ${newTotal}\n`;
                message += `Price: ${incrementalPrice.total} ⭐\n\n`;
                archiveKeyboard.row().text(`📥 Buy Incremental (${incrementalPrice.total} ⭐)`, `buy_archive:incremental`);
            }
            else {
                message += `\n<i>ℹ️ No new files since your last purchase (${lastPurchaseDate.toLocaleDateString()})</i>\n\n`;
            }
        }
        archiveKeyboard.row().text("🎟️ Have a voucher code?", "voucher:enter");
        message += `\n<i>💡 One-time download. Each purchase requires a new payment.</i>`;
        await ctx.reply(message, {
            parse_mode: "HTML",
            reply_markup: archiveKeyboard,
        });
        logger_1.logger.info(`User ${user.alias} viewed archive pricing`, {
            userId: user.id,
            totalFiles,
            fullPrice: fullPrice.total,
        });
    }
    catch (error) {
        logger_1.logger.error("Error in /archive command", { error, userId: user.id });
        await ctx.reply("❌ An error occurred while retrieving archive information. Please try again later.");
    }
});
