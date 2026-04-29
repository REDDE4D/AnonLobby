"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.setInviteSession = setInviteSession;
exports.getInviteSession = getInviteSession;
exports.clearInviteSession = clearInviteSession;
exports.generateInviteCode = generateInviteCode;
exports.createInvitation = createInvitation;
exports.getInvitationById = getInvitationById;
exports.getInvitationByCode = getInvitationByCode;
exports.getUserActiveInvitationCount = getUserActiveInvitationCount;
exports.approveInvitation = approveInvitation;
exports.rejectInvitation = rejectInvitation;
exports.consumeInviteCode = consumeInviteCode;
exports.cancelPendingInvitationsForUser = cancelPendingInvitationsForUser;
exports.expireOverdueInvitations = expireOverdueInvitations;
exports.updateInvitationNotificationMessageId = updateInvitationNotificationMessageId;
exports.checkAndIssueStrike = checkAndIssueStrike;
exports.getStrikeCount = getStrikeCount;
exports.getUserStrikes = getUserStrikes;
exports.resetStrikes = resetStrikes;
exports.canUserInvite = canUserInvite;
exports.getInvitationForUser = getInvitationForUser;
exports.getUsersInvitedBy = getUsersInvitedBy;
exports.getInvitedUserCount = getInvitedUserCount;
exports.getAllPendingReviewInvitations = getAllPendingReviewInvitations;
const db_1 = require("../../db");
const settingsManager_1 = require("../../utils/settingsManager");
const logger_1 = require("../../utils/logger");
const lruCache_1 = require("../../utils/lruCache");
const crypto_1 = __importDefault(require("crypto"));
// === Invite Session Management ===
// In-memory LRU cache to track invite codes for users going through onboarding
// Same pattern as aliasInputMode in aliasHandler.ts
const inviteSessionCache = new lruCache_1.LRUCache({
    maxSize: 1000,
    ttlMs: 30 * 60 * 1000, // 30 minutes
});
inviteSessionCache.startAutoCleanup();
/**
 * Store a pending invite code for a user going through onboarding
 */
function setInviteSession(telegramId, inviteCode) {
    inviteSessionCache.set(telegramId, inviteCode);
}
/**
 * Retrieve a pending invite code for a user
 */
function getInviteSession(telegramId) {
    return inviteSessionCache.get(telegramId);
}
/**
 * Remove a pending invite code after consumption
 */
function clearInviteSession(telegramId) {
    inviteSessionCache.delete(telegramId);
}
// === Code Generation ===
/**
 * Generate a unique URL-safe invite code (16 chars)
 */
function generateInviteCode() {
    return crypto_1.default.randomBytes(12).toString("base64url").substring(0, 16);
}
// === Invitation CRUD ===
/**
 * Create a pending recommendation (invite request)
 * Validates: user is not invite_banned, hasn't exceeded max_pending_invites
 */
async function createInvitation(recommenderUserId, reason) {
    // Check if user can invite
    const canInvite = await canUserInvite(recommenderUserId);
    if (!canInvite.canInvite) {
        return { success: false, error: canInvite.reason };
    }
    const inviteCode = generateInviteCode();
    const expiryHours = settingsManager_1.settingsManager.getInviteLinkExpiryHours();
    try {
        const invitation = await (0, db_1.queryOne)(`INSERT INTO invitations (recommender_user_id, reason, invite_code, status, expires_at)
       VALUES ($1, $2, $3, 'pending_review', NOW() + INTERVAL '1 hour' * $4)
       RETURNING *`, [recommenderUserId, reason, inviteCode, expiryHours]);
        if (!invitation) {
            return { success: false, error: "Failed to create invitation." };
        }
        logger_1.logger.info(`Invitation created`, {
            invitationId: invitation.id,
            recommenderUserId,
            inviteCode,
        });
        return { success: true, invitation };
    }
    catch (error) {
        // Handle unique constraint violation on invite_code (extremely unlikely)
        if (error?.code === "23505") {
            logger_1.logger.warn("Invite code collision, retrying", { inviteCode });
            return createInvitation(recommenderUserId, reason);
        }
        logger_1.logger.error("Failed to create invitation", { error, recommenderUserId });
        return { success: false, error: "An error occurred creating the invitation." };
    }
}
/**
 * Get invitation by ID
 */
async function getInvitationById(id) {
    return (0, db_1.queryOne)(`SELECT * FROM invitations WHERE id = $1`, [id]);
}
/**
 * Get invitation by invite code
 */
async function getInvitationByCode(code) {
    return (0, db_1.queryOne)(`SELECT * FROM invitations WHERE invite_code = $1`, [code]);
}
/**
 * Get count of active (pending_review + approved/unused) invitations for a user
 */
async function getUserActiveInvitationCount(userId) {
    return (0, db_1.queryCount)(`SELECT COUNT(*) FROM invitations
     WHERE recommender_user_id = $1
       AND status IN ('pending_review', 'approved')`, [userId]);
}
/**
 * Admin approves a recommendation
 * Uses optimistic locking: only updates if status is still 'pending_review'
 */
async function approveInvitation(invitationId, reviewerUserId) {
    const invitation = await (0, db_1.queryOne)(`UPDATE invitations
     SET status = 'approved',
         reviewed_by_user_id = $2,
         reviewed_at = NOW(),
         updated_at = NOW()
     WHERE id = $1 AND status = 'pending_review'
     RETURNING *`, [invitationId, reviewerUserId]);
    if (invitation) {
        logger_1.logger.info(`Invitation approved`, {
            invitationId,
            reviewerUserId,
            inviteCode: invitation.invite_code,
        });
    }
    return invitation;
}
/**
 * Admin rejects a recommendation
 * Uses optimistic locking: only updates if status is still 'pending_review'
 */
async function rejectInvitation(invitationId, reviewerUserId) {
    const invitation = await (0, db_1.queryOne)(`UPDATE invitations
     SET status = 'rejected',
         reviewed_by_user_id = $2,
         reviewed_at = NOW(),
         updated_at = NOW()
     WHERE id = $1 AND status = 'pending_review'
     RETURNING *`, [invitationId, reviewerUserId]);
    if (invitation) {
        logger_1.logger.info(`Invitation rejected`, {
            invitationId,
            reviewerUserId,
        });
    }
    return invitation;
}
/**
 * Validate and consume an invite code atomically
 * Checks: exists, status is 'approved', not expired
 * Uses optimistic locking to prevent double-use
 */
async function consumeInviteCode(code, usedByUserId) {
    const invitation = await (0, db_1.queryOne)(`UPDATE invitations
     SET status = 'used',
         used_by_user_id = $2,
         used_at = NOW(),
         updated_at = NOW()
     WHERE invite_code = $1
       AND status = 'approved'
       AND expires_at > NOW()
     RETURNING *`, [code, usedByUserId]);
    if (!invitation) {
        // Check why it failed
        const existing = await getInvitationByCode(code);
        if (!existing) {
            return { success: false, error: "Invalid invite code." };
        }
        if (existing.status === "used") {
            return { success: false, error: "This invite link has already been used." };
        }
        if (existing.status === "expired" || new Date(existing.expires_at) < new Date()) {
            return { success: false, error: "This invite link has expired." };
        }
        return { success: false, error: "This invite link is no longer valid." };
    }
    // Set invited_by on the user record
    await (0, db_1.query)(`UPDATE users SET invited_by_user_id = $2 WHERE id = $1`, [usedByUserId, invitation.recommender_user_id]);
    logger_1.logger.info(`Invite code consumed`, {
        invitationId: invitation.id,
        inviteCode: code,
        usedByUserId,
        recommenderUserId: invitation.recommender_user_id,
    });
    return { success: true, invitation };
}
/**
 * Cancel all pending_review invitations for a user (e.g., when they are banned)
 */
async function cancelPendingInvitationsForUser(userId) {
    const result = await (0, db_1.query)(`UPDATE invitations
     SET status = 'cancelled', updated_at = NOW()
     WHERE recommender_user_id = $1 AND status = 'pending_review'`, [userId]);
    const count = result.rowCount || 0;
    if (count > 0) {
        logger_1.logger.info(`Cancelled ${count} pending invitations for banned user`, { userId });
    }
    return count;
}
/**
 * Expire all overdue invitations (called by scheduled job)
 */
async function expireOverdueInvitations() {
    const result = await (0, db_1.query)(`UPDATE invitations
     SET status = 'expired', updated_at = NOW()
     WHERE status = 'approved'
       AND expires_at <= NOW()`);
    return result.rowCount || 0;
}
/**
 * Update the admin notification message ID for an invitation
 */
async function updateInvitationNotificationMessageId(invitationId, messageId) {
    await (0, db_1.query)(`UPDATE invitations SET admin_notification_message_id = $2 WHERE id = $1`, [invitationId, messageId]);
}
// === Strike System ===
/**
 * Check if a strike should be issued and issue it
 * Only issues a strike if the warned user was invited AND this is their 2nd+ warning
 */
