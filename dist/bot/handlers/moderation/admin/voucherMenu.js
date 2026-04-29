"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.voucherInfoSessions = exports.voucherRevokeSessions = exports.voucherGenerationSessions = exports.voucherMenuHandler = void 0;
const grammy_1 = require("grammy");
const logger_1 = require("../../../../utils/logger");
const voucherService_1 = require("../../../services/voucherService");
const auditLog_1 = require("../../../../utils/auditLog");
exports.voucherMenuHandler = new grammy_1.Composer();
// Session storage for interactive flows
const voucherGenerationSessions = new Map();
exports.voucherGenerationSessions = voucherGenerationSessions;
const voucherRevokeSessions = new Map();
exports.voucherRevokeSessions = voucherRevokeSessions;
const voucherInfoSessions = new Map();
exports.voucherInfoSessions = voucherInfoSessions;
/**
 * /voucher command - Main voucher management menu
 */
exports.voucherMenuHandler.command("voucher", async (ctx) => {
    const user = ctx.dbUser;
    if (user.role !== "admin") {
        await ctx.reply("❌ This command is only available to administrators.");
        return;
    }
    try {
        const stats = await (0, voucherService_1.getVoucherStats)();
        let message = "🎟️ <b>Voucher Management</b>\n\n";
        message += "<b>📊 Statistics:</b>\n";
        message += `  • Unused: ${stats.unused || 0}\n`;
        message += `  • Redeemed: ${stats.redeemed || 0}\n`;
        message += `  • Revoked: ${stats.revoked || 0}\n`;
        message += `  • Expired: ${stats.expired || 0}\n\n`;
        message += "━━━━━━━━━━━━━━━━━━━━\n\n";
        message += "<i>Select an option below:</i>";
        const keyboard = new grammy_1.InlineKeyboard()
            .text("🎟️ Generate Vouchers", "voucher_menu:generate")
            .row()
            .text("📋 List Vouchers", "voucher_menu:list:unused:1")
            .row()
            .text("🔍 View Voucher Info", "voucher_menu:info")
            .text("🚫 Revoke Voucher", "voucher_menu:revoke")
            .row()
            .text("📜 Redemption History", "voucher_menu:history")
            .row()
            .text("❌ Close", "voucher_menu:close");
        await ctx.reply(message, {
            parse_mode: "HTML",
            reply_markup: keyboard,
        });
        logger_1.logger.info(`Admin ${user.alias} opened voucher menu`, {
            userId: user.id,
        });
    }
    catch (error) {
        logger_1.logger.error("Error showing voucher menu", { error, userId: user.id });
        await ctx.reply("❌ An error occurred. Please try again.");
    }
});
/**
 * Handle "Close" button
 */
exports.voucherMenuHandler.callbackQuery("voucher_menu:close", async (ctx) => {
    const userId = ctx.from?.id;
    if (userId) {
        voucherGenerationSessions.delete(userId);
        voucherRevokeSessions.delete(userId);
        voucherInfoSessions.delete(userId);
    }
    await ctx.answerCallbackQuery("Menu closed");
    await ctx.deleteMessage().catch(() => { });
});
/**
 * Handle "Generate Vouchers" button
 */
exports.voucherMenuHandler.callbackQuery("voucher_menu:generate", async (ctx) => {
    const user = ctx.dbUser;
    const userId = ctx.from?.id;
    if (!userId)
        return;
    try {
        await ctx.answerCallbackQuery();
        // Start generation flow
        voucherGenerationSessions.set(userId, { step: 'count' });
        let message = "🎟️ <b>Generate Vouchers</b>\n\n";
        message += "<b>Step 1/3:</b> How many vouchers to generate?\n\n";
        message += "<i>💡 Select a quantity or enter a custom number (1-100)</i>";
        const keyboard = new grammy_1.InlineKeyboard()
            .text("1", "voucher_gen:count:1")
            .text("5", "voucher_gen:count:5")
            .text("10", "voucher_gen:count:10")
            .row()
            .text("25", "voucher_gen:count:25")
            .text("50", "voucher_gen:count:50")
            .text("100", "voucher_gen:count:100")
            .row()
            .text("« Back to Menu", "voucher_menu:back")
            .text("❌ Cancel", "voucher_menu:close");
        await ctx.editMessageText(message, {
            parse_mode: "HTML",
            reply_markup: keyboard,
        });
    }
    catch (error) {
        logger_1.logger.error("Error in generate vouchers menu", { error, userId: user.id });
        await ctx.answerCallbackQuery("❌ An error occurred");
    }
});
/**
 * Handle voucher count selection
 */
exports.voucherMenuHandler.callbackQuery(/^voucher_gen:count:(\d+)$/, async (ctx) => {
    const user = ctx.dbUser;
    const userId = ctx.from?.id;
    const count = parseInt(ctx.match[1], 10);
    if (!userId)
        return;
    try {
        await ctx.answerCallbackQuery();
        const session = voucherGenerationSessions.get(userId);
        if (!session)
            return;
        session.count = count;
        session.step = 'expiry';
        voucherGenerationSessions.set(userId, session);
        let message = "🎟️ <b>Generate Vouchers</b>\n\n";
        message += `<b>Quantity:</b> ${count}\n\n`;
        message += "<b>Step 2/3:</b> Expiration period?\n\n";
        message += "<i>💡 Select how long vouchers will be valid</i>";
        const keyboard = new grammy_1.InlineKeyboard()
            .text("1 day", "voucher_gen:expiry:1")
            .text("7 days", "voucher_gen:expiry:7")
            .text("30 days", "voucher_gen:expiry:30")
            .row()
            .text("90 days", "voucher_gen:expiry:90")
            .text("Never expires", "voucher_gen:expiry:never")
            .row()
            .text("« Back", "voucher_menu:generate")
            .text("❌ Cancel", "voucher_menu:close");
        await ctx.editMessageText(message, {
            parse_mode: "HTML",
            reply_markup: keyboard,
        });
    }
    catch (error) {
        logger_1.logger.error("Error setting voucher count", { error, userId: user.id });
        await ctx.answerCallbackQuery("❌ An error occurred");
    }
});
/**
 * Handle expiry selection
 */
exports.voucherMenuHandler.callbackQuery(/^voucher_gen:expiry:(.+)$/, async (ctx) => {
    const user = ctx.dbUser;
    const userId = ctx.from?.id;
    const expiryArg = ctx.match[1];
    if (!userId)
        return;
    try {
        await ctx.answerCallbackQuery();
        const session = voucherGenerationSessions.get(userId);
        if (!session)
            return;
        session.expiresInDays = expiryArg === 'never' ? undefined : parseInt(expiryArg, 10);
        session.step = 'notes';
        voucherGenerationSessions.set(userId, session);
        const expiryText = session.expiresInDays ? `${session.expiresInDays} days` : "Never";
        let message = "🎟️ <b>Generate Vouchers</b>\n\n";
        message += `<b>Quantity:</b> ${session.count}\n`;
        message += `<b>Expires:</b> ${expiryText}\n\n`;
        message += "<b>Step 3/3:</b> Add notes? (Optional)\n\n";
        message += "<i>💡 You can skip notes or type a description for these vouchers</i>";
        const keyboard = new grammy_1.InlineKeyboard()
            .text("⏭️ Skip Notes", "voucher_gen:notes:skip")
            .row()
            .text("« Back", "voucher_gen:back_expiry")
            .text("❌ Cancel", "voucher_menu:close");
        await ctx.editMessageText(message, {
            parse_mode: "HTML",
            reply_markup: keyboard,
        });
    }
    catch (error) {
        logger_1.logger.error("Error setting voucher expiry", { error, userId: user.id });
        await ctx.answerCallbackQuery("❌ An error occurred");
    }
});
/**
 * Handle skip notes or generate
 */
