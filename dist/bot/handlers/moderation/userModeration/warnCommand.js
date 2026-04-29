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
exports.warnCommandHandler = void 0;
const grammy_1 = require("grammy");
const user_1 = require("../../../services/user");
const moderationService_1 = require("../../../services/moderationService");
const telegram_1 = require("../../../../utils/telegram");
const logger_1 = require("../../../../utils/logger");
const auditLog_1 = require("../../../../utils/auditLog");
const shared_1 = require("../shared");
const roleService_1 = require("../../../services/roleService");
exports.warnCommandHandler = new grammy_1.Composer();
/**
 * /warn command
 */
exports.warnCommandHandler.command("warn", async (ctx) => {
    if (!(0, shared_1.isMod)(ctx)) {
        await ctx.reply("❌ This command is only available to moderators and admins.");
        return;
    }
    const user = ctx.dbUser;
    const parts = ctx.message.text.split(" ");
    // Check if this is a reply to a message
    const replyResult = await (0, shared_1.getAliasFromReply)(ctx);
    let targetAlias = null;
    let reason;
    if (replyResult.alias) {
        // Reply-based: all parts after command are the reason
        targetAlias = replyResult.alias;
        reason = parts.slice(1).join(" ") || "No reason provided";
    }
    else if (replyResult.errorMessage && parts.length < 2) {
        // Reply failed and no arguments provided - user intended reply-based usage
        await ctx.reply(replyResult.errorMessage, { parse_mode: "HTML" });
        return;
    }
    else {
        // Traditional command usage
        if (parts.length < 2) {
            await ctx.reply("❓ <b>Warn User</b>\n\n" +
                "Usage: `/warn <alias> [reason]` or reply to a message with `/warn [reason]`\n\n" +
                "Issues a warning to a user.", { parse_mode: "HTML" });
            return;
        }
        const { alias: extractedAlias, remainingArgs, searchedAlias, } = await (0, shared_1.extractAliasAndArgs)(parts.slice(1));
        if (!extractedAlias) {
            const suggestions = searchedAlias
                ? await (0, user_1.findSimilarAliases)(searchedAlias)
                : [];
            let message = `❌ User not found. Make sure the alias is correct.`;
            if (suggestions.length > 0) {
                message += `\n\n<b>Did you mean:</b>\n`;
                suggestions.forEach((alias) => {
                    message += `• ${(0, telegram_1.escapeHtml)(alias)}\n`;
                });
            }
            await ctx.reply(message, { parse_mode: "HTML" });
            return;
        }
        targetAlias = extractedAlias;
        reason = remainingArgs.join(" ") || "No reason provided";
    }
    const targetUser = await (0, user_1.getUserByAlias)(targetAlias);
    if (!targetUser) {
        const suggestions = await (0, user_1.findSimilarAliases)(targetAlias);
        let message = `❌ User with alias "${(0, telegram_1.escapeHtml)(targetAlias)}" not found.`;
        if (suggestions.length > 0) {
            message += `\n\n<b>Did you mean:</b>\n`;
            suggestions.forEach((alias) => {
                message += `• ${(0, telegram_1.escapeHtml)(alias)}\n`;
            });
        }
        await ctx.reply(message, { parse_mode: "HTML" });
        return;
    }
    if (!(0, roleService_1.canModerate)(user, targetUser)) {
        await ctx.reply("❌ You cannot moderate users with equal or higher authority.");
        return;
    }
    try {
        const result = await (0, moderationService_1.issueWarning)(targetUser.id, user.id, reason, replyResult.originalMessage?.id);
        const warningCount = await (0, moderationService_1.getUserWarnings)(targetUser.id);
        // Capture evidence for the warning
        const { captureEvidence } = await Promise.resolve().then(() => __importStar(require("../../../services/evidenceService")));
        await captureEvidence({ warningId: result.warning.id, messageId: replyResult.originalMessage?.id });
        // Send unified warning notification to target user
        const { sendWarningNotification, sendWarningLobbyNotification, } = await Promise.resolve().then(() => __importStar(require("../../../services/moderationNotificationService")));
        await sendWarningNotification(ctx.api, targetUser, user, reason, result.warning.id, result.autoBanned, replyResult.originalMessage || null);
        // Invalidate cache so user stops receiving messages immediately
        const { invalidateRecipientCache } = await Promise.resolve().then(() => __importStar(require("../../../services/user/recipientFilter")));
        invalidateRecipientCache();
        // Send unified lobby notification
        await sendWarningLobbyNotification(targetAlias, user, reason, warningCount.length, result.autoBanned);
        await ctx.reply(`✅ Warning issued to ${targetAlias}.` +
            (result.autoBanned
                ? ` User was automatically permanently banned for accumulating 3 warnings.`
                : ``));
        (0, logger_1.logModAction)(user.telegram_id, targetUser.telegram_id, "warn", reason);
        // Send audit log to admin group
        await (0, auditLog_1.auditModAction)(user.alias || "Moderator", targetAlias, result.autoBanned ? "Warning issued (auto-banned)" : "Warning issued", reason, targetUser.id);
    }
    catch (error) {
        logger_1.logger.error("Error issuing warning", { error });
        await (0, auditLog_1.logCriticalError)(`Failed to issue warning to ${targetAlias}`, {
            moderator: user.alias,
            targetAlias,
            reason,
            error: error instanceof Error ? error.message : String(error),
        }).catch(() => { });
        await ctx.reply("❌ An error occurred.");
    }
});
