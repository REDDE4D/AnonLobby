"use strict";
/**
 * Approval Flow Module
 *
 * Handles the approval workflow for new users who have submitted
 * their initial media requirements.
 *
 * Supports multiple approval modes:
 * - media: Requires media items (photos/videos)
 * - text: Requires text introduction
 * - instant: Triggers immediately after alias is set
 * - hybrid: Requires both media and text (AND/OR logic)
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
exports.sendApprovalRequest = sendApprovalRequest;
const approvalService_1 = require("../../services/approvalService");
const rateLimit_1 = require("../../services/rateLimit");
const logger_1 = require("../../../utils/logger");
const settingsManager_1 = require("../../../utils/settingsManager");
const index_1 = require("../../../queue/index");
const user_1 = require("../../services/user");
const federationService_1 = require("../../services/federationService");
const telegram_1 = require("../../../utils/telegram");
/**
 * Send approval request to admin group
 *
 * This function enqueues an approval notification job to be processed
 * asynchronously by the worker, which fetches Telegram info and sends
 * the enhanced notification with all context.
 */
async function sendApprovalRequest(ctx, user, messageIds) {
    logger_1.logger.debug(`sendApprovalRequest called for user ${user.id}, messageIds ${messageIds.join(", ")}`);
    try {
        // Defense-in-depth: block approval if user is assigned to a different
        // federation bot. Individual callers (relay middleware, /start, /intro,
        // alias handler) SHOULD check first, but this prevents any bypass.
        const belongsHere = await (0, federationService_1.verifyUserBelongsHere)(user.telegram_id);
        if (!belongsHere) {
            logger_1.logger.warn(`[Federation] Blocked approval request for user ${user.id} (${user.alias}) — ` +
                `not assigned to this bot`);
            return;
        }
        // Check if registration is open (or if user is on allowlist)
        if (!settingsManager_1.settingsManager.isRegistrationAllowed(user.telegram_id)) {
            logger_1.logger.info(`Blocked approval request for user ${user.id} (${user.alias}) - registration is closed`);
            try {
                await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, ctx.chat.id, `🚫 <b>Registration Closed</b>\n\n` +
                    `New registrations are currently not being accepted.\n\n` +
                    `Your submission cannot be processed at this time. Please check back later or contact an administrator.`, { parse_mode: "HTML" });
            }
            catch (error) {
                logger_1.logger.error("Failed to notify user about closed registration", {
                    userId: user.id,
                    error: error instanceof Error ? error.message : error,
                });
            }
            return;
        }
        // Check lobby capacity BEFORE creating approval
        // This prevents wasted user effort when lobby is full
        const maxLobbySize = settingsManager_1.settingsManager.getMaxLobbySize();
        if (maxLobbySize > 0) {
            const [activeCount, pendingCount] = await Promise.all([
                (0, user_1.getActiveUserCount)(),
                (0, approvalService_1.getPendingApprovalCount)(),
            ]);
            if (activeCount + pendingCount >= maxLobbySize) {
                // If in a federation, try to redirect to a peer bot with capacity
                if ((0, federationService_1.isInFederation)()) {
                    try {
                        const alternative = await (0, federationService_1.findAvailableFederationBot)(user.telegram_id);
                        if (alternative?.botUsername) {
                            try {
                                await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, ctx.chat.id, `🔀 <b>Redirect</b>\n\n` +
                                    `This lobby instance is at capacity.\n\n` +
                                    `Please join @${(0, telegram_1.escapeHtml)(alternative.botUsername)} instead.\n\n` +
                                    `<i>Your media has been counted toward your initial requirement.</i>`, { parse_mode: "HTML" });
                            }
                            catch (error) {
                                logger_1.logger.error("Failed to send federation redirect message", {
                                    userId: user.id,
                                    error: error instanceof Error ? error.message : error,
                                });
                            }
                            logger_1.logger.info(`Redirected user ${user.id} (${user.alias}) to federation peer during approval - lobby at capacity`, { activeCount, pendingCount, maxLobbySize, targetBot: alternative.botUsername });
                            return;
                        }
                    }
                    catch (error) {
                        logger_1.logger.warn("[Federation] Failed to find alternative bot for capacity redirect", { error });
                    }
                }
                logger_1.logger.info(`Blocked approval request for user ${user.id} (${user.alias}) - lobby at capacity ` +
                    `(${activeCount} active + ${pendingCount} pending >= ${maxLobbySize} max)`);
                try {
                    await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, ctx.chat.id, `🚫 <b>Lobby at Capacity</b>\n\n` +
                        `The lobby is currently full (${activeCount} active members + ${pendingCount} pending applications).\n\n` +
                        `Your application cannot be submitted at this time. Please try again later when space becomes available.\n\n` +
                        `<i>Your media has been counted toward your initial requirement. You can reapply once a spot opens.</i>`, { parse_mode: "HTML" });
                }
                catch (error) {
                    logger_1.logger.error("Failed to notify user about lobby capacity", {
                        userId: user.id,
                        error: error instanceof Error ? error.message : error,
                    });
                }
                return;
            }
        }
        // Check if user already has a pending approval to prevent duplicates
        const existingApprovals = await (0, approvalService_1.getUserPendingApprovals)(user.id);
        if (existingApprovals.length > 0) {
            logger_1.logger.warn(`User ${user.id} already has ${existingApprovals.length} pending approval(s). Skipping duplicate approval request.`, { approvalIds: existingApprovals.map((a) => a.id) });
            return;
        }
        // Get approval configuration to determine mode
        const config = settingsManager_1.settingsManager.getApprovalConfiguration();
        logger_1.logger.info(`Initiating approval request for user ${user.id} (${user.alias}) in ${config.mode} mode`);
        // Get introduction text if applicable
        let introText;
        if (config.mode === "text" || config.mode === "hybrid") {
            const { getUserIntroduction } = await Promise.resolve().then(() => __importStar(require("../../services/introductionService")));
            const intro = await getUserIntroduction(user.id);
            introText = intro?.introduction_text;
        }
        // Notify user that submission is pending approval
        try {
            let userMessage = `📤 <b>SUBMITTED FOR APPROVAL</b>\n\n`;
            if (config.mode === "instant") {
                userMessage += `⚡ Your profile has been sent to the admins for review.\n\n`;
            }
            else if (config.mode === "text") {
                userMessage += `✅ Your introduction has been sent to the admins for review.\n\n`;
            }
            else if (config.mode === "hybrid") {
                userMessage += `✅ Your submission (media and introduction) has been sent to the admins for review.\n\n`;
            }
            else {
                userMessage += `✅ Your initial media has been sent to the admins for review.\n\n`;
            }
            userMessage += `You'll be notified once they approve or reject your submission.\n\n`;
            userMessage += `<i>⏳ Please wait for admin review</i>`;
            await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, ctx.chat.id, userMessage, { parse_mode: "HTML" });
            logger_1.logger.debug(`Notified user ${user.id} about pending approval`);
        }
        catch (error) {
            logger_1.logger.error("Failed to notify user about approval submission", {
                userId: user.id,
                error: error instanceof Error ? error.message : error,
            });
        }
        // Enqueue approval notification job
        // The worker will:
        // 1. Fetch Telegram account info
        // 2. Create enhanced approval record with all fields
        // 3. Send notification to admin group with full context
        try {
            logger_1.logger.info(`Enqueueing approval notification job for user ${user.id} (${user.alias})`);
            const result = await (0, index_1.enqueueApprovalOpsJob)({
                userId: user.id,
                userTelegramId: user.telegram_id,
                userAlias: user.alias || "No alias",
                userCreatedAt: user.created_at.getTime(),
                operation: "sendApprovalNotification",
                approvalMode: config.mode,
                messageIds: messageIds.length > 0 ? messageIds : undefined,
                introductionText: introText,
                createdAt: Date.now(),
            });
            if (result.success) {
                logger_1.logger.info(`✅ Approval notification job enqueued successfully (job ID: ${result.jobId}) for user ${user.alias} (${user.id})`);
                // NOTE: needs_reapproval is NOT cleared here. It stays TRUE while the approval is pending.
                // This is safe because checkUserMessagePermission() now checks isAwaitingApproval() BEFORE
                // needs_reapproval, so the user sees "Awaiting Approval" instead of "Re-Approval Required".
                // The flag is only cleared when the user is actually approved via approveUserWithCapacityCheck().
                // Previously clearing it here caused a stuck state: if approval was rejected, the user had
                // needs_reapproval=FALSE + is_approved=FALSE, and /start would just say "Welcome back!"
                // without letting them re-enter the approval flow.
            }
            else {
                throw new Error(result.error || "Failed to enqueue approval notification job");
            }
        }
        catch (error) {
            const errorMsg = error instanceof Error ? error.message : String(error);
            const errorStack = error instanceof Error ? error.stack : undefined;
            logger_1.logger.error("❌ CRITICAL: Failed to enqueue approval notification job", {
                userId: user.id,
                userAlias: user.alias,
                userTelegramId: user.telegram_id,
                errorMessage: errorMsg,
                errorStack: errorStack,
                errorType: error instanceof Error ? error.constructor.name : typeof error,
            });
            // Notify user that there was an error
            try {
                await (0, rateLimit_1.sendMessageRateLimited)(ctx.api, ctx.chat.id, `⚠️ <b>Error</b>\n\n` +
                    `We couldn't submit your approval request to the admins.\n` +
                    `Please try again or contact an administrator directly.`, { parse_mode: "HTML" });
            }
            catch (e) {
                logger_1.logger.error("Failed to notify user about notification error", {
                    error: e,
                });
            }
            throw error;
        }
    }
    catch (error) {
        logger_1.logger.error("Failed to create approval request", {
            userId: user.id,
            messageIds: messageIds,
            error: error instanceof Error ? error.message : error,
            stack: error instanceof Error ? error.stack : undefined,
        });
        (0, logger_1.logError)(error, { userId: user.id });
    }
}
