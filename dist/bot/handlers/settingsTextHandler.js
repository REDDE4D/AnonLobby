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
exports.settingsTextHandler = void 0;
const grammy_1 = require("grammy");
const logger_1 = require("../../utils/logger");
const adminMenuCallbacks_1 = require("./callbacks/adminMenuCallbacks");
const settingsService_1 = require("../services/settingsService");
const settingsManager_1 = require("../../utils/settingsManager");
const auditLog_1 = require("../../utils/auditLog");
/**
 * Parse banned alias input - accepts JSON, comma-separated, space-separated, or add/remove operations
 *
 * Supports:
 * - JSON: ["admin", "mod"]
 * - Comma-separated: admin, mod, moderator
 * - Space-separated: admin mod moderator
 * - Add word: +word or add word
 * - Remove word: -word or remove word
 *
 * @param input - User input string
 * @param currentList - Current banned words list (for add/remove operations)
 * @returns Parsed array of banned words
 */
function parseBannedAliasInput(input, currentList = []) {
    const trimmed = input.trim();
    // Check for add/remove operations
    if (trimmed.startsWith('+') || trimmed.toLowerCase().startsWith('add ')) {
        // Add word(s) to existing list
        const wordToAdd = trimmed.startsWith('+')
            ? trimmed.substring(1).trim()
            : trimmed.substring(4).trim(); // Remove "add "
        if (!wordToAdd) {
            throw new Error('No word specified to add');
        }
        // Parse the word(s) to add (could be comma or space separated)
        const wordsToAdd = wordToAdd.includes(',')
            ? wordToAdd.split(',').map(w => w.trim()).filter(w => w.length > 0)
            : wordToAdd.split(/\s+/).filter(w => w.length > 0);
        // Add to current list (avoiding duplicates)
        const newList = [...currentList];
        for (const word of wordsToAdd) {
            if (!newList.includes(word)) {
                newList.push(word);
            }
        }
        return newList;
    }
    if (trimmed.startsWith('-') || trimmed.toLowerCase().startsWith('remove ')) {
        // Remove word(s) from existing list
        const wordToRemove = trimmed.startsWith('-')
            ? trimmed.substring(1).trim()
            : trimmed.substring(7).trim(); // Remove "remove "
        if (!wordToRemove) {
            throw new Error('No word specified to remove');
        }
        // Parse the word(s) to remove (could be comma or space separated)
        const wordsToRemove = wordToRemove.includes(',')
            ? wordToRemove.split(',').map(w => w.trim()).filter(w => w.length > 0)
            : wordToRemove.split(/\s+/).filter(w => w.length > 0);
        // Remove from current list
        return currentList.filter(w => !wordsToRemove.includes(w));
    }
    // Not an add/remove operation - replace entire list
    // Try JSON first (backwards compatibility)
    if (trimmed.startsWith('[')) {
        try {
            const parsed = JSON.parse(trimmed);
            if (Array.isArray(parsed)) {
                return parsed.map(w => w.trim()).filter(w => w.length > 0);
            }
        }
        catch {
            // Not valid JSON, fall through to other parsing
        }
    }
    // Try comma-separated
    if (trimmed.includes(',')) {
        return trimmed.split(',').map(w => w.trim()).filter(w => w.length > 0);
    }
    // Try space-separated (split on whitespace)
    return trimmed.split(/\s+/).filter(w => w.length > 0);
}
/**
 * Text handler for admin setting edits
 * This middleware intercepts text messages when a user has an active setting edit session
 * and processes the input as a setting value update.
 *
 * IMPORTANT: This must be placed BEFORE the relay middleware in the middleware chain
 * to prevent setting values from being relayed to the lobby.
 */
