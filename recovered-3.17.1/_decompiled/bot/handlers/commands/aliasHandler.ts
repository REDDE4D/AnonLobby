// AUTO-DECOMPILED from server dist/ for v3.17.1 recovery.
// Original TypeScript source was lost; this is reconstructed from compiled JavaScript.
// You will need to: (a) restore type annotations, (b) clean up tsc-generated patterns,
// (c) reformat to match codebase style, (d) verify imports against the rest of the tree.

import * as grammy from "grammy";
import * as user from "../../services/user";
import * as rankService from "../../services/rankService";
import * as settingsManager from "../../../utils/settingsManager";
import * as logger from "../../../utils/logger";
import * as lruCache from "../../../utils/lruCache";
import * as telegram from "../../../utils/telegram";
import * as federationService from "../../services/federationService";
export const aliasHandler = new grammy.Composer();
// Track users in alias input mode
// Using LRUCache with 30-minute TTL to prevent memory leaks for abandoned setups
const aliasInputMode = new lruCache.LRUCache({
    maxSize: 1000,
    ttlMs: 30 * 60 * 1000, // 30 minutes
});
// Start automatic cleanup
aliasInputMode.startAutoCleanup();
/**
 * Export function to get the alias input mode cache
 * This allows other modules to set users into alias input mode
 */
export function getAliasInputMode() {
    return aliasInputMode;
}
/**
 * Handle alias input from users
 */