exports.voucherMenuHandler.callbackQuery("voucher_gen:notes:skip", async (ctx) => {
    const user = ctx.dbUser;
    const userId = ctx.from?.id;
    if (!userId)
        return;
    try {
        await ctx.answerCallbackQuery("Generating vouchers...");
        const session = voucherGenerationSessions.get(userId);
        if (!session || !session.count)
            return;
        // Generate vouchers
        const vouchers = await (0, voucherService_1.createVouchers)({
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
        const keyboard = new grammy_1.InlineKeyboard()
            .text("🎟️ Generate More", "voucher_menu:generate")
            .row()
            .text("« Back to Menu", "voucher_menu:back");
        await ctx.editMessageText(message, {
            parse_mode: "HTML",
            reply_markup: keyboard,
        });
        logger_1.logger.info(`Admin ${user.alias} generated ${vouchers.length} vouchers`, {
            userId: user.id,
            count: vouchers.length,
            expiresInDays: session.expiresInDays,
        });
        // Log to audit trail
        await (0, auditLog_1.logVoucherGenerated)(user.alias || "Unknown", user.id, vouchers.length, session.expiresInDays, vouchers.map((v) => v.code));
    }
    catch (error) {
        logger_1.logger.error("Error generating vouchers", { error, userId: user.id });
        await ctx.answerCallbackQuery("❌ An error occurred");
    }
});
/**
 * Handle "Back to Menu" button
 */
exports.voucherMenuHandler.callbackQuery("voucher_menu:back", async (ctx) => {
    const user = ctx.dbUser;
    const userId = ctx.from?.id;
    if (userId) {
        voucherGenerationSessions.delete(userId);
        voucherRevokeSessions.delete(userId);
        voucherInfoSessions.delete(userId);
    }
    try {
        await ctx.answerCallbackQuery();
        const stats = await (0, voucherService_1.getVoucherStats)();
        let message = "🎟️ <b>Voucher Management</b>\n\n";
        message += "<b>📊 Statistics:</b>\n";
        message += `  • Unused: ${stats.unused || 0}\n`;
        message += `  • Redeemed: ${stats.redeemed || 0}\n`;
        message += `  • Revoked: ${stats.revoked || 0}\n`;
        message += `  • Expired: ${stats.expired || 0}\n\n`;
        message += "━━━━━━━━━━━━━━━━━━━━\n\n";
        message += "<i>Select an option below:</i>";
        const keyboard = new grammy_1.InlineKeyboard()
            .text("🎟️ Generate Vouchers", "voucher_menu:generate")
            .row()
            .text("📋 List Vouchers", "voucher_menu:list:unused:1")
            .row()
            .text("🔍 View Voucher Info", "voucher_menu:info")
            .text("🚫 Revoke Voucher", "voucher_menu:revoke")
            .row()
            .text("📜 Redemption History", "voucher_menu:history")
            .row()
            .text("❌ Close", "voucher_menu:close");
        await ctx.editMessageText(message, {
            parse_mode: "HTML",
            reply_markup: keyboard,
        });
    }
    catch (error) {
        logger_1.logger.error("Error returning to menu", { error, userId: user.id });
        await ctx.answerCallbackQuery("❌ An error occurred");
    }
});
/**
 * Handle "List Vouchers" button
 */
exports.voucherMenuHandler.callbackQuery(/^voucher_menu:list:(.+):(\d+)$/, async (ctx) => {
    const user = ctx.dbUser;
    const statusFilter = ctx.match[1];
    const page = parseInt(ctx.match[2], 10);
    try {
        await ctx.answerCallbackQuery();
        const status = statusFilter === "all" || !["unused", "redeemed", "revoked", "expired"].includes(statusFilter)
            ? undefined
            : statusFilter;
        const limit = 10;
        const offset = (page - 1) * limit;
        const vouchers = await (0, voucherService_1.listVouchers)({
            status,
            limit: limit + 1,
            offset,
        });
        const hasNextPage = vouchers.length > limit;
        const displayVouchers = vouchers.slice(0, limit);
        if (displayVouchers.length === 0) {
            await ctx.editMessageText(`📋 <b>No Vouchers Found</b>\n\n` +
                `${status ? `Filter: ${status}` : "Showing all vouchers"}\n\n` +
                `<i>Use "Generate Vouchers" to create new vouchers.</i>`, {
                parse_mode: "HTML",
                reply_markup: new grammy_1.InlineKeyboard()
                    .text("« Back to Menu", "voucher_menu:back"),
            });
            return;
        }
        const stats = await (0, voucherService_1.getVoucherStats)();
        let message = `📋 <b>Voucher List</b>\n\n`;
        message += `<b>📊 Stats:</b> Unused: ${stats.unused || 0} | Redeemed: ${stats.redeemed || 0}\n`;
        message += `<b>Filter:</b> ${status || "all"} | <b>Page:</b> ${page}\n`;
        message += `━━━━━━━━━━━━━━━━━━━━\n\n`;
        const statusEmoji = {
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
        const keyboard = new grammy_1.InlineKeyboard();
        // Pagination
        if (page > 1) {
            keyboard.text("« Prev", `voucher_menu:list:${statusFilter}:${page - 1}`);
        }
        if (hasNextPage) {
            keyboard.text("Next »", `voucher_menu:list:${statusFilter}:${page + 1}`);
        }
        if (page > 1 || hasNextPage) {
            keyboard.row();
        }
        // Filters
        keyboard
            .text("All", "voucher_menu:list:all:1")
            .text("Unused", "voucher_menu:list:unused:1")
            .text("Redeemed", "voucher_menu:list:redeemed:1")
            .row()
            .text("« Back to Menu", "voucher_menu:back");
        await ctx.editMessageText(message, {
            parse_mode: "HTML",
            reply_markup: keyboard,
        });
    }
    catch (error) {
        logger_1.logger.error("Error listing vouchers", { error, userId: user.id });
        await ctx.answerCallbackQuery("❌ An error occurred");
    }
});
/**
 * Handle "View Voucher Info" button
 */
exports.voucherMenuHandler.callbackQuery("voucher_menu:info", async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId)
        return;
    try {
        await ctx.answerCallbackQuery();
        voucherInfoSessions.set(userId, { awaitingCode: true });
        await ctx.editMessageText("🔍 <b>View Voucher Info</b>\n\n" +
            "Please type the voucher code you want to view.\n\n" +
            "<i>Format: XXXX-XXXX-XXXX</i>", {
            parse_mode: "HTML",
            reply_markup: new grammy_1.InlineKeyboard()
                .text("« Back to Menu", "voucher_menu:back")
                .row()
                .text("❌ Cancel", "voucher_menu:close"),
        });
    }
    catch (error) {
        await ctx.answerCallbackQuery("❌ An error occurred");
    }
});
/**
 * Handle "Revoke Voucher" button
 */
exports.voucherMenuHandler.callbackQuery("voucher_menu:revoke", async (ctx) => {
    const userId = ctx.from?.id;
    if (!userId)
        return;
    try {
        await ctx.answerCallbackQuery();
        voucherRevokeSessions.set(userId, { awaitingCode: true });
        await ctx.editMessageText("🚫 <b>Revoke Voucher</b>\n\n" +
            "Please type the voucher code you want to revoke.\n\n" +
            "<i>⚠️ Only unused vouchers can be revoked.\nFormat: XXXX-XXXX-XXXX</i>", {
            parse_mode: "HTML",
            reply_markup: new grammy_1.InlineKeyboard()
                .text("« Back to Menu", "voucher_menu:back")
                .row()
                .text("❌ Cancel", "voucher_menu:close"),
        });
    }
    catch (error) {
        await ctx.answerCallbackQuery("❌ An error occurred");
    }
});
/**
 * Handle "Redemption History" button
 */
exports.voucherMenuHandler.callbackQuery("voucher_menu:history", async (ctx) => {
    const user = ctx.dbUser;
    try {
        await ctx.answerCallbackQuery();
        const history = await (0, voucherService_1.getVoucherRedemptionHistory)(20);
        if (history.length === 0) {
            await ctx.editMessageText(`📜 <b>No Redemption History</b>\n\n<i>No vouchers have been redeemed yet.</i>`, {
                parse_mode: "HTML",
                reply_markup: new grammy_1.InlineKeyboard()
                    .text("« Back to Menu", "voucher_menu:back"),
            });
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
            reply_markup: new grammy_1.InlineKeyboard()
                .text("« Back to Menu", "voucher_menu:back"),
        });
    }
    catch (error) {
        logger_1.logger.error("Error viewing redemption history", { error, userId: user.id });
        await ctx.answerCallbackQuery("❌ An error occurred");
    }
});
