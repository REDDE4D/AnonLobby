"use strict";
/**
 * Quota Manager Module
 *
 * Handles quota validation and tracking for initial media requirements
 * and approval status checks.
 */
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
exports.updateUserQuota = updateUserQuota;
exports.canSendTextMessage = canSendTextMessage;
exports.checkUserMessagePermission = checkUserMessagePermission;
const mediaService_1 = require("../../services/mediaService");
const quotaService_1 = require("../../services/quotaService");
const user_1 = require("../../services/user");
const approvalRequirementService_1 = require("../../services/approvalRequirementService");
const logger_1 = require("../../../utils/logger");
const settingsManager_1 = require("../../../utils/settingsManager");
/**
 * Update user quotas based on message type
 * Returns information about whether to continue processing and if approval is needed
 */
async function updateUserQuota(ctx, userId, messageType, currentInitialCount, mediaCount = 1) {
    // Update quotas if media
    if ((0, mediaService_1.isMediaType)(messageType)) {
        // Check if user is still collecting initial media
        if (!(0, quotaService_1.hasMetInitialQuota)(ctx.dbUser)) {
            // Only photos and videos count towards initial media requirement
            if (!(0, mediaService_1.isValidInitialMediaType)(messageType)) {
                logger_1.logger.info(`User ${userId} tried to send ${messageType} during initial collection. Only photos/videos allowed.`);
                return {
                    shouldContinue: false,
                    shouldSendApproval: false,
                    rejectionReason: `⚠️ <b>Invalid Media Type</b>\n\n` +
                        `During initial submission, only <b>photos</b> and <b>videos</b> are accepted.\n\n` +
                        `You sent: ${messageType}\n\n` +
                        `Current progress: ${currentInitialCount}/${settingsManager_1.settingsManager.getInitialMediaRequirement()}\n\n` +
                        `Please send photos or videos to complete your initial requirement.`,
                };
            }
        }
        await (0, quotaService_1.incrementWeeklyMediaCount)(userId, mediaCount);
        await (0, user_1.updateLastMediaAt)(userId);
        await (0, user_1.updateLastActive)(userId);
        // For instant-approved users: still track initial media count without blocking relay
        // This ensures media sent after instant approval counts towards the initial requirement
        const approvalConfig = settingsManager_1.settingsManager.getApprovalConfiguration();
        if (ctx.dbUser.is_approved &&
            approvalConfig.mode === "instant" &&
            (0, mediaService_1.isValidInitialMediaType)(messageType) &&
            currentInitialCount < settingsManager_1.settingsManager.getInitialMediaRequirement()) {
            const newCount = await (0, quotaService_1.incrementInitialMediaCount)(userId, mediaCount);
            ctx.dbUser.initial_media_count = newCount;
            logger_1.logger.info(`Instant-approved user ${userId} initial media count: ${newCount}/${settingsManager_1.settingsManager.getInitialMediaRequirement()}`);
            // Don't block - continue to relay the message
        }
        logger_1.logger.debug(`User ${userId} initial count before increment: ${currentInitialCount}`);
        if (!(0, quotaService_1.hasMetInitialQuota)(ctx.dbUser)) {
            const newCount = await (0, quotaService_1.incrementInitialMediaCount)(userId, mediaCount);
            logger_1.logger.debug(`User ${userId} initial count after increment: ${newCount}`);
            // Update user object with new count for requirement checking
            ctx.dbUser.initial_media_count = newCount;
            // Check if user should trigger approval based on current mode
            const requirements = await (0, approvalRequirementService_1.checkApprovalRequirements)(ctx.dbUser);
            if (requirements.shouldTriggerApproval &&
                currentInitialCount < settingsManager_1.settingsManager.getInitialMediaRequirement()) {
                logger_1.logger.info(`User ${userId} met approval requirements in ${requirements.mode} mode`);
                // Collect media IDs only if mode involves media
                let allMessageIds = [];
                if (requirements.mode === "media" || requirements.mode === "hybrid") {
                    const requiredCount = settingsManager_1.settingsManager.getInitialMediaRequirement();
                    const allInitialMedia = await (0, mediaService_1.getInitialMediaMessages)(userId, requiredCount);
                    // Validate that we have the required number of messages
                    if (allInitialMedia.length < requiredCount) {
                        logger_1.logger.error(`User ${userId} reported ${newCount} initial media but only found ${allInitialMedia.length} messages in database. ` +
                            `This is a data inconsistency. Blocking approval request.`);
                        // Don't send approval - data is inconsistent
                        return {
                            shouldContinue: false,
                            shouldSendApproval: false,
                            newCount,
                        };
                    }
                    // Take only the required number of messages (in case user sent more)
                    allMessageIds = allInitialMedia
                        .slice(0, requiredCount)
                        .map((msg) => msg.id);
                    logger_1.logger.info(`Collected ${allMessageIds.length} initial media IDs for approval (required: ${requiredCount}, found: ${allInitialMedia.length})`);
                }
                return {
                    shouldContinue: false,
                    shouldSendApproval: true,
                    allInitialMediaIds: allMessageIds.length > 0 ? allMessageIds : undefined,
                    newCount,
                };
            }
            else if (newCount < settingsManager_1.settingsManager.getInitialMediaRequirement()) {
                logger_1.logger.debug(`User ${userId} still collecting initial media: ${newCount}/${settingsManager_1.settingsManager.getInitialMediaRequirement()}`);
                return {
                    shouldContinue: false,
                    shouldSendApproval: false,
                    newCount,
                };
            }
            else {
                // Edge case: newCount >= requirement BUT currentInitialCount >= requirement
                // This should never happen in normal flow, but can occur with:
                // 1. Stale user data in ctx.dbUser
                // 2. Race conditions with concurrent media groups
                // 3. Database inconsistencies
                // CRITICAL: Block message from being relayed - user needs approval
                logger_1.logger.warn(`User ${userId} has initial_media_count=${newCount} >= requirement, ` +
                    `but currentInitialCount=${currentInitialCount} is also >= requirement. ` +
                    `This indicates stale data or race condition. Blocking message from relay.`);
                return {
                    shouldContinue: false,
                    shouldSendApproval: false,
                    newCount,
                };
            }
        }
    }
    else {
        // Non-media message (text) - update last active
        await (0, user_1.updateLastActive)(userId);
    }
    return {
        shouldContinue: true,
        shouldSendApproval: false,
    };
}
/**
 * Check if user can send text messages
 * Returns true if allowed, false if blocked
 */
