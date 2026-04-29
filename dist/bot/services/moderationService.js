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
exports.issueWarning = issueWarning;
exports.getActiveWarningsCount = getActiveWarningsCount;
exports.deleteLastWarning = deleteLastWarning;
exports.deleteWarningById = deleteWarningById;
exports.deleteAllWarnings = deleteAllWarnings;
exports.issueKick = issueKick;
exports.deleteLastKick = deleteLastKick;
exports.issueBan = issueBan;
exports.executeBan = executeBan;
exports.deleteLastBan = deleteLastBan;
exports.getUserWarnings = getUserWarnings;
exports.getUserKicks = getUserKicks;
exports.getUserBans = getUserBans;
exports.issueMute = issueMute;
exports.unmuteUser = unmuteUser;
exports.getUserActiveMute = getUserActiveMute;
exports.isUserMuted = isUserMuted;
exports.getUserMutes = getUserMutes;
exports.createPendingWarning = createPendingWarning;
exports.getUserPendingWarning = getUserPendingWarning;
exports.acceptWarning = acceptWarning;
exports.rejectWarning = rejectWarning;
exports.getUsersWithExpiredWarningBlock = getUsersWithExpiredWarningBlock;
exports.clearExpiredPendingWarning = clearExpiredPendingWarning;
exports.warnUser = warnUser;
exports.muteUser = muteUser;
exports.getModerationHistory = getModerationHistory;
const db_1 = require("../../db");
const duration_1 = require("../../utils/duration");
const logger_1 = require("../../utils/logger");
const banManagement_1 = require("./user/banManagement");
const userCrud_1 = require("./user/userCrud");
const federationService_1 = require("./federationService");
/**
 * Issue a warning to a user
 * Automatically bans user for 24 hours if they reach 3 warnings
 */
async function issueWarning(userId, issuedBy, reason, messageId) {
    const warning = await (0, db_1.queryOne)(`INSERT INTO warnings (user_id, issued_by_user_id, reason)
     VALUES ($1, $2, $3)
     RETURNING *`, [userId, issuedBy, reason]);
    if (!warning) {
        throw new Error(`Failed to issue warning for user_id=${userId}, ` +
            `issued_by=${issuedBy}, reason="${reason}". ` +
            `Database returned null. Check constraints.`);
    }
    // Check if user has reached 3 warnings
    const warningCount = await getActiveWarningsCount(userId);
    let autoBanned = false;
    // Check if this triggers an invitation strike for the inviter (2nd+ warning)
    if (warningCount >= 2) {
        try {
            const { checkAndIssueStrike } = await Promise.resolve().then(() => __importStar(require("./invitationService")));
            const strikeResult = await checkAndIssueStrike(userId, warning.id, warningCount);
            if (strikeResult.strikeIssued) {
                logger_1.logger.info(`Invitation strike issued to inviter ${strikeResult.inviterUserId} ` +
                    `for warned user ${userId} (warning #${warningCount})` +
                    (strikeResult.inviterBanned ? " - INVITE PRIVILEGES REVOKED" : ""));
            }
        }
        catch (error) {
            // Non-critical - log but don't fail the warning
            logger_1.logger.error("Failed to check/issue invitation strike", {
                error,
                userId,
                warningId: warning.id,
            });
        }
    }
    if (warningCount >= 3) {
        const banReason = "Permanent ban: 3 warnings accumulated";
        const ban = await executeBan(userId, banReason, issuedBy);
        autoBanned = true;
        // Capture evidence for auto-ban if message context available
        if (ban && messageId) {
            const { captureEvidence } = await Promise.resolve().then(() => __importStar(require("./evidenceService")));
            await captureEvidence({ banId: ban.id, messageId });
        }
    }
    return { warning, autoBanned };
}
/**
 * Get active warnings count for user
 */
async function getActiveWarningsCount(userId) {
    const result = await (0, db_1.queryOne)("SELECT COUNT(*) as count FROM warnings WHERE user_id = $1 AND is_deleted = FALSE", [userId]);
    return parseInt(result?.count || "0");
}
/**
 * Delete (mark as deleted) the last warning for a user
 */
async function deleteLastWarning(userId) {
    const result = await (0, db_1.query)(`UPDATE warnings
     SET is_deleted = TRUE
     WHERE id = (
       SELECT id FROM warnings
       WHERE user_id = $1 AND is_deleted = FALSE
       ORDER BY created_at DESC
       LIMIT 1
     )`, [userId]);
    return (result.rowCount || 0) > 0;
}
/**
 * Delete (mark as deleted) a specific warning by ID
 * Verifies the warning belongs to the given user
 */
async function deleteWarningById(warningId, userId) {
    const result = await (0, db_1.query)(`UPDATE warnings
     SET is_deleted = TRUE
     WHERE id = $1 AND user_id = $2 AND is_deleted = FALSE`, [warningId, userId]);
    return (result.rowCount || 0) > 0;
}
/**
 * Delete (mark as deleted) all active warnings for a user
 * Returns the number of warnings deleted
 */
async function deleteAllWarnings(userId) {
    const result = await (0, db_1.query)(`UPDATE warnings SET is_deleted = TRUE WHERE user_id = $1 AND is_deleted = FALSE`, [userId]);
    return result.rowCount || 0;
}
/**
 * Issue a kick to a user
 */
async function issueKick(userId, issuedBy, reason) {
    const kick = await (0, db_1.queryOne)(`INSERT INTO kicks (user_id, issued_by_user_id, reason)
     VALUES ($1, $2, $3)
     RETURNING *`, [userId, issuedBy, reason]);
    if (!kick) {
        throw new Error(`Failed to issue kick for user_id=${userId}, ` +
            `issued_by=${issuedBy}, reason="${reason}". ` +
            `Database returned null. Check constraints.`);
    }
    return kick;
}
/**
 * Delete (mark as deleted) the last kick for a user
 */
async function deleteLastKick(userId) {
    const result = await (0, db_1.query)(`UPDATE kicks 
     SET is_deleted = TRUE 
     WHERE id = (
       SELECT id FROM kicks 
       WHERE user_id = $1 AND is_deleted = FALSE 
       ORDER BY created_at DESC 
       LIMIT 1
     )`, [userId]);
    return (result.rowCount || 0) > 0;
}
/**
 * Issue a ban to a user
 */
async function issueBan(userId, issuedBy, reason) {
    const ban = await (0, db_1.queryOne)(`INSERT INTO bans (user_id, issued_by_user_id, reason)
     VALUES ($1, $2, $3)
     RETURNING *`, [userId, issuedBy, reason]);
    if (!ban) {
        throw new Error(`Failed to issue ban for user_id=${userId}, ` +
            `issued_by=${issuedBy}, reason="${reason}". ` +
            `Database returned null. Check constraints.`);
    }
    // Cancel any pending invitation recommendations from this user
    try {
        const { cancelPendingInvitationsForUser } = await Promise.resolve().then(() => __importStar(require("./invitationService")));
        await cancelPendingInvitationsForUser(userId);
    }
    catch (error) {
        // Non-critical
        logger_1.logger.error("Failed to cancel pending invitations on ban", { error, userId });
    }
    return ban;
}
/**
 * Execute a permanent ban: sets the ban flag, creates audit record, and archives the user.
 * Use this for ALL permanent bans. Temporary bans use tempBanUser() directly.
 */
async function executeBan(userId, reason, issuedBy) {
    await (0, banManagement_1.banUser)(userId, reason);
    const ban = await issueBan(userId, issuedBy, reason);
    await (0, userCrud_1.deleteUserWithReason)(userId, "admin_manual", issuedBy);
    // Federation ban sync (fire-and-forget)
    const user = await (0, db_1.queryOne)("SELECT telegram_id FROM users WHERE id = $1", [userId]);
    if (user) {
        (0, federationService_1.notifyBanSync)(user.telegram_id, reason, issuedBy ? String(issuedBy) : undefined);
    }
    return ban;
}
/**
 * Delete (mark as deleted) the last ban for a user
 */
async function deleteLastBan(userId) {
    const result = await (0, db_1.query)(`UPDATE bans 
     SET is_deleted = TRUE 
     WHERE id = (
       SELECT id FROM bans 
       WHERE user_id = $1 AND is_deleted = FALSE 
       ORDER BY created_at DESC 
       LIMIT 1
     )`, [userId]);
    return (result.rowCount || 0) > 0;
}
/**
 * Get all warnings for a user
 */
async function getUserWarnings(userId) {
    return (0, db_1.queryMany)(`SELECT * FROM warnings 
     WHERE user_id = $1 AND is_deleted = FALSE 
     ORDER BY created_at DESC`, [userId]);
}
/**
 * Get all kicks for a user
 */
async function getUserKicks(userId) {
    return (0, db_1.queryMany)(`SELECT * FROM kicks 
     WHERE user_id = $1 AND is_deleted = FALSE 
     ORDER BY created_at DESC`, [userId]);
}
/**
 * Get all bans for a user
 */
async function getUserBans(userId) {
    return (0, db_1.queryMany)(`SELECT * FROM bans 
     WHERE user_id = $1 AND is_deleted = FALSE 
     ORDER BY created_at DESC`, [userId]);
}
/**
 * Issue a mute to a user
 */
async function issueMute(userId, issuedBy, reason, durationMinutes) {
    // Deactivate any existing active mutes for this user
    await (0, db_1.query)(`UPDATE mutes SET is_active = FALSE WHERE user_id = $1 AND is_active = TRUE`, [userId]);
    // Calculate muted_until timestamp
    const mutedUntil = new Date(Date.now() + durationMinutes * 60 * 1000);
    const mute = await (0, db_1.queryOne)(`INSERT INTO mutes (user_id, issued_by_user_id, reason, duration_minutes, muted_until)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING *`, [userId, issuedBy, reason, durationMinutes, mutedUntil]);
    if (!mute) {
        throw new Error(`Failed to issue mute for user_id=${userId}, ` +
            `issued_by=${issuedBy}, duration=${durationMinutes}min, reason="${reason}". ` +
            `Database returned null. Check constraints.`);
    }
    return mute;
}
/**
 * Unmute a user (deactivate active mutes)
 */
async function unmuteUser(userId) {
    const result = await (0, db_1.query)(`UPDATE mutes 
     SET is_active = FALSE 
     WHERE user_id = $1 AND is_active = TRUE`, [userId]);
    return (result.rowCount || 0) > 0;
}
/**
 * Get the active mute for a user
 * Uses SQL-based expiry check to prevent race conditions
 */
async function getUserActiveMute(userId) {
    // Query checks muted_until > NOW() in SQL to avoid race conditions
    // No need for additional JavaScript-based expiry check
    const mute = await (0, db_1.queryOne)(`SELECT * FROM mutes
     WHERE user_id = $1 AND is_active = TRUE AND muted_until > NOW()
     ORDER BY created_at DESC
     LIMIT 1`, [userId]);
    return mute;
}
/**
 * Check if a user is currently muted
 */
async function isUserMuted(userId) {
    const mute = await getUserActiveMute(userId);
    return mute !== null;
}
/**
 * Get all mutes for a user (including expired ones)
 */
async function getUserMutes(userId) {
    return (0, db_1.queryMany)(`SELECT * FROM mutes
     WHERE user_id = $1
     ORDER BY created_at DESC`, [userId]);
}
/**
 * Create a pending warning (interactive warning system)
 */
async function createPendingWarning(warningId, userId) {
    const pending = await (0, db_1.queryOne)(`INSERT INTO pending_warnings (warning_id, user_id)
     VALUES ($1, $2)
     RETURNING *`, [warningId, userId]);
    if (!pending) {
        throw new Error(`Failed to create pending warning for user ${userId}`);
    }
    return pending;
}
/**
 * Get active pending warning for a user
 * Uses SQL-based expiry check to prevent race conditions
 */
async function getUserPendingWarning(userId) {
    return (0, db_1.queryOne)(`SELECT * FROM pending_warnings
     WHERE user_id = $1
       AND status IN ('pending', 'accepted')
       AND (unblock_at IS NULL OR unblock_at > NOW())
     ORDER BY created_at DESC
     LIMIT 1`, [userId]);
}
/**
 * User accepts warning - sets 30-minute block
 */
async function acceptWarning(pendingWarningId) {
    const unblockAt = new Date(Date.now() + 30 * 60 * 1000);
    await (0, db_1.query)(`UPDATE pending_warnings
     SET status = 'accepted', responded_at = NOW(), unblock_at = $1
     WHERE id = $2`, [unblockAt, pendingWarningId]);
}
/**
 * User rejects warning - marks as rejected (caller handles ban)
 */
