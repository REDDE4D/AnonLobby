// AUTO-DECOMPILED from server dist/ for v3.17.1 recovery.
// Original TypeScript source was lost; this is reconstructed from compiled JavaScript.
// You will need to: (a) restore type annotations, (b) clean up tsc-generated patterns,
// (c) reformat to match codebase style, (d) verify imports against the rest of the tree.

import * as grammy from "grammy";
import * as rankService from "../../../services/rankService";
import * as config from "../../../../utils/config";
import * as settingsManager from "../../../../utils/settingsManager";
import * as logger from "../../../../utils/logger";
import * as telegram from "../../../../utils/telegram";
import * as aliasHandler from "../aliasHandler";
import * as federationService from "../../../services/federationService";
export const startCommand = new grammy.Composer();
/**
 * /start command - onboarding flow
 */
startCommand.command("start", async (ctx) => {
    // Handle case where user wasn't created due to cooldown
    // (authMiddleware skips user creation for users on cooldown to prevent clutter)
    if (!ctx.dbUser) {
        const { canUserReapply, getUnacknowledgedRemoval, formatRemovalReason, formatCooldownMessage, } = await Promise.resolve().then(() => __importStar(require("../../../services/removalService")));
        const { InlineKeyboard } = await Promise.resolve().then(() => __importStar(require("grammy")));
        // Check for unacknowledged removal first
        const unacknowledgedRemoval = await getUnacknowledgedRemoval(ctx.from.id);
        if (unacknowledgedRemoval) {
            const reasonDisplay = formatRemovalReason(unacknowledgedRemoval);
            await ctx.reply(`⚠️ <b>Previous Removal</b>\n\n` +
                `${reasonDisplay}\n\n` +
                `Please acknowledge this before continuing.`, {
                parse_mode: "HTML",
                reply_markup: new InlineKeyboard()
                    .text("✅ I understand", `ack_removal:${unacknowledgedRemoval.id}`),
            });
            return;
        }
        // Check cooldown
        const reapplyStatus = await canUserReapply(ctx.from.id);
        if (!reapplyStatus.canReapply && reapplyStatus.waitUntil) {
            const waitMessage = formatCooldownMessage(reapplyStatus.waitUntil);
            await ctx.reply(`⏳ <b>Cooldown Active</b>\n\n` +
                `${waitMessage}\n\n` +
                `Please try again later.`, { parse_mode: "HTML" });
            return;
        }
        // Shouldn't reach here, but handle gracefully
        await ctx.reply("⚠️ Something went wrong. Please try /start again.", { parse_mode: "HTML" });
        return;
    }
    let user = ctx.dbUser;
    // Federation check: redirect to correct bot if user is assigned elsewhere,
    // and ensure users with existing profiles on peer bots get their data
    // copied over instead of being asked to re-onboard from scratch.
    //
    // The knownUserIds cache is only a fast-path skip for users we already
    // have complete data for. Users with a skeleton DB row (no alias) always
    // need the federation round-trip so the dashboard can run copyUserFromPeerBot,
    // otherwise admins returning to a bot they left — or joining a new bot
    // for the first time — get dumped into the onboarding flow.
    const needsCopy = !user.alias;
    if (federationService.isInFederation() && (needsCopy || !federationService.isKnownUser(user.telegram_id))) {
        try {
            const assignment = await federationService.checkUserAssignment(user.telegram_id, needsCopy);
            if (assignment.status === "banned") {
                await ctx.reply(`🚫 <b>Access Denied</b>\n\n` +
                    `You have been banned from this lobby network.`, { parse_mode: "HTML" });
                return;
            }
            const myBotId = settingsManager.settingsManager.getDashboardBotId();
            if (assignment.status === "assigned" &&
                assignment.assignedBotId &&
                assignment.assignedBotId !== myBotId &&
                assignment.botUsername) {
                await ctx.reply(`🔀 <b>Redirect</b>\n\n` +
                    `This lobby instance is at capacity.\n\n` +
                    `Please join @${telegram.escapeHtml(assignment.botUsername)} instead.`, { parse_mode: "HTML" });
                return;
            }
            // User is assigned to this bot — mark as known
            federationService.addKnownUser(user.telegram_id);
            // Reload user from DB in case federation copied data from a peer bot
            // (e.g., alias, role, reputation from another federation instance)
            const { getUserByTelegramId } = await Promise.resolve().then(() => __importStar(require("../../../services/user")));
            const refreshed = await getUserByTelegramId(user.telegram_id);
            if (refreshed) {
                ctx.dbUser = refreshed;
                user = refreshed;
            }
        }
        catch (error) {
            // Fail open — allow user to proceed but do NOT cache as known.
            // Caching on failure permanently skips federation checks, allowing
            // users to onboard and submit approval requests on the wrong bot.
            logger.logger.warn("[Federation] check-user failed, proceeding without caching", { error });
        }
    }
    // Check for deep link parameters
    const startPayload = ctx.message.text.split(" ")[1];
    // Handle invite deep link: /start invite_<code>
    if (startPayload && startPayload.startsWith("invite_")) {
        const inviteCode = startPayload.substring(7); // Remove "invite_" prefix
        // Validate code format
        if (!inviteCode || inviteCode.length > 32 || !/^[A-Za-z0-9_-]+$/.test(inviteCode)) {
            await ctx.reply("❌ Invalid invite link format.", { parse_mode: "HTML" });
            return;
        }
        const { getInvitationByCode, setInviteSession } = await Promise.resolve().then(() => __importStar(require("../../../services/invitationService")));
        const invitation = await getInvitationByCode(inviteCode);
        if (!invitation) {
            await ctx.reply("❌ This invite link is invalid or does not exist.", {
                parse_mode: "HTML",
            });
            return;
        }
        if (invitation.status === "used") {
            await ctx.reply("❌ This invite link has already been used.", {
                parse_mode: "HTML",
            });
            return;
        }
        if (invitation.status !== "approved") {
            await ctx.reply("❌ This invite link is not valid.", {
                parse_mode: "HTML",
            });
            return;
        }
        if (new Date(invitation.expires_at) < new Date()) {
            await ctx.reply("❌ This invite link has expired.", {
                parse_mode: "HTML",
            });
            return;
        }
        // Prevent user from using their own invite code
        if (invitation.recommender_user_id === user.id) {
            await ctx.reply("❌ You cannot use your own invite link.", {
                parse_mode: "HTML",
            });
            return;
        }
        // For returning approved users, they're already in the lobby
        if (user.alias && user.is_approved) {
            await ctx.reply("ℹ️ You're already a member of the lobby!", {
                parse_mode: "HTML",
            });
            return;
        }
        // Store the invite code in session for consumption during alias setup
        setInviteSession(user.telegram_id, inviteCode);
        logger.logger.info(`User ${user.telegram_id} initiated onboarding with invite code`, {
            inviteCode,
            invitationId: invitation.id,
        });
        // Fall through to normal /start flow (don't return)
    }
    // Handle message link deep link (e.g., /start msg_base64data)
    if (startPayload && startPayload.startsWith("msg_")) {
        // Handle message link deep link
        try {
            const encodedData = startPayload.substring(4); // Remove "msg_" prefix
            // Validate base64url format and length
            if (!encodedData ||
                encodedData.length > 100 ||
                !/^[A-Za-z0-9_-]+$/.test(encodedData)) {
                logger.logger.warn("Invalid deep link format", {
                    encodedData,
                    userId: user.id,
                });
                await ctx.reply("❌ Invalid message link format. Please ask an admin for a new link.", { parse_mode: "HTML" });
                return;
            }
            const linkData = Buffer.from(encodedData, "base64url").toString("utf-8");
            const parts = linkData.split(":");
            // Validate structure
            if (parts.length !== 2) {
                logger.logger.warn("Invalid deep link structure", {
                    linkData,
                    userId: user.id,
                });
                await ctx.reply("❌ Invalid message link structure. Please ask an admin for a new link.", { parse_mode: "HTML" });
                return;
            }
            const messageId = parseInt(parts[0], 10);
            const userId = parseInt(parts[1], 10);
            // Validate parsed values
            if (isNaN(messageId) || isNaN(userId) || messageId <= 0 || userId <= 0) {
                logger.logger.warn("Invalid deep link values", {
                    messageId,
                    userId: user.id,
                    linkData,
                });
                await ctx.reply("❌ Invalid message link data. Please ask an admin for a new link.", { parse_mode: "HTML" });
                return;
            }
            // Verify this link is for this user
            if (userId !== user.id) {
                await ctx.reply("❌ This message link is for a different user. Please ask an admin to generate a link for you.", { parse_mode: "HTML" });
                return;
            }
            // Get the message
            const { getMessageById } = await Promise.resolve().then(() => __importStar(require("../../../services/mediaService")));
            const message = await getMessageById(messageId);
            if (!message) {
                await ctx.reply("❌ Message not found. It may have been deleted.", {
                    parse_mode: "HTML",
                });
                return;
            }
            // Get the relayed message ID for this user
            const { getRelayedMessageId } = await Promise.resolve().then(() => __importStar(require("../../../middleware/relay/messageMapper")));
            const relayedMessageId = await getRelayedMessageId(messageId, user.id);
            if (!relayedMessageId) {
                await ctx.reply("❌ This message was not sent to you or has been deleted.", { parse_mode: "HTML" });
                return;
            }
            // Get sender info for the reference message
            const { getUserById } = await Promise.resolve().then(() => __importStar(require("../../../services/user")));
            const sender = await getUserById(message.sender_user_id);
            const senderAlias = sender?.alias || "Unknown";
            const rankEmoji = rankService.getRankEmoji(sender?.reputation || 0);
            // Send a message that quotes/replies to the original message
            try {
                await ctx.api.sendMessage(user.telegram_id, `🔗 <b>Here's the message you're looking for:</b>\n\n` +
                    `📤 From: ${rankEmoji} ${telegram.escapeHtml(senderAlias)}\n` +
                    `📅 Sent: ${new Date(message.created_at).toLocaleString()}\n\n` +
                    `<i>👆 Tap the quoted message above to jump to it in your chat.</i>`, {
                    parse_mode: "HTML",
                    reply_parameters: {
                        message_id: relayedMessageId,
                    },
                });
                logger.logger.info(`User ${user.id} accessed message via deep link`, {
                    messageId,
                    relayedMessageId,
                });
            }
            catch (error) {
                logger.logger.warn("Could not create quote reference for deep link", {
                    error,
                    messageId,
                    userId: user.id,
                });
                // Fallback: send without quote
                await ctx.reply(`🔗 <b>Message Reference</b>\n\n` +
                    `📤 From: ${rankEmoji} ${telegram.escapeHtml(senderAlias)}\n` +
                    `📅 Sent: ${new Date(message.created_at).toLocaleString()}\n` +
                    `📊 Type: ${message.type}\n\n` +
                    `<i>Scroll up to find this message in your chat history.</i>`, { parse_mode: "HTML" });
            }
            return;
        }
        catch (error) {
            logger.logger.error("Error handling message deep link", {
                error,
                userId: user.id,
            });
            await ctx.reply("❌ Invalid message link. Please ask an admin for a new link.", { parse_mode: "HTML" });
            return;
        }
    }
    // Check for previous removal (rejection, quota failure, etc.)
    const { getUnacknowledgedRemoval, canUserReapply, formatRemovalReason, formatCooldownMessage, } = await Promise.resolve().then(() => __importStar(require("../../../services/removalService")));
    const { getActiveUserCount } = await Promise.resolve().then(() => __importStar(require("../../../services/user")));
    const { InlineKeyboard } = await Promise.resolve().then(() => __importStar(require("grammy")));
    const unacknowledgedRemoval = await getUnacknowledgedRemoval(user.telegram_id);
    if (unacknowledgedRemoval) {
        const reasonDisplay = formatRemovalReason(unacknowledgedRemoval);
        await ctx.reply(`⚠️ <b>Previous Removal</b>\n\n` +
            `${reasonDisplay}\n\n` +
            `Please acknowledge this before continuing.`, {
            parse_mode: "HTML",
            reply_markup: new InlineKeyboard()
                .text("✅ I understand", `ack_removal:${unacknowledgedRemoval.id}`),
        });
        return;
    }
    // Check cooldown for returning users who were previously removed
    const reapplyStatus = await canUserReapply(user.telegram_id);
    if (!reapplyStatus.canReapply && reapplyStatus.waitUntil) {
        const waitMessage = formatCooldownMessage(reapplyStatus.waitUntil);
        await ctx.reply(`⏳ <b>Cooldown Active</b>\n\n` +
            `${waitMessage}\n\n` +
            `Please try again later.`, { parse_mode: "HTML" });
        return;
    }
    // Check lobby capacity for new/returning users (before any approval)
    const activeCount = await getActiveUserCount();
    const maxLobbySize = settingsManager.settingsManager.getMaxLobbySize();
    const isNewUser = !user.alias;
    const needsCapacityCheck = isNewUser || user.needs_reapproval;
    if (needsCapacityCheck && maxLobbySize > 0 && activeCount >= maxLobbySize) {
        // If in a federation, try to find another bot with capacity
        if (federationService.isInFederation()) {
            try {
                const { findAvailableFederationBot } = await Promise.resolve().then(() => __importStar(require("../../../services/federationService")));
                const alternative = await findAvailableFederationBot(user.telegram_id);
                if (alternative?.botUsername) {
                    await ctx.reply(`🔀 <b>Redirect</b>\n\n` +
                        `This lobby instance is at capacity.\n\n` +
                        `Please join @${telegram.escapeHtml(alternative.botUsername)} instead.`, { parse_mode: "HTML" });
                    logger.logger.info(`Redirected user ${user.telegram_id} to federation peer (capacity full)`, {
                        activeCount,
                        maxLobbySize,
                        targetBot: alternative.botUsername,
                    });
                    return;
                }
            }
            catch (error) {
                logger.logger.warn("[Federation] Failed to find alternative bot for capacity redirect", { error });
            }
        }
        await ctx.reply(`🚫 <b>Lobby Full</b>\n\n` +
            `The lobby is currently at maximum capacity (${activeCount}/${maxLobbySize} members).\n\n` +
            `Please try again later when space becomes available.`, { parse_mode: "HTML" });
        logger.logger.info(`Blocked user ${user.telegram_id} from joining - lobby at capacity`, {
            activeCount,
            maxLobbySize,
        });
        return;
    }
    // Fix contradictory state: user has alias but is not approved and not flagged for re-approval.
    // This can happen after: approval rejection, worker failure creating pending approval,
    // or any other state corruption. Put them back into the re-approval flow.
    if (user.alias && !user.is_approved && !user.needs_reapproval) {
        // Check if they have a pending approval first - if so, just tell them to wait
        const { isAwaitingApproval } = await Promise.resolve().then(() => __importStar(require("../../../services/quotaService")));
        if (await isAwaitingApproval(user.id)) {
            await ctx.reply(`⏳ <b>Awaiting Approval</b>\n\n` +
                `Your submission is still pending admin review.\n` +
                `You'll be notified once they approve or reject your submission.`, { parse_mode: "HTML" });
            return;
        }
        // No pending approval - fix the state by setting needs_reapproval
        logger.logger.warn(`Fixing contradictory state for user ${user.id} (${user.alias}): ` +
            `has alias but is_approved=FALSE and needs_reapproval=FALSE. Setting needs_reapproval=TRUE.`);
        const { query: fixQuery } = await Promise.resolve().then(() => __importStar(require("../../../../db")));
        await fixQuery(`UPDATE users SET needs_reapproval = TRUE WHERE id = $1`, [user.id]);
        user.needs_reapproval = true;
        // Fall through to the re-approval flow below
    }
    // Check if user needs re-approval (e.g., after being kicked)
    if (user.needs_reapproval) {
        // If they already have a pending approval, just tell them to wait instead of
        // restarting the flow (prevents the user from being silently dropped after /start)
        const { isAwaitingApproval } = await Promise.resolve().then(() => __importStar(require("../../../services/quotaService")));
        if (await isAwaitingApproval(user.id)) {
            await ctx.reply(`⏳ <b>Awaiting Approval</b>\n\n` +
                `Your submission is still pending admin review.\n` +
                `You'll be notified once they approve or reject your submission.`, { parse_mode: "HTML" });
            return;
        }
        const approvalConfig = settingsManager.settingsManager.getApprovalConfiguration();
        const approvalMode = approvalConfig.mode;
        const { query } = await Promise.resolve().then(() => __importStar(require("../../../../db")));
        const { createPendingApprovalEnhanced, approveUserWithCapacityCheck } = await Promise.resolve().then(() => __importStar(require("../../../services/approvalService")));
        // If approval system is disabled, auto-approve immediately
        if (!approvalConfig.enabled) {
            const { invalidateRecipientCache } = await Promise.resolve().then(() => __importStar(require("../../../services/user")));
            await query(`UPDATE users SET needs_reapproval = FALSE, is_approved = TRUE, joined_at = COALESCE(joined_at, NOW()),
         weekly_period_start = NOW(), weekly_media_count = 0 WHERE id = $1`, [user.id]);
            invalidateRecipientCache();
            logger.logger.info(`Auto-approved re-approval user ${user.telegram_id} (approval disabled)`);
            // Sync lobby topics for the re-approved user (if topics enabled)
            try {
                const { settingsManager: sm } = await Promise.resolve().then(() => __importStar(require("../../../../utils/settingsManager")));
                if (sm.getTopicsEnabled()) {
                    const topicService = await Promise.resolve().then(() => __importStar(require("../../../services/topicService")));
                    const { roleCache } = await Promise.resolve().then(() => __importStar(require("../../../services/roleService")));
                    const userRole = user.role_id ? roleCache.getById(user.role_id) : null;
                    const isStaff = (userRole?.hierarchy_level ?? 0) >= 50;
                    await topicService.syncAllTopicsForUser(ctx.api, user.telegram_id, user.id, isStaff, user.is_whitelisted);
                    logger.logger.info(`Synced lobby topics for re-approved user ${user.id}`);
                }
            }
            catch (topicError) {
                logger.logger.error("Failed to sync topics for re-approved user", {
                    userId: user.id,
                    error: topicError instanceof Error ? topicError.message : topicError,
                });
            }
            const rankEmoji = rankService.getRankEmoji(user.reputation);
            await ctx.reply(`✅ <b>Welcome back to ${config.config.lobbyName}</b>, ${rankEmoji} ${telegram.escapeHtml(user.alias)}!\n\n` +
                `You have been re-approved and can now send messages to the lobby.`, { parse_mode: "HTML" });
            return;
        }
        if (approvalMode === "instant") {
            // Instant approval - create and auto-approve
            const pending = await createPendingApprovalEnhanced({
                userId: user.id,
                messageIds: [],
                approvalMode: "instant",
            });
            if (pending) {
                const { updateApprovalStatus } = await Promise.resolve().then(() => __importStar(require("../../../services/approvalService")));
                await updateApprovalStatus(pending.id, "approved");
            }
            const approvalResult = await approveUserWithCapacityCheck(user.id);
            if (!approvalResult.success && approvalResult.reason === "capacity_full") {
                if (pending) {
                    await query(`UPDATE pending_approvals SET status = 'pending', updated_at = NOW() WHERE id = $1`, [pending.id]);
                }
                await ctx.reply(`🚫 <b>Lobby Full</b>\n\n` +
                    `The lobby reached maximum capacity (${approvalResult.activeCount}/${approvalResult.maxLobbySize} members) while processing your request.\n\n` +
                    `Please try again later when space becomes available.`, { parse_mode: "HTML" });
                return;
            }
            // CRITICAL: Verify is_approved was actually set
            const { getUserById } = await Promise.resolve().then(() => __importStar(require("../../../services/user")));
            const verifiedUser = await getUserById(user.id);
            if (!verifiedUser?.is_approved) {
                logger.logger.error(`[INSTANT-APPROVAL] CRITICAL: User ${user.id} (${user.alias}) does not have is_approved=TRUE after instant approval! ` +
                    `approvalResult.success=${approvalResult.success}, reason=${approvalResult.reason}`);
                if (pending) {
                    await query(`UPDATE pending_approvals SET status = 'pending', updated_at = NOW() WHERE id = $1`, [pending.id]);
                }
                await ctx.reply(`⚠️ <b>Approval Error</b>\n\n` +
                    `There was an error completing your re-approval. Please try again or contact an administrator.`, { parse_mode: "HTML" });
                return;
            }
            // Reset initial media count and set window for instant-approved users
            const initialReq = settingsManager.settingsManager.getInitialMediaRequirement();
            if (initialReq > 0) {
                const initialWindowMinutes = settingsManager.settingsManager.getInitialMediaWindowMinutes();
                await query(`UPDATE users SET initial_media_count = 0, initial_window_expires_at = NOW() + INTERVAL '${initialWindowMinutes} minutes' WHERE id = $1`, [user.id]);
            }
            // Sync lobby topics for the instant-approved user (if topics enabled)
            try {
                const { settingsManager: sm } = await Promise.resolve().then(() => __importStar(require("../../../../utils/settingsManager")));
                if (sm.getTopicsEnabled()) {
                    const topicService = await Promise.resolve().then(() => __importStar(require("../../../services/topicService")));
                    const { roleCache } = await Promise.resolve().then(() => __importStar(require("../../../services/roleService")));
                    const userRole = user.role_id ? roleCache.getById(user.role_id) : null;
                    const isStaff = (userRole?.hierarchy_level ?? 0) >= 50;
                    await topicService.syncAllTopicsForUser(ctx.api, user.telegram_id, user.id, isStaff, user.is_whitelisted);
                    logger.logger.info(`Synced lobby topics for instant-approved user ${user.id}`);
                }
            }
            catch (topicError) {
                logger.logger.error("Failed to sync topics for instant-approved user", {
                    userId: user.id,
                    error: topicError instanceof Error ? topicError.message : topicError,
                });
            }
            const rankEmoji = rankService.getRankEmoji(user.reputation);
            const mediaNote = initialReq > 0
                ? `\n\n📸 Send ${initialReq} media items to complete your initial requirement.`
                : "";
            await ctx.reply(`✅ <b>Welcome back to ${config.config.lobbyName}</b>, ${rankEmoji} ${telegram.escapeHtml(user.alias)}!\n\n` +
                `You have been re-approved and can now send messages to the lobby.${mediaNote}`, { parse_mode: "HTML" });
        }
        else if (approvalMode === "media") {
            const initialRequirement = settingsManager.settingsManager.getInitialMediaRequirement();
            // Check if user already has enough media from a previous attempt
            // This prevents a loop where sendApprovalRequest failed (registration closed,
            // capacity full, etc.) and the user's count is already at the requirement
            if (user.initial_media_count >= initialRequirement) {
                const { getInitialMediaMessages } = await Promise.resolve().then(() => __importStar(require("../../../services/mediaService")));
                const existingMedia = await getInitialMediaMessages(user.id, initialRequirement);
                if (existingMedia.length >= initialRequirement) {
                    // User already has enough media — retry approval directly
                    const messageIds = existingMedia.sliceinitialRequirement.map((msg) => msg.id);
                    const { sendApprovalRequest } = await Promise.resolve().then(() => __importStar(require("../../../middleware/relay/approvalFlow")));
                    await sendApprovalRequest(ctx, user, messageIds);
                    return;
                }
            }
            // Reset count and start fresh media collection
            const initialWindowMinutes = settingsManager.settingsManager.getInitialMediaWindowMinutes();
            await query(`UPDATE users SET initial_media_count = 0, initial_window_expires_at = NOW() + INTERVAL '${initialWindowMinutes} minutes' WHERE id = $1`, [user.id]);
            const rankEmoji = rankService.getRankEmoji(user.reputation);
            await ctx.reply(`👋 <b>Welcome back</b>, ${rankEmoji} ${telegram.escapeHtml(user.alias)}!\n\n` +
                `📸 <b>Re-Approval Required</b>\n\n` +
                `Please submit <b>${initialRequirement} media items</b> within the next <b>${initialWindowMinutes} minutes</b> to request re-approval.\n\n` +
                `Once submitted, the admins will review your request.`, { parse_mode: "HTML" });
        }
        else if (approvalMode === "text") {
            const rankEmoji = rankService.getRankEmoji(user.reputation);
            await ctx.reply(`👋 <b>Welcome back</b>, ${rankEmoji} ${telegram.escapeHtml(user.alias)}!\n\n` +
                `📝 <b>Re-Approval Required</b>\n\n` +
                `Please submit a text introduction to request re-approval.\n\n` +
                `Use /intro to write your introduction.\n\n` +
                `Tell us a bit about yourself or why you'd like to rejoin the lobby.`, { parse_mode: "HTML" });
        }
        else {
            // hybrid mode
            const initialRequirement = settingsManager.settingsManager.getInitialMediaRequirement();
            // Check if user already meets all hybrid requirements from a previous attempt
            const { checkApprovalRequirements } = await Promise.resolve().then(() => __importStar(require("../../../services/approvalRequirementService")));
            const requirements = await checkApprovalRequirements(user);
            if (requirements.shouldTriggerApproval) {
                // All requirements met — retry approval directly
                const { getInitialMediaMessages } = await Promise.resolve().then(() => __importStar(require("../../../services/mediaService")));
                const existingMedia = await getInitialMediaMessages(user.id, initialRequirement);
                const messageIds = existingMedia.sliceinitialRequirement.map((msg) => msg.id);
                const { sendApprovalRequest } = await Promise.resolve().then(() => __importStar(require("../../../middleware/relay/approvalFlow")));
                await sendApprovalRequest(ctx, user, messageIds.length > 0 ? messageIds : []);
                return;
            }
            // Reset count and start fresh collection
            const initialWindowMinutes = settingsManager.settingsManager.getInitialMediaWindowMinutes();
            await query(`UPDATE users SET initial_media_count = 0, initial_window_expires_at = NOW() + INTERVAL '${initialWindowMinutes} minutes' WHERE id = $1`, [user.id]);
            const rankEmoji = rankService.getRankEmoji(user.reputation);
            await ctx.reply(`👋 <b>Welcome back</b>, ${rankEmoji} ${telegram.escapeHtml(user.alias)}!\n\n` +
                `📋 <b>Re-Approval Required</b>\n\n` +
                `Please submit:\n` +
                `• <b>${initialRequirement} media items</b> within <b>${initialWindowMinutes} minutes</b>\n` +
                `• <b>A text introduction</b> — use /intro to write it\n\n` +
                `Once you've submitted both, the admins will review your request.`, { parse_mode: "HTML" });
        }
        return;
    }
    if (user.alias) {
        // User already has an alias
        const rankEmoji = rankService.getRankEmoji(user.reputation);
        await ctx.reply(`Welcome back to <b>${config.config.lobbyName}</b>, ${rankEmoji} ${telegram.escapeHtml(user.alias)}!\n\n` +
            `Send any message to chat with the lobby, or use /help for more info.`, { parse_mode: "HTML" });
        return;
    }
    // Check if registration is open for new users (or if user is on allowlist)
    if (!settingsManager.settingsManager.isRegistrationAllowed(user.telegram_id)) {
        await ctx.reply(`🚫 <b>Registration Closed</b>\n\n` +
            `New registrations are currently not being accepted.\n\n` +
            `Please check back later or contact an administrator for more information.`, { parse_mode: "HTML" });
        logger.logger.info(`Blocked new user registration (registration closed)`, {
            telegramId: user.telegram_id,
        });
        return;
    }
    // Check if invite-only mode is enabled and user doesn't have a valid invite
    if (settingsManager.settingsManager.getInviteOnlyEnabled()) {
        const { getInviteSession } = await Promise.resolve().then(() => __importStar(require("../../../services/invitationService")));
        const pendingInviteCode = getInviteSession(user.telegram_id);
        if (!pendingInviteCode) {
            await ctx.reply(`🔒 <b>Invite Only</b>\n\n` +
                `${config.config.lobbyName} is currently invite-only.\n\n` +
                `You need a valid invite link from an existing member to join.\n\n` +
                `<i>If you have an invite link, please use it to access the lobby.</i>`, { parse_mode: "HTML" });
            logger.logger.info(`Blocked new user - invite-only mode active`, {
                telegramId: user.telegram_id,
            });
            return;
        }
    }
    // New user - display rules first
    const { getActiveRules, formatRulesMessage } = await Promise.resolve().then(() => __importStar(require("../../../services/rulesService")));
    const rules = await getActiveRules();
    const rulesMessage = formatRulesMessage(rules);
    // Send rules
    await ctx.reply(rulesMessage, { parse_mode: "HTML" });
    // New user - ask for alias
    const aliasInputMode = aliasHandler.getAliasInputMode();
    aliasInputMode.set(user.telegram_id, true);
    // Get approval configuration to show correct join requirements
    const approvalConfig = settingsManager.settingsManager.getApprovalConfiguration();
    // Build requirements message based on approval mode
    let requirementsText = "";
    if (!approvalConfig.enabled) {
        requirementsText =
            `<b>Getting Started:</b>\n` +
                `1️⃣ Choose an alias (display name)\n` +
                `2️⃣ Start chatting right away!\n` +
                `3️⃣ Send ${settingsManager.settingsManager.getWeeklyMediaRequirement()} media items per week to stay active\n\n`;
    }
    else {
        switch (approvalConfig.mode) {
            case "media":
                requirementsText =
                    `<b>Getting Started:</b>\n` +
                        `1️⃣ Choose an alias (display name)\n` +
                        `2️⃣ 📸 Send ${approvalConfig.mediaRequirement} media items within ${approvalConfig.mediaWindowMinutes} minutes for approval\n` +
                        `3️⃣ ⏳ Wait for admin approval to start chatting\n` +
                        `4️⃣ Send ${settingsManager.settingsManager.getWeeklyMediaRequirement()} media items per week to stay active\n\n`;
                break;
            case "text":
                requirementsText =
                    `<b>Getting Started:</b>\n` +
                        `1️⃣ Choose an alias (display name)\n` +
                        `2️⃣ ✍️ Write an introduction (${approvalConfig.textMinLength}-${approvalConfig.textMaxLength} characters) with /intro\n` +
                        `3️⃣ ⏳ Wait for admin approval to start chatting\n` +
                        `4️⃣ Send ${settingsManager.settingsManager.getWeeklyMediaRequirement()} media items per week to stay active\n\n`;
                break;
            case "instant":
                requirementsText =
                    `<b>Getting Started:</b>\n` +
                        `1️⃣ Choose an alias (display name)\n` +
                        `2️⃣ ⚡ Your approval request will be sent immediately\n` +
                        `3️⃣ 📸 Send ${approvalConfig.mediaRequirement} media items to complete your initial requirement\n` +
                        `4️⃣ Send ${settingsManager.settingsManager.getWeeklyMediaRequirement()} media items per week to stay active\n\n`;
                break;
            case "hybrid":
                if (approvalConfig.hybridRequireBoth) {
                    requirementsText =
                        `<b>Getting Started:</b>\n` +
                            `1️⃣ Choose an alias (display name)\n` +
                            `2️⃣ 🔀 Complete BOTH requirements:\n` +
                            `   📸 Send ${approvalConfig.mediaRequirement} media items within ${approvalConfig.mediaWindowMinutes} minutes\n` +
                            `   ✍️ Write an introduction (${approvalConfig.textMinLength}-${approvalConfig.textMaxLength} chars) with /intro\n` +
                            `3️⃣ ⏳ Wait for admin approval to start chatting\n` +
                            `4️⃣ Send ${settingsManager.settingsManager.getWeeklyMediaRequirement()} media items per week to stay active\n\n`;
                }
                else {
                    requirementsText =
                        `<b>Getting Started:</b>\n` +
                            `1️⃣ Choose an alias (display name)\n` +
                            `2️⃣ 🔀 Complete EITHER requirement:\n` +
                            `   📸 Send ${approvalConfig.mediaRequirement} media items within ${approvalConfig.mediaWindowMinutes} minutes, OR\n` +
                            `   ✍️ Write an introduction (${approvalConfig.textMinLength}-${approvalConfig.textMaxLength} chars) with /intro\n` +
                            `3️⃣ ⏳ Wait for admin approval to start chatting\n` +
                            `4️⃣ Send ${settingsManager.settingsManager.getWeeklyMediaRequirement()} media items per week to stay active\n\n`;
                }
                break;
        }
    }
    await ctx.reply(`🎭 Welcome to <b>${config.config.lobbyName}</b>!\n\n` +
        `This is an anonymous lobby where you chat with others using an alias.\n\n` +
        requirementsText +
        `<b>Please choose your alias:</b>\n` +
        `• 3-24 characters\n` +
        `• Must include at least one letter or number\n` +
        `• Can include emoji and spaces\n` +
        `• Must be unique\n\n` +
        `Send your desired alias now:`, { parse_mode: "HTML" });
});