async function checkAndIssueStrike(warnedUserId, warningId, warningCount) {
    // Only strike on 2nd+ warning
    if (warningCount < 2) {
        return { strikeIssued: false, inviterBanned: false };
    }
    // Look up the inviter
    const user = await (0, db_1.queryOne)(`SELECT invited_by_user_id FROM users WHERE id = $1`, [warnedUserId]);
    if (!user?.invited_by_user_id) {
        return { strikeIssued: false, inviterBanned: false };
    }
    const inviterUserId = user.invited_by_user_id;
    // Find the invitation that links these users
    const invitation = await (0, db_1.queryOne)(`SELECT * FROM invitations
     WHERE recommender_user_id = $1
       AND used_by_user_id = $2
       AND status = 'used'
     LIMIT 1`, [inviterUserId, warnedUserId]);
    if (!invitation) {
        logger_1.logger.warn("Could not find invitation record for strike", {
            inviterUserId,
            warnedUserId,
        });
        return { strikeIssued: false, inviterBanned: false };
    }
    // Insert strike with ON CONFLICT to prevent duplicate strikes for same warning
    const strike = await (0, db_1.queryOne)(`INSERT INTO invitation_strikes (inviter_user_id, invited_user_id, warning_id, invitation_id)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (warning_id) DO NOTHING
     RETURNING *`, [inviterUserId, warnedUserId, warningId, invitation.id]);
    if (!strike) {
        // Already had a strike for this warning
        return { strikeIssued: false, inviterBanned: false };
    }
    // Count total strikes for the inviter
    const strikeCount = await getStrikeCount(inviterUserId);
    const threshold = settingsManager_1.settingsManager.getInviteStrikeThreshold();
    let inviterBanned = false;
    if (strikeCount >= threshold) {
        // Ban user from inviting
        await (0, db_1.query)(`UPDATE users SET invite_banned = TRUE WHERE id = $1`, [inviterUserId]);
        inviterBanned = true;
        logger_1.logger.warn(`Inviter ${inviterUserId} hit strike threshold (${strikeCount}/${threshold}), invite privileges revoked`);
    }
    logger_1.logger.info(`Strike issued to inviter`, {
        inviterUserId,
        warnedUserId,
        warningId,
        strikeCount,
        threshold,
        inviterBanned,
    });
    return { strikeIssued: true, inviterBanned, inviterUserId };
}
/**
 * Get strike count for a user
 */
async function getStrikeCount(userId) {
    return (0, db_1.queryCount)(`SELECT COUNT(*) FROM invitation_strikes WHERE inviter_user_id = $1`, [userId]);
}
/**
 * Get all strikes for a user
 */
async function getUserStrikes(userId) {
    return (0, db_1.queryMany)(`SELECT * FROM invitation_strikes
     WHERE inviter_user_id = $1
     ORDER BY created_at DESC`, [userId]);
}
/**
 * Reset all strikes for a user (admin command)
 * Also resets invite_banned flag
 */
async function resetStrikes(userId) {
    const result = await (0, db_1.query)(`DELETE FROM invitation_strikes WHERE inviter_user_id = $1`, [userId]);
    await (0, db_1.query)(`UPDATE users SET invite_banned = FALSE WHERE id = $1`, [userId]);
    const count = result.rowCount || 0;
    logger_1.logger.info(`Reset ${count} strikes for user ${userId}`);
    return count;
}
/**
 * Check if a user can create invitations
 * Returns canInvite=false with a reason if they cannot
 */
async function canUserInvite(userId) {
    // Check invite_banned flag
    const user = await (0, db_1.queryOne)(`SELECT invite_banned FROM users WHERE id = $1`, [userId]);
    if (!user) {
        return { canInvite: false, reason: "User not found." };
    }
    const strikeCount = await getStrikeCount(userId);
    const strikeThreshold = settingsManager_1.settingsManager.getInviteStrikeThreshold();
    if (user.invite_banned) {
        return {
            canInvite: false,
            reason: `You have lost invite privileges due to ${strikeCount} strike(s). Contact an admin for assistance.`,
            strikeCount,
            strikeThreshold,
        };
    }
    // Check pending invitation count
    const currentCount = await getUserActiveInvitationCount(userId);
    const maxAllowed = settingsManager_1.settingsManager.getMaxPendingInvites();
    if (currentCount >= maxAllowed) {
        return {
            canInvite: false,
            reason: `You have reached the maximum number of pending invitations (${currentCount}/${maxAllowed}). Wait for existing invitations to be used or expire.`,
            currentCount,
            maxAllowed,
            strikeCount,
            strikeThreshold,
        };
    }
    return {
        canInvite: true,
        currentCount,
        maxAllowed,
        strikeCount,
        strikeThreshold,
    };
}
// === Query Helpers ===
/**
 * Get invitation that was used to invite a specific user
 */
async function getInvitationForUser(userId) {
    return (0, db_1.queryOne)(`SELECT * FROM invitations
     WHERE used_by_user_id = $1 AND status = 'used'
     LIMIT 1`, [userId]);
}
/**
 * Get all users invited by a specific user (with aliases)
 */
async function getUsersInvitedBy(inviterUserId) {
    return (0, db_1.queryMany)(`SELECT u.id AS user_id, u.alias, i.used_at AS created_at
     FROM invitations i
     JOIN users u ON u.id = i.used_by_user_id
     WHERE i.recommender_user_id = $1 AND i.status = 'used'
     ORDER BY i.used_at DESC`, [inviterUserId]);
}
/**
 * Get count of users invited by a specific user
 */
async function getInvitedUserCount(inviterUserId) {
    return (0, db_1.queryCount)(`SELECT COUNT(*) FROM invitations
     WHERE recommender_user_id = $1 AND status = 'used'`, [inviterUserId]);
}
/**
 * Get all pending review invitations (for admin queue)
 */
async function getAllPendingReviewInvitations() {
    return (0, db_1.queryMany)(`SELECT * FROM invitations
     WHERE status = 'pending_review'
     ORDER BY created_at ASC`);
}
