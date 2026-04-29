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
exports.welcomeCallbacks = void 0;
const grammy_1 = require("grammy");
const logger_1 = require("../../../utils/logger");
const helpers_1 = require("./shared/helpers");
exports.welcomeCallbacks = new grammy_1.Composer();
/**
 * Handle edit welcome message callback
 */
exports.welcomeCallbacks.callbackQuery(/^edit_welcome:(\d+)$/, async (ctx) => {
    const welcomeId = parseInt(ctx.match[1]);
    const user = ctx.dbUser;
    if (user.role !== "admin") {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    const { getActiveWelcomeMessage } = await Promise.resolve().then(() => __importStar(require("../../services/welcomeService")));
    const welcomeMessage = await getActiveWelcomeMessage();
    if (!welcomeMessage) {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Welcome message not found");
        return;
    }
    await (0, helpers_1.safeEditMessageText)(ctx, `<b>Edit Welcome Message</b>\n\n` +
        `<b>Current message:</b>\n${welcomeMessage.message}\n\n` +
        `Send me the new welcome message text:`, { parse_mode: "HTML" });
    // Set session for text input
    helpers_1.welcomeEditSessions.set(user.telegram_id, { id: welcomeId });
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
/**
 * Handle add welcome message callback
 */
exports.welcomeCallbacks.callbackQuery("add_welcome", async (ctx) => {
    const user = ctx.dbUser;
    if (user.role !== "admin") {
        await (0, helpers_1.safeAnswerCallback)(ctx, "❌ Admin only");
        return;
    }
    await (0, helpers_1.safeEditMessageText)(ctx, `<b>Add Welcome Message</b>\n\n` + `Send me the welcome message text:`, { parse_mode: "HTML" });
    // Set session for text input (no ID for new message)
    helpers_1.welcomeEditSessions.set(user.telegram_id, {});
    await (0, helpers_1.safeAnswerCallback)(ctx);
});
/**
 * Handle welcome message text input
 */
exports.welcomeCallbacks.on("message:text", async (ctx, next) => {
    const user = ctx.dbUser;
    // Check if user is in welcome edit mode
    const session = helpers_1.welcomeEditSessions.get(user.telegram_id);
    if (!session) {
        return next();
    }
    const text = ctx.message.text;
    // Skip if it's a command
    if (text.startsWith("/")) {
        return next();
    }
    try {
        const { updateWelcomeMessage, createWelcomeMessage } = await Promise.resolve().then(() => __importStar(require("../../services/welcomeService")));
        if (session.id) {
            // Update existing welcome message
            await updateWelcomeMessage(session.id, text);
            await ctx.reply(`✅ <b>Welcome Message Updated</b>\n\n` +
                `The welcome message has been successfully updated.\n\n` +
                `<b>New message:</b>\n${text}`, { parse_mode: "HTML" });
            logger_1.logger.info(`Admin ${user.id} updated welcome message ${session.id}`);
        }
        else {
            // Create new welcome message
            const welcomeMessage = await createWelcomeMessage(text);
            await ctx.reply(`✅ <b>Welcome Message Created</b>\n\n` +
                `A new welcome message has been created.\n\n` +
                `<b>Message:</b>\n${text}`, { parse_mode: "HTML" });
            logger_1.logger.info(`Admin ${user.id} created new welcome message ${welcomeMessage.id}`);
        }
        // Clean up session
        helpers_1.welcomeEditSessions.delete(user.telegram_id);
    }
    catch (error) {
        logger_1.logger.error("Error saving welcome message", { error, userId: user.id });
        await ctx.reply("❌ Error saving welcome message. Please try again.");
    }
});