aliasHandler.on("message:text", async (ctx, next) => {
    const user = ctx.dbUser;
    // Check if user is in alias input mode
    if (!aliasInputMode.has(user.telegram_id)) {
        return next();
    }
    const text = ctx.message.text;
    // Skip if it's a command
    if (text.startsWith("/")) {
        return next();
    }
    // Validate alias
    const validation = user.validateAlias(text);
    if (!validation.valid) {
        await ctx.reply(`❌ ${validation.error}\n\nPlease try another alias:`);
        return;
    }
    // Check if alias is taken locally
    const taken = await user.isAliasTaken(text, user.id);
    if (taken) {
        await ctx.reply(`❌ The alias "${text}" is already taken.\n\nPlease choose a different alias:`);
        return;
    }
    // Check alias across federation (if in a federation)
    if (federationService.isInFederation()) {
        const federationCheck = await federationService.checkAliasAvailability(text, user.telegram_id);
        if (!federationCheck.available) {
            await ctx.reply(`❌ The alias "${text}" is already taken in the lobby network.\n\nPlease choose a different alias:`);
            return;
        }
    }
    // Set alias
    try {
        // Check if user already had an alias (changing vs first-time setting)
        const isChangingAlias = user.alias !== null;
        await user.setUserAlias(user.id, text);
        aliasInputMode.delete(user.telegram_id);
        const rankEmoji = rankService.getRankEmoji(user.reputation);
        // Different messages for first-time vs changing alias
        if (isChangingAlias) {
            // User is changing their existing alias
            await ctx.reply(`✅ <b>Alias Changed!</b>\n\n` +
                `Your new alias: ${rankEmoji} ${telegram.escapeHtml(text)}\n\n` +
                `Your alias has been successfully updated. Everyone in the lobby will now see your new alias.`, { parse_mode: "HTML" });
            logger.logger.info(`User ${user.telegram_id} changed alias`);
        }
        else {
            // User is setting alias for the first time
            // Consume invite code if one is pending (invite-only system)
            const { getInviteSession, clearInviteSession, consumeInviteCode } = await Promise.resolve().then(() => __importStar(require("../../services/invitationService")));
            const pendingInviteCode = getInviteSession(user.telegram_id);
            if (pendingInviteCode) {
                const consumeResult = await consumeInviteCode(pendingInviteCode, user.id);
                clearInviteSession(user.telegram_id);
                if (!consumeResult.success) {
                    // Invite code is no longer valid - clear alias and re-enter alias mode
                    const { query: dbQuery } = await Promise.resolve().then(() => __importStar(require("../../../db")));
                    await dbQuery(`UPDATE users SET alias = NULL WHERE id = $1`, [user.id]);
                    aliasInputMode.set(user.telegram_id, true);
                    await ctx.reply(`❌ <b>Invite Link Invalid</b>\n\n` +
                        `${consumeResult.error}\n\n` +
                        `Please use a valid invite link and try again.`, { parse_mode: "HTML" });
                    logger.logger.warn(`Invite code consumption failed during alias setup`, {
                        userId: user.id,
                        inviteCode: pendingInviteCode,
                        error: consumeResult.error,
                    });
                    return;
                }
                logger.logger.info(`Invite code consumed during alias setup`, {
                    userId: user.id,
                    inviteCode: pendingInviteCode,
                    invitationId: consumeResult.invitation?.id,
                });
            }
            const config = settingsManager.settingsManager.getApprovalConfiguration();
            // Check if instant mode is enabled
            if (config.enabled && config.mode === "instant") {
                // Instant mode - trigger approval immediately
                const initialReq = settingsManager.settingsManager.getInitialMediaRequirement();
                const mediaNote = initialReq > 0
                    ? `\n📸 Send ${initialReq} media items to complete your initial requirement.`
                    : "";
                await ctx.reply(`✅ <b>Alias Set!</b>\n\n` +
                    `Your alias: ${rankEmoji} ${telegram.escapeHtml(text)}\n\n` +
                    `⚡ <b>Instant Approval Mode</b>\n` +
                    `Your profile has been submitted for admin approval. You'll be notified once approved!${mediaNote}\n\n` +
                    `Type /help for more information while you wait.`, { parse_mode: "HTML" });
                logger.logger.info(`User ${user.telegram_id} set alias - triggering instant approval`);
                // Update user object with new alias
                user.alias = text;
                // Set initial window for media submission (instant mode still tracks initial media)
                if (initialReq > 0) {
                    const { query: dbQuery } = await Promise.resolve().then(() => __importStar(require("../../../db")));
                    const initialWindowMinutes = settingsManager.settingsManager.getInitialMediaWindowMinutes();
                    await dbQuery(`UPDATE users SET initial_window_expires_at = NOW() + INTERVAL '${initialWindowMinutes} minutes' WHERE id = $1`, [user.id]);
                }
                // Trigger approval request
                const { sendApprovalRequest } = await Promise.resolve().then(() => __importStar(require("../../middleware/relay/approvalFlow")));
                await sendApprovalRequest(ctx, user, []);
            }
            else {
                // Normal mode messages based on approval configuration
                let nextSteps = "";
                if (!config.enabled) {
                    // Approval disabled - auto-approve user immediately
                    const { query: dbQuery } = await Promise.resolve().then(() => __importStar(require("../../../db")));
                    const { invalidateRecipientCache } = await Promise.resolve().then(() => __importStar(require("../../services/user")));
                    await dbQuery(`UPDATE users SET is_approved = TRUE, joined_at = NOW() WHERE id = $1`, [user.id]);
                    invalidateRecipientCache();
                    logger.logger.info(`Auto-approved user ${user.telegram_id} (approval disabled)`);
                    // Sync lobby topics for the newly approved user (if topics enabled)
                    try {
                        const { settingsManager: sm } = await Promise.resolve().then(() => __importStar(require("../../../utils/settingsManager")));
                        if (sm.getTopicsEnabled()) {
                            const topicService = await Promise.resolve().then(() => __importStar(require("../../services/topicService")));
                            const { roleCache } = await Promise.resolve().then(() => __importStar(require("../../services/roleService")));
                            const userRole = user.role_id ? roleCache.getById(user.role_id) : null;
                            const isStaff = (userRole?.hierarchy_level ?? 0) >= 50;
                            await topicService.syncAllTopicsForUser(ctx.api, user.telegram_id, user.id, isStaff, user.is_whitelisted);
                            logger.logger.info(`Synced lobby topics for auto-approved user ${user.id}`);
                        }
                    }
                    catch (topicError) {
                        logger.logger.error("Failed to sync topics for auto-approved user", {
                            userId: user.id,
                            error: topicError instanceof Error ? topicError.message : topicError,
                        });
                    }
                    nextSteps =
                        `🎉 You can now start chatting in the lobby!\n\n` +
                            `Send any message to chat with other members.`;
                }
                else if (config.mode === "text") {
                    nextSteps =
                        `📝 Next, you need to submit a text introduction.\n\n` +
                            `Use /intro to write your introduction (${config.textMinLength}-${config.textMaxLength} characters).`;
                }
                else if (config.mode === "hybrid") {
                    nextSteps =
                        `📋 Next, you need to complete:\n` +
                            `• 📸 Send ${settingsManager.settingsManager.getInitialMediaRequirement()} media items\n` +
                            `• ✍️ Submit a text introduction (/intro)\n\n` +
                            `${config.hybridRequireBoth ? "Both are required" : "Complete either one"} to trigger approval.`;
                }
                else {
                    // Media mode (default)
                    nextSteps =
                        `📸 Send ${settingsManager.settingsManager.getInitialMediaRequirement()} media items within the next ${settingsManager.settingsManager.getInitialMediaWindowMinutes()} minutes to fully join the lobby.\n\n` +
                            `Media can be: Photos 🖼️, Videos 🎥, Documents 📄, Audio 🎵, Voice 🎤, Animations 🎞️`;
                }
                await ctx.reply(`✅ <b>Alias Set!</b>\n\n` +
                    `Your alias: ${rankEmoji} ${telegram.escapeHtml(text)}\n\n` +
                    `<b>Next Steps:</b>\n` +
                    `${nextSteps}\n\n` +
                    `Type /help for more information!`, { parse_mode: "HTML" });
                logger.logger.info(`User ${user.telegram_id} set alias`);
            }
        }
    }
    catch (error) {
        logger.logger.error("Error setting alias", { error, userId: user.id });
        await ctx.reply("❌ An error occurred. Please try again.");
    }
});