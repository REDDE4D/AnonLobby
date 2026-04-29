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
exports.moderationTextHandler = void 0;
const grammy_1 = require("grammy");
const utilities_1 = require("../callbacks/shared/utilities");
const helpers_1 = require("../callbacks/shared/helpers");
const flagSessions_1 = require("./flagSessions");
const moderationSessions_1 = require("./moderationSessions");
const rejectionSessions_1 = require("./rejectionSessions");
const quickModSessions_1 = require("./quickModSessions");
const voucherCallbacks_1 = require("../callbacks/voucherCallbacks");
const voucherSessions_1 = require("./voucherSessions");
const voucherMenu_1 = require("../moderation/admin/voucherMenu");
const voucherMenuSessions_1 = require("./voucherMenuSessions");
const maintenanceTextHandler_1 = require("./maintenanceTextHandler");
const topicSessions_1 = require("./topicSessions");
exports.moderationTextHandler = new grammy_1.Composer();
/**
 * Handle text input for pending moderation actions, rejections, and flag warnings
 *
 * Priority order (matches original implementation):
 * 1. Maintenance mode sessions (highest priority for admin operations)
 * 2. Flag warning session
 * 3. Flag ban session
 * 4. Voucher entry session
 * 5. Voucher menu sessions (info lookup, revocation, notes input)
 * 6. Quick Mod moderation action session
 * 7. Quick Mod custom duration session
 * 8. Rejection reason edit session
 * 9. Pending moderation action (warn/kick/ban reason input)
 * 10. Pending rejection action (approval rejection reason input)
 */
exports.moderationTextHandler.on("message:text", async (ctx, next) => {
    const user = ctx.dbUser;
    const userId = ctx.from?.id;
    // Check for maintenance mode sessions first (highest priority for admin operations)
    if (userId && (0, maintenanceTextHandler_1.hasMaintenanceSession)(userId)) {
        const reasonSession = (0, maintenanceTextHandler_1.getMaintenanceReasonSession)(userId);
        if (reasonSession) {
            await (0, maintenanceTextHandler_1.handleMaintenanceReasonInput)(ctx, user);
            return;
        }
        const durationSession = (0, maintenanceTextHandler_1.getMaintenanceDurationSession)(userId);
        if (durationSession) {
            await (0, maintenanceTextHandler_1.handleMaintenanceDurationInput)(ctx, user);
            return;
        }
    }
    // Check for topic management session (admin text input for topic names)
    if (userId) {
        const handled = await (0, topicSessions_1.handleTopicTextInput)(ctx, user);
        if (handled)
            return;
    }
    // Check for flag reason session (user entering flag reason)
    if (userId && helpers_1.flagReasonSessionsMap.has(userId)) {
        await (0, flagSessions_1.handleFlagReasonSession)(ctx, user, userId);
        return;
    }
    // Check for block reason session (moderator entering block reason for approval)
    if (userId && helpers_1.blockReasonSessionsMap.has(userId)) {
        await (0, flagSessions_1.handleBlockReasonSession)(ctx, user, userId);
        return;
    }
    // Check for flag warning session first (highest priority)
    if (userId && helpers_1.flagWarningSessionsMap.has(userId)) {
        await (0, flagSessions_1.handleFlagWarningSession)(ctx, user, userId);
        return;
    }
    // Check for flag ban session (second priority)
    if (userId && helpers_1.flagBanSessionsMap.has(userId)) {
        await (0, flagSessions_1.handleFlagBanSession)(ctx, user, userId);
        return;
    }
    // Check for purge session (admin bulk delete workflow)
    if (userId) {
        const { handlePurgeSession } = await Promise.resolve().then(() => __importStar(require("./purgeSession")));
        if (await handlePurgeSession(ctx, user)) {
            return;
        }
    }
    // Check for voucher entry session (third priority)
    if (userId && voucherCallbacks_1.voucherEntrySessionsMap.has(userId)) {
        await (0, voucherSessions_1.handleVoucherCodeEntry)(ctx, user, userId);
        return;
    }
    // Check for voucher menu sessions (fourth priority)
    if (userId && voucherMenu_1.voucherInfoSessions.has(userId)) {
        await (0, voucherMenuSessions_1.handleVoucherInfoLookup)(ctx, user, userId);
        return;
    }
    if (userId && voucherMenu_1.voucherRevokeSessions.has(userId)) {
        await (0, voucherMenuSessions_1.handleVoucherRevocation)(ctx, user, userId);
        return;
    }
    const genSession = voucherMenu_1.voucherGenerationSessions.get(userId);
    if (genSession && genSession.step === 'notes') {
        await (0, voucherMenuSessions_1.handleVoucherGenerationNotes)(ctx, user, userId);
        return;
    }
    // Check for Quick Mod moderation action session (fifth priority)
    const { getModerationActionSession, getDurationSelectorSession, } = await Promise.resolve().then(() => __importStar(require("../callbacks/admin/quickModeration")));
    if (userId) {
        const modActionSession = getModerationActionSession(userId);
        if (modActionSession && modActionSession.awaitingReason) {
            await (0, quickModSessions_1.handleQuickModModerationAction)(ctx, user, modActionSession);
            return;
        }
        const durationSession = getDurationSelectorSession(userId);
        if (durationSession && durationSession.awaitingCustomInput) {
            await (0, quickModSessions_1.handleQuickModCustomDuration)(ctx, user, durationSession);
            return;
        }
    }
    // Check for rejection reason edit session (seventh priority)
    const { getRejectionReasonEditSession } = await Promise.resolve().then(() => __importStar(require("../callbacks/admin/rejectionReasonsMenu")));
    if (userId) {
        const rejectionReasonSession = getRejectionReasonEditSession(userId);
        if (rejectionReasonSession) {
            await (0, rejectionSessions_1.handleRejectionReasonEdit)(ctx, user, rejectionReasonSession);
            return;
        }
    }
    // Check if this user has a pending moderation action
    const pendingAction = (0, utilities_1.getPendingModerationAction)(user.telegram_id);
    const pendingRejection = (0, utilities_1.getPendingRejectionAction)(user.telegram_id);
    if (!pendingAction && !pendingRejection) {
        // No pending action, pass to next middleware
        return next();
    }
    // Handle pending rejection
    if (pendingRejection) {
        await (0, rejectionSessions_1.handlePendingRejection)(ctx, user);
        return;
    }
    // Handle pending moderation action
    if (pendingAction) {
        await (0, moderationSessions_1.handlePendingModerationAction)(ctx, user);
        return;
    }
});