function canSendTextMessage(ctx) {
    return (0, quotaService_1.hasMetInitialQuota)(ctx.dbUser);
}
/**
 * Check if user is in a state where they cannot send messages
 * Returns PermissionError if blocked, undefined if allowed
 */
async function checkUserMessagePermission(userId) {
    // Check if user is muted
    const { getUserActiveMute } = await Promise.resolve().then(() => __importStar(require("../../services/moderationService")));
    const activeMute = await getUserActiveMute(userId);
    if (activeMute) {
        const timeRemaining = new Date(activeMute.muted_until).getTime() - Date.now();
        const minutesRemaining = Math.ceil(timeRemaining / (60 * 1000));
        let timeDisplay;
        if (minutesRemaining < 60) {
            timeDisplay = `${minutesRemaining} minute${minutesRemaining !== 1 ? "s" : ""}`;
        }
        else if (minutesRemaining < 60 * 24) {
            const hours = Math.ceil(minutesRemaining / 60);
            timeDisplay = `${hours} hour${hours !== 1 ? "s" : ""}`;
        }
        else {
            const days = Math.ceil(minutesRemaining / (60 * 24));
            timeDisplay = `${days} day${days !== 1 ? "s" : ""}`;
        }
        return {
            message: `🔇 <b>You Are Muted</b>\n\n` +
                `Reason: ${activeMute.reason}\n` +
                `Time remaining: ${timeDisplay}\n` +
                `Expires: ${new Date(activeMute.muted_until).toLocaleString()}`,
        };
    }
    // Check if user has pending warning
    // getUserPendingWarning() now uses SQL to filter expired warnings, preventing race conditions
    const { getUserPendingWarning } = await Promise.resolve().then(() => __importStar(require("../../services/moderationService")));
    const pendingWarning = await getUserPendingWarning(userId);
    if (pendingWarning) {
        if (pendingWarning.status === 'accepted' && pendingWarning.unblock_at) {
            // User accepted warning, calculate time remaining for display
            const timeRemaining = new Date(pendingWarning.unblock_at).getTime() - Date.now();
            const minutesRemaining = Math.ceil(timeRemaining / (60 * 1000));
            let timeDisplay;
            if (minutesRemaining < 60) {
                timeDisplay = `${minutesRemaining} minute${minutesRemaining !== 1 ? 's' : ''}`;
            }
            else {
                const hours = Math.ceil(minutesRemaining / 60);
                timeDisplay = `${hours} hour${hours !== 1 ? 's' : ''}`;
            }
            return {
                message: `⏳ <b>Warning Timeout Active</b>\n\n` +
                    `You accepted a warning and are temporarily blocked.\n\n` +
                    `Time remaining: ${timeDisplay}\n` +
                    `You'll be able to send messages again at ${new Date(pendingWarning.unblock_at).toLocaleString()}`,
            };
        }
        else if (pendingWarning.status === 'pending') {
            // User hasn't responded yet - resend Accept/Reject buttons
            // so users can respond even if they scrolled past the original notification
            const { InlineKeyboard } = await Promise.resolve().then(() => __importStar(require("grammy")));
            return {
                message: `⚠️ <b>Warning Response Required</b>\n\n` +
                    `You have received a warning and must respond before sending messages.\n\n` +
                    `Choose your response:\n` +
                    `• <b>Accept</b>: Blocked for 30 minutes, then fully unblocked\n` +
                    `• <b>Reject</b>: 48-hour ban`,
                replyMarkup: new InlineKeyboard()
                    .text("✅ Accept Warning", `warning_accept:${pendingWarning.id}`)
                    .text("❌ Reject Warning", `warning_reject:${pendingWarning.id}`),
            };
        }
    }
    // Check if user has pending quota warning (must acknowledge before sending)
    // Include the acknowledge button inline so the user can always acknowledge,
    // even if they scrolled past or never received the original notification
    const { getUserPendingQuotaWarning } = await Promise.resolve().then(() => __importStar(require("../../services/quotaService")));
    const pendingQuotaWarning = await getUserPendingQuotaWarning(userId);
    if (pendingQuotaWarning) {
        const { InlineKeyboard } = await Promise.resolve().then(() => __importStar(require("grammy")));
        return {
            message: `⚠️ <b>Quota Warning - Acknowledgment Required</b>\n\n` +
                `You have an unacknowledged quota warning.\n` +
                `Tap the button below to acknowledge and resume messaging.\n\n` +
                `You cannot send or receive messages until you acknowledge the warning.`,
            replyMarkup: new InlineKeyboard()
                .text("✅ I Understand", `quota_warning_ack:${pendingQuotaWarning.id}`),
        };
    }
    // Check if user is awaiting approval (check BEFORE needs_reapproval so users
    // who submitted their media/intro see "Awaiting Approval" instead of "Re-Approval Required")
    if (await (0, quotaService_1.isAwaitingApproval)(userId)) {
        return {
            message: `⏳ <b>Awaiting Approval</b>\n\n` +
                `Your submission is still pending admin review.\n` +
                `You cannot send messages until you are approved.`,
        };
    }
    // Check if user needs re-approval (e.g., after being kicked)
    const { queryOne } = await Promise.resolve().then(() => __importStar(require("../../../db")));
    const needsReapproval = await queryOne(`SELECT needs_reapproval FROM users WHERE id = $1`, [userId]);
    if (needsReapproval?.needs_reapproval) {
        return {
            message: `⚠️ <b>Re-Approval Required</b>\n\n` +
                `You need to be re-approved to send messages.\n` +
                `Please send /start to begin the re-approval process.`,
        };
    }
    // Final safety gate: check is_approved flag
    // This catches edge cases where none of the above specific conditions match
    // but the user still hasn't been approved (e.g., approval disabled bug, stale data)
    const userApproved = await queryOne(`SELECT is_approved FROM users WHERE id = $1`, [userId]);
    if (userApproved && !userApproved.is_approved) {
        return {
            message: `⚠️ <b>Account Not Yet Approved</b>\n\n` +
                `You need to complete the onboarding process before you can send messages.\n` +
                `Please send /start to begin.`,
        };
    }
    return undefined;
}
