// AUTO-DECOMPILED from server dist/ for v3.17.1 recovery.
// Original TypeScript source was lost; this is reconstructed from compiled JavaScript.
// You will need to: (a) restore type annotations, (b) clean up tsc-generated patterns,
// (c) reformat to match codebase style, (d) verify imports against the rest of the tree.

import * as grammy from "grammy";
import * as logger from "../../../utils/logger";
import * as user from "../../services/user";
import * as banManagement from "../../services/user/banManagement";
import * as moderationService from "../../services/moderationService";
import * as moderationService_2 from "../../services/moderationService";
import * as telegram from "../../../utils/telegram";
import * as rateLimit from "../../services/rateLimit";
import * as auditLog from "../../../utils/auditLog";
import * as helpers from "./shared/helpers";
import * as duration from "../../../utils/duration";
export const didYouMeanCallbacks = new grammy.Composer();
/**
 * Cancel "did you mean" action
 */
didYouMeanCallbacks.callbackQuery("didyoumean:cancel", async (ctx) => {
    try {
        await ctx.deleteMessage();
    }
    catch (error) {
        // Message might already be deleted
        logger.logger.debug("Failed to delete did you mean message", { error });
    }
    await helpers.safeAnswerCallback(ctx, "Cancelled");
});
/**
 * Handle "did you mean" callback for all commands
 * Format: didyoumean:<command>:<alias>[:<additionalArgs>]
 */
didYouMeanCallbacks.callbackQuery(/^didyoumean:([^:]+):([^:]+)(?::(.+))?$/, async (ctx) => {
    const user = ctx.dbUser;
    const command = ctx.match[1];
    const alias = ctx.match[2];
    const additionalArgs = ctx.match[3];
    // Delete the suggestion message
    try {
        await ctx.deleteMessage();
    }
    catch (error) {
        logger.logger.debug("Failed to delete suggestion message", { error });
    }
    // Get the target user
    const targetUser = await user.getUserByAlias(alias);
    if (!targetUser) {
        await ctx.reply(`❌ User with alias "${telegram.escapeHtml(alias)}" not found anymore.`, { parse_mode: "HTML" });
        await helpers.safeAnswerCallback(ctx);
        return;
    }
    try {
        // Execute the command based on type
        switch (command) {
            case "promote":
                {
                    const role = additionalArgs;
                    if (!["user", "mod", "admin"].includes(role)) {
                        await ctx.reply("❌ Invalid role");
                        return;
                    }
                    await user.setUserRole(targetUser.id, role);
                    // Invalidate recipient cache so the promoted user starts receiving messages immediately
                    const { invalidateRecipientCache: invalidateRecipientCachePromote } = await Promise.resolve().then(() => __importStar(require("../../services/user/recipientFilter")));
                    invalidateRecipientCachePromote();
                    await ctx.reply(`✅ ${telegram.escapeHtml(alias)} is now a ${role}.`);
                    await rateLimit.sendMessageRateLimited(ctx.api, targetUser.telegram_id, `🎖️ Your role has been changed to: <b>${role}</b>`, { parse_mode: "HTML" });
                    await auditLog.auditAdminAction(user.alias, `User Promoted: ${alias}`, `New role: ${role}`);
                }
                break;
            case "whitelist":
                {
                    await user.setWhitelist(targetUser.id, true);
                    await ctx.reply(`✅ ${telegram.escapeHtml(alias)} has been added to whitelist.`);
                    await auditLog.auditAdminAction(user.alias, `User Whitelisted: ${alias}`, "Media auto-approved without review");
                }
                break;
            case "unwhitelist":
                {
                    await user.setWhitelist(targetUser.id, false);
                    await ctx.reply(`✅ ${telegram.escapeHtml(alias)} has been removed from whitelist.`);
                    await auditLog.auditAdminAction(user.alias, `User Unwhitelisted: ${alias}`, "Media now requires approval again");
                }
                break;
            case "warn":
                {
                    const reason = additionalArgs || "No reason provided";
                    const warnResult = await moderationService.issueWarning(targetUser.id, user.id, reason);
                    const { captureEvidence: captureWarnEv } = await Promise.resolve().then(() => __importStar(require("../../services/evidenceService")));
                    await captureWarnEv({ warningId: warnResult.warning.id });
                    const warningCount = await moderationService.getActiveWarningsCount(targetUser.id);
                    await ctx.reply(`⚠️ ${telegram.escapeHtml(alias)} has been warned.\nReason: ${telegram.escapeHtml(reason)}\nTotal warnings: ${warningCount}`);
                    await rateLimit.sendMessageRateLimited(ctx.api, targetUser.telegram_id, `⚠️ You have received a warning.\n<b>Reason:</b> ${telegram.escapeHtml(reason)}\n\nTotal warnings: ${warningCount}`, { parse_mode: "HTML" });
                    await auditLog.auditAdminAction(user.alias, `User Warned: ${alias}`, `Reason: ${reason} (Total: ${warningCount})`);
                }
                break;
            case "kick":
                {
                    const reason = additionalArgs || "No reason provided";
                    await moderationService.issueKick(targetUser.id, user.id, reason);
                    await ctx.reply(`👢 ${telegram.escapeHtml(alias)} has been kicked.\nReason: ${telegram.escapeHtml(reason)}`);
                    await rateLimit.sendMessageRateLimited(ctx.api, targetUser.telegram_id, `👢 You have been kicked from the lobby.\n<b>Reason:</b> ${telegram.escapeHtml(reason)}\n\nYou can rejoin anytime.`, { parse_mode: "HTML" });
                    await auditLog.auditAdminAction(user.alias, `User Kicked: ${alias}`, `Reason: ${reason}`);
                }
                break;
            case "ban":
                {
                    const reason = additionalArgs || "No reason provided";
                    await moderationService.issueBan(targetUser.id, user.id, reason);
                    await ctx.reply(`🚫 ${telegram.escapeHtml(alias)} has been permanently banned.\nReason: ${telegram.escapeHtml(reason)}`);
                    await rateLimit.sendMessageRateLimited(ctx.api, targetUser.telegram_id, `🚫 You have been permanently banned from the lobby.\n<b>Reason:</b> ${telegram.escapeHtml(reason)}`, { parse_mode: "HTML" });
                    await auditLog.auditAdminAction(user.alias, `User Banned: ${alias}`, `Reason: ${reason}`);
                }
                break;
            case "unban":
                {
                    await banManagement.unbanUser(targetUser.id);
                    await ctx.reply(`✅ ${telegram.escapeHtml(alias)} has been unbanned.`);
                    await rateLimit.sendMessageRateLimited(ctx.api, targetUser.telegram_id, `✅ You have been unbanned from the lobby. Welcome back!`, { parse_mode: "HTML" });
                    await auditLog.auditAdminAction(user.alias, `User Unbanned: ${alias}`, "Ban removed");
                    // Sync lobby topics for the unbanned user
                    const { syncTopicsIfEnabled } = await Promise.resolve().then(() => __importStar(require("../../services/topicService")));
                    await syncTopicsIfEnabled(ctx.api, targetUser.telegram_id, targetUser.id, targetUser.role_id, targetUser.is_whitelisted);
                }
                break;
            case "mute":
                {
                    // Parse duration and reason from additionalArgs
                    // Format: "duration::reason" (using :: to separate because reason might contain :)
                    const parts = (additionalArgs || "").split("::");
                    const durationStr = parts[0] || "1h";
                    const reason = parts[1] || "No reason provided";
                    // Parse duration string to minutes
                    const durationMinutes = duration.parseDuration(durationStr);
                    await moderationService.issueMute(targetUser.id, user.id, reason, durationMinutes);
                    // Invalidate cache so user stops sending messages immediately
                    const { invalidateRecipientCache: invalidateRecipientCacheMute } = await Promise.resolve().then(() => __importStar(require("../../services/user/recipientFilter")));
                    invalidateRecipientCacheMute();
                    await ctx.reply(`🔇 ${telegram.escapeHtml(alias)} has been muted for ${telegram.escapeHtml(durationStr)}.\nReason: ${telegram.escapeHtml(reason)}`);
                    await rateLimit.sendMessageRateLimited(ctx.api, targetUser.telegram_id, `🔇 You have been muted for ${durationStr}.\n<b>Reason:</b> ${telegram.escapeHtml(reason)}`, { parse_mode: "HTML" });
                    await auditLog.auditAdminAction(user.alias, `User Muted: ${alias}`, `Duration: ${durationStr}, Reason: ${reason}`);
                }
                break;
            case "unmute":
                {
                    await moderationService.unmuteUser(targetUser.id);
                    // Invalidate cache so user can send messages immediately
                    const { invalidateRecipientCache } = await Promise.resolve().then(() => __importStar(require("../../services/user/recipientFilter")));
                    invalidateRecipientCache();
                    await ctx.reply(`🔊 ${telegram.escapeHtml(alias)} has been unmuted.`);
                    await rateLimit.sendMessageRateLimited(ctx.api, targetUser.telegram_id, `🔊 You have been unmuted. You can send messages again.`, { parse_mode: "HTML" });
                    await auditLog.auditAdminAction(user.alias, `User Unmuted: ${alias}`, "Mute removed");
                }
                break;
            case "delwarn":
                {
                    await moderationService_2.deleteLastWarning(targetUser.id);
                    await ctx.reply(`✅ Last warning deleted for ${telegram.escapeHtml(alias)}.`);
                    await auditLog.auditAdminAction(user.alias, `Warning Deleted: ${alias}`, "Last warning removed from record");
                }
                break;
            case "delkick":
                {
                    await moderationService_2.deleteLastKick(targetUser.id);
                    await ctx.reply(`✅ Last kick deleted for ${telegram.escapeHtml(alias)}.`);
                    await auditLog.auditAdminAction(user.alias, `Kick Record Deleted: ${alias}`, "Last kick removed from record");
                }
                break;
            case "delban":
                {
                    await moderationService_2.deleteLastBan(targetUser.id);
                    await ctx.reply(`✅ Last ban deleted for ${telegram.escapeHtml(alias)}.`);
                    await auditLog.auditAdminAction(user.alias, `Ban Record Deleted: ${alias}`, "Last ban removed from record");
                }
                break;
            case "user":
                {
                    // Get user info and display - just show basic info, suggest full command
                    await ctx.reply(`👤 <b>User Information: ${telegram.escapeHtml(alias)}</b>\n\n` +
                        `ID: <code>${targetUser.telegram_id}</code>\n` +
                        `Alias: ${telegram.escapeHtml(alias)}\n` +
                        `Role: ${targetUser.role}\n` +
                        `Reputation: ${targetUser.reputation}\n\n` +
                        `Use <code>/user ${telegram.escapeHtml(alias)}</code> for full details.`, { parse_mode: "HTML" });
                }
                break;
            case "msglink":
                {
                    // This would need access to the message ID from the original command
                    // For now, show an error
                    await ctx.reply(`❌ Message link generation via button not supported yet. Please use the command directly.`);
                }
                break;
            default:
                await ctx.reply(`❌ Unknown command: ${command}`);
                logger.logger.warn(`Unknown did-you-mean command: ${command}`);
        }
        await helpers.safeAnswerCallback(ctx, "✅ Command executed", false);
    }
    catch (error) {
        logger.logger.error(`Failed to execute did-you-mean command: ${command}`, {
            error,
            alias,
            command,
        });
        await auditLog.logCriticalError(`Failed to execute ${command} via did-you-mean`, {
            command,
            alias,
            error: error instanceof Error ? error.message : String(error),
        }).catch(() => { });
        await ctx.reply(`❌ An error occurred while executing the command. Check the logs for details.`);
        await helpers.safeAnswerCallback(ctx, `❌ Failed: ${error instanceof Error ? error.message : "Unknown error"}`, true);
    }
});