async function rejectWarning(pendingWarningId) {
    await (0, db_1.query)(`UPDATE pending_warnings
     SET status = 'rejected', responded_at = NOW()
     WHERE id = $1`, [pendingWarningId]);
}
/**
 * Get users whose warning accept timeout has expired
 */
async function getUsersWithExpiredWarningBlock() {
    return (0, db_1.queryMany)(`SELECT * FROM pending_warnings
     WHERE status = 'accepted'
       AND unblock_at IS NOT NULL
       AND unblock_at <= NOW()`, []);
}
/**
 * Clear expired pending warning
 */
async function clearExpiredPendingWarning(pendingWarningId) {
    await (0, db_1.query)(`DELETE FROM pending_warnings WHERE id = $1`, [pendingWarningId]);
}
/**
 * Warn a user (wrapper for issueWarning for dashboard API)
 */
async function warnUser(userId, issuedBy, reason) {
    return issueWarning(userId, issuedBy, reason);
}
/**
 * Mute a user with duration string (e.g., "5m", "2h", "1d")
 */
async function muteUser(userId, issuedBy, reason, duration) {
    const durationMinutes = (0, duration_1.parseDuration)(duration);
    return issueMute(userId, issuedBy, reason, durationMinutes);
}
async function getModerationHistory(userId) {
    // Unified query that fetches all moderation events with moderator alias in one go
    const rows = await (0, db_1.queryMany)(`SELECT type, id, reason, created_at, issued_by_user_id, issued_by_alias FROM (
      SELECT 'warning' AS type, w.id, w.reason, w.created_at, w.issued_by_user_id, u.alias AS issued_by_alias
      FROM warnings w LEFT JOIN users u ON u.id = w.issued_by_user_id
      WHERE w.user_id = $1 AND w.is_deleted = FALSE

      UNION ALL

      SELECT 'kick' AS type, k.id, k.reason, k.created_at, k.issued_by_user_id, u.alias AS issued_by_alias
      FROM kicks k LEFT JOIN users u ON u.id = k.issued_by_user_id
      WHERE k.user_id = $1 AND k.is_deleted = FALSE

      UNION ALL

      SELECT 'ban' AS type, b.id, b.reason, b.created_at, b.issued_by_user_id, u.alias AS issued_by_alias
      FROM bans b LEFT JOIN users u ON u.id = b.issued_by_user_id
      WHERE b.user_id = $1 AND b.is_deleted = FALSE

      UNION ALL

      SELECT 'mute' AS type, m.id, m.reason, m.created_at, m.issued_by_user_id, u.alias AS issued_by_alias
      FROM mutes m LEFT JOIN users u ON u.id = m.issued_by_user_id
      WHERE m.user_id = $1

      UNION ALL

      SELECT pa.status AS type, pa.id, COALESCE(pa.introduction_text, '') AS reason, pa.updated_at AS created_at,
             pa.reviewed_by_admin_id AS issued_by_user_id, u.alias AS issued_by_alias
      FROM pending_approvals pa LEFT JOIN users u ON u.id = pa.reviewed_by_admin_id
      WHERE pa.user_id = $1 AND pa.status IN ('approved', 'rejected')

      UNION ALL

      SELECT h.event_type AS type, h.id,
             COALESCE(h.deletion_reason, '') AS reason,
             h.created_at,
             CASE WHEN h.event_type = 'archived' THEN h.deleted_by_admin_id ELSE h.restored_by_admin_id END AS issued_by_user_id,
             u.alias AS issued_by_alias
      FROM user_archive_history h
      LEFT JOIN users u ON u.id = CASE WHEN h.event_type = 'archived' THEN h.deleted_by_admin_id ELSE h.restored_by_admin_id END
      WHERE h.user_id = $1
    ) combined
    ORDER BY created_at DESC`, [userId]);
    return rows.map((r) => ({
        type: r.type,
        id: r.id,
        reason: r.reason,
        createdAt: new Date(r.created_at),
        issuedByUserId: r.issued_by_user_id,
        issuedByAlias: r.issued_by_alias,
    }));
}