exports.settingsTextHandler = new grammy_1.Composer();
exports.settingsTextHandler.on("message:text", async (ctx, next) => {
    const user = ctx.dbUser;
    // Check if user has an active setting edit session
    const session = (0, adminMenuCallbacks_1.getSettingEditSession)(user.telegram_id);
    if (!session) {
        // No active session, pass to next middleware (relay)
        return next();
    }
    // User has an active session, process the setting update
    try {
        const inputValue = ctx.message.text.trim();
        // Parse the value based on type
        let parsedValue;
        const { getSetting } = await Promise.resolve().then(() => __importStar(require("../services/settingsService")));
        const setting = await getSetting(session.key);
        if (!setting) {
            await ctx.reply("❌ Setting not found. Please try again with /settings");
            (0, adminMenuCallbacks_1.clearSettingEditSession)(user.telegram_id);
            return;
        }
        // Parse based on setting type
        if (setting.type === "boolean") {
            const lowerValue = inputValue.toLowerCase();
            if (lowerValue === "true" ||
                lowerValue === "yes" ||
                lowerValue === "1" ||
                lowerValue === "enable" ||
                lowerValue === "enabled") {
                parsedValue = true;
            }
            else if (lowerValue === "false" ||
                lowerValue === "no" ||
                lowerValue === "0" ||
                lowerValue === "disable" ||
                lowerValue === "disabled") {
                parsedValue = false;
            }
            else {
                await ctx.reply("❌ Invalid boolean value. Please use: true/false, yes/no, enable/disable, or 1/0");
                return;
            }
        }
        else if (setting.type === "number") {
            parsedValue = parseFloat(inputValue);
            if (isNaN(parsedValue)) {
                await ctx.reply("❌ Invalid number. Please enter a valid numeric value.");
                return;
            }
        }
        else if (setting.type === "json") {
            // Special handling for alias_banned_words - accept multiple formats
            if (session.key === 'alias_banned_words') {
                try {
                    // Get current list for add/remove operations
                    const currentList = settingsManager_1.settingsManager.getAliasBannedWords();
                    parsedValue = parseBannedAliasInput(inputValue, currentList);
                }
                catch (error) {
                    await ctx.reply("❌ Invalid input. Please enter words in one of these formats:\n\n" +
                        "• Add word(s): +word or add word (e.g., +unnamed or add test spam)\n" +
                        "• Remove word(s): -word or remove word (e.g., -admin or remove mod staff)\n" +
                        "• Replace all: admin, mod, moderator (comma or space separated)\n" +
                        "• JSON: [\"admin\", \"mod\"]\n\n" +
                        `Error: ${error instanceof Error ? error.message : "Unknown error"}`);
                    return;
                }
            }
            else {
                // Other JSON settings - use standard JSON.parse
                try {
                    parsedValue = JSON.parse(inputValue);
                }
                catch (error) {
                    await ctx.reply("❌ Invalid JSON. Please enter a valid JSON string.\n\n" +
                        `Error: ${error instanceof Error ? error.message : "Unknown error"}`);
                    return;
                }
            }
        }
        else {
            // String type
            parsedValue = inputValue;
        }
        // Update the setting
        await (0, settingsService_1.updateSetting)(session.key, parsedValue, user.telegram_id);
        // Refresh settings manager cache
        await settingsManager_1.settingsManager.refresh();
        // Clear the session
        (0, adminMenuCallbacks_1.clearSettingEditSession)(user.telegram_id);
        // Log the action
        await (0, auditLog_1.auditAdminAction)(user.alias, `Setting Updated: ${session.key}`, `New value: ${parsedValue}`);
        const label = session.key
            .split("_")
            .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
            .join(" ");
        await ctx.reply(`✅ <b>Setting Updated Successfully</b>\n\n` +
            `<b>${label}:</b> ${parsedValue}\n\n` +
            `Use /settings to return to the settings menu.`, { parse_mode: "HTML" });
        logger_1.logger.info(`Setting '${session.key}' updated to '${parsedValue}' by ${user.alias} via text input`);
    }
    catch (error) {
        logger_1.logger.error("Failed to update setting via text input", {
            session,
            error,
        });
        await ctx.reply(`❌ <b>Failed to update setting</b>\n\n` +
            `Error: ${error instanceof Error ? error.message : "Unknown error"}\n\n` +
            `Please try again with /settings`, { parse_mode: "HTML" });
        // Clear the session on error
        (0, adminMenuCallbacks_1.clearSettingEditSession)(user.telegram_id);
    }
});
