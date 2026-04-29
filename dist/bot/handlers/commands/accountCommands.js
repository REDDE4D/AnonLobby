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
exports.accountCommands = void 0;
const grammy_1 = require("grammy");
const config_1 = require("../../../utils/config");
exports.accountCommands = new grammy_1.Composer();
/**
 * /leave command - permanently leave the lobby
 */
exports.accountCommands.command("leave", async (ctx) => {
    const user = ctx.dbUser;
    if (!user.alias) {
        await ctx.reply("❌ You haven't joined the lobby yet. Use /start to join.");
        return;
    }
    // Import InlineKeyboard for inline keyboard
    const { InlineKeyboard } = await Promise.resolve().then(() => __importStar(require("grammy")));
    // Send confirmation message with inline buttons
    await ctx.reply(`⚠️ <b>Leave ${config_1.config.lobbyName}</b>\n\n` +
        `Are you sure you want to permanently leave the lobby?\n\n` +
        `<b>This action will:</b>\n` +
        `• Delete your account and all your data\n` +
        `• Remove all your messages from the lobby\n` +
        `• Clear your reputation and statistics\n` +
        `• Cannot be undone\n\n` +
        `You can always rejoin later by using /start again.`, {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard()
            .text("✅ Yes, Leave", "confirm_leave")
            .text("❌ Cancel", "cancel_leave"),
    });
});
