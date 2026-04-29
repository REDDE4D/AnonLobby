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
exports.informationCommands = void 0;
const grammy_1 = require("grammy");
const config_1 = require("../../../utils/config");
const logger_1 = require("../../../utils/logger");
const telegram_1 = require("../../../utils/telegram");
exports.informationCommands = new grammy_1.Composer();
/**
 * /test command
 */
exports.informationCommands.command("test", async (ctx) => {
    const user = ctx.dbUser;
    await ctx.reply(`✅ <b>Bot is working!</b>\n\n` +
        `👤 Your alias: ${(0, telegram_1.escapeHtml)(user.alias || "Not set")}\n` +
        `🆔 User ID: ${user.id}\n` +
        `📊 Status: ${user.is_banned ? "Banned" : "Active"}`, { parse_mode: "HTML" });
});
/**
 * /rules command
 */
exports.informationCommands.command("rules", async (ctx) => {
    const { getActiveRules, formatRulesMessage } = await Promise.resolve().then(() => __importStar(require("../../services/rulesService")));
    const rules = await getActiveRules();
    const message = formatRulesMessage(rules);
    await ctx.reply(message, { parse_mode: "HTML" });
});
/**
 * /welcome command
 */
exports.informationCommands.command("welcome", async (ctx) => {
    const { getActiveWelcomeMessage, formatWelcomeMessage } = await Promise.resolve().then(() => __importStar(require("../../services/welcomeService")));
    const welcomeMessage = await getActiveWelcomeMessage();
    const message = formatWelcomeMessage(welcomeMessage);
    await ctx.reply(message, { parse_mode: "HTML" });
});
/**
 * /version command - display bot version
 */
exports.informationCommands.command("version", async (ctx) => {
    // Dynamic import to avoid TypeScript compilation issues with JSON modules
    const { readFile } = await Promise.resolve().then(() => __importStar(require("fs/promises")));
    const { join } = await Promise.resolve().then(() => __importStar(require("path")));
    try {
        const packageJsonPath = join(__dirname, "../../../../package.json");
        const packageJsonContent = await readFile(packageJsonPath, "utf-8");
        const packageJson = JSON.parse(packageJsonContent);
        const version = packageJson.version;
        const name = packageJson.name;
        await ctx.reply(`🤖 <b>${config_1.config.lobbyName} Bot</b>\n\n` +
            `<b>Version:</b> ${version}\n` +
            `<b>Package:</b> ${name}\n\n` +
            `<i>Running smoothly! 🚀</i>`, { parse_mode: "HTML" });
    }
    catch (error) {
        logger_1.logger.error("Error reading package.json", { error });
        await ctx.reply(`🤖 <b>${config_1.config.lobbyName} Bot</b>\n\n` +
            `<i>Version information unavailable</i>`, { parse_mode: "HTML" });
    }
});
