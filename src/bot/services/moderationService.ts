// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { query, queryOne, queryMany } from "../../db";
import { Warning, Ban, Kick, Mute } from "../../types/database";
import { parseDuration } from "../../utils/duration";
import { logger } from "../../utils/logger";
import { banUser } from "./user/banManagement";
import { deleteUserWithReason } from "./user/userCrud";
import { notifyBanSync } from "./federationService";

/**
 * Issue a warning to a user
 * Automatically bans user for 24 hours if they reach 3 warnings
 */
export async function issueWarning(
  userId: number,
  issuedBy: number | null,
  reason: string,
  messageId?: number
): Promise<{ warning: Warning; autoBanned: boolean }> {
  const warning = await queryOne<Warning>(
    `INSERT INTO warnings (user_id, issued_by_user_id, reason)
     VALUES ($1, $2, $3)
     RETURNING *`,
    [userId, issuedBy, reason]
  );

  if (!warning) {
    throw new Error(
      `Failed to issue warning for user_id=${userId}, ` +
        `issued_by=${issuedBy}, reason="${reason}". ` +
        `Database returned null. Check constraints.`
    );
  }

  // Check if user has reached 3 warnings
  const warningCount = await getActiveWarningsCount(userId);
  let autoBanned = false;

  // Check if this triggers an invitation strike for the inviter (2nd+ warning)
  if (warningCount >= 2) {
    try {
      const { checkAndIssueStrike } = await import("./invitationService");
      const strikeResult = await checkAndIssueStrike(userId, warning.id, warningCount);

      if (strikeResult.strikeIssued) {
        logger.info(
          `Invitation strike issued to inviter ${strikeResult.inviterUserId} ` +
            `for warned user ${userId} (warning #${warningCount})` +
            (strikeResult.inviterBanned ? " - INVITE PRIVILEGES REVOKED" : "")
        );
      }
    } catch (error) {
      // Non-critical - log but don't fail the warning
      logger.error("Failed to check/issue invitation strike", {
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
      const { captureEvidence } = await import("./evidenceService");
      await captureEvidence({ banId: ban.id, messageId });
    }
  }

  return { warning, autoBanned };
}

/**
 * Get active warnings count for user
 */
export async function getActiveWarningsCount(userId: number): Promise<number> {
  const result = await queryOne<{ count: string }>(
    "SELECT COUNT(*) as count FROM warnings WHERE user_id = $1 AND is_deleted = FALSE",
    [userId]
  );
  return parseInt(result?.count || "0");
}

/**
 * Delete (mark as deleted) the last warning for a user
 */
export async function deleteLastWarning(userId: number): Promise<boolean> {
  const result = await query(
    `UPDATE warnings
     SET is_deleted = TRUE
     WHERE id = (
       SELECT id FROM warnings
       WHERE user_id = $1 AND is_deleted = FALSE
       ORDER BY created_at DESC
       LIMIT 1
     )`,
    [userId]
  );

  return (result.rowCount || 0) > 0;
}

/**
 * Delete (mark as deleted) a specific warning by ID
 * Verifies the warning belongs to the given user
 */
export async function deleteWarningById(
  warningId: number,
  userId: number
): Promise<boolean> {
  const result = await query(
    `UPDATE warnings
     SET is_deleted = TRUE
     WHERE id = $1 AND user_id = $2 AND is_deleted = FALSE`,
    [warningId, userId]
  );

  return (result.rowCount || 0) > 0;
}

/**
 * Delete (mark as deleted) all active warnings for a user
 * Returns the number of warnings deleted
 */
export async function deleteAllWarnings(userId: number): Promise<number> {
  const result = await query(
    `UPDATE warnings SET is_deleted = TRUE WHERE user_id = $1 AND is_deleted = FALSE`,
    [userId]
  );

  return result.rowCount || 0;
}

/**
 * Issue a kick to a user
 */
export async function issueKick(
  userId: number,
  issuedBy: number | null,
  reason: string
): Promise<Kick> {
  const kick = await queryOne<Kick>(
    `INSERT INTO kicks (user_id, issued_by_user_id, reason)
     VALUES ($1, $2, $3)
     RETURNING *`,
    [userId, issuedBy, reason]
  );

  if (!kick) {
    throw new Error(
      `Failed to issue kick for user_id=${userId}, ` +
        `issued_by=${issuedBy}, reason="${reason}". ` +
        `Database returned null. Check constraints.`
    );
  }

  return kick;
}

/**
 * Delete (mark as deleted) the last kick for a user
 */
export async function deleteLastKick(userId: number): Promise<boolean> {
  const result = await query(
    `UPDATE kicks 
     SET is_deleted = TRUE 
     WHERE id = (
       SELECT id FROM kicks 
       WHERE user_id = $1 AND is_deleted = FALSE 
       ORDER BY created_at DESC 
       LIMIT 1
     )`,
    [userId]
  );

  return (result.rowCount || 0) > 0;
}

/**
 * Issue a ban to a user
 */
export async function issueBan(
  userId: number,
  issuedBy: number | null,
  reason: string
): Promise<Ban> {
  const ban = await queryOne<Ban>(
    `INSERT INTO bans (user_id, issued_by_user_id, reason)
     VALUES ($1, $2, $3)
     RETURNING *`,
    [userId, issuedBy, reason]
  );

  if (!ban) {
    throw new Error(
      `Failed to issue ban for user_id=${userId}, ` +
        `issued_by=${issuedBy}, reason="${reason}". ` +
        `Database returned null. Check constraints.`
    );
  }

  // Cancel any pending invitation recommendations from this user
  try {
    const { cancelPendingInvitationsForUser } = await import("./invitationService");
    await cancelPendingInvitationsForUser(userId);
  } catch (error) {
    // Non-critical
    logger.error("Failed to cancel pending invitations on ban", { error, userId });
  }

  return ban;
}

/**
 * Execute a permanent ban: sets the ban flag, creates audit record, and archives the user.
 * Use this for ALL permanent bans. Temporary bans use tempBanUser() directly.
 */
export async function executeBan(
  userId: number,
  reason: string,
  issuedBy: number | null
): Promise<Ban> {
  await banUser(userId, reason);
  const ban = await issueBan(userId, issuedBy, reason);
  await deleteUserWithReason(userId, "admin_manual", issuedBy);

  // Federation ban sync (fire-and-forget)
  const user = await queryOne<{ telegram_id: number }>(
    "SELECT telegram_id FROM users WHERE id = $1",
    [userId],
  );
  if (user) {
    notifyBanSync(user.telegram_id, reason, issuedBy ? String(issuedBy) : undefined);
  }

  return ban;
}

/**
 * Delete (mark as deleted) the last ban for a user
 */
export async function deleteLastBan(userId: number): Promise<boolean> {
  const result = await query(
    `UPDATE bans 
     SET is_deleted = TRUE 
     WHERE id = (
       SELECT id FROM bans 
       WHERE user_id = $1 AND is_deleted = FALSE 
       ORDER BY created_at DESC 
       LIMIT 1
     )`,
    [userId]
  );

  return (result.rowCount || 0) > 0;
}

/**
 * Get all warnings for a user
 */
export async function getUserWarnings(userId: number): Promise<Warning[]> {
  return queryMany<Warning>(
    `SELECT * FROM warnings 
     WHERE user_id = $1 AND is_deleted = FALSE 
     ORDER BY created_at DESC`,
    [userId]
  );
}

/**
 * Get all kicks for a user
 */
export async function getUserKicks(userId: number): Promise<Kick[]> {
  return queryMany<Kick>(
    `SELECT * FROM kicks 
     WHERE user_id = $1 AND is_deleted = FALSE 
     ORDER BY created_at DESC`,
    [userId]
  );
}

/**
 * Get all bans for a user
 */
export async function getUserBans(userId: number): Promise<Ban[]> {
  return queryMany<Ban>(
    `SELECT * FROM bans 
     WHERE user_id = $1 AND is_deleted = FALSE 
     ORDER BY created_at DESC`,
    [userId]
  );
}

/**
 * Issue a mute to a user
 */
export async function issueMute(
  userId: number,
  issuedBy: number | null,
  reason: string,
  durationMinutes: number
): Promise<Mute> {
  // Deactivate any existing active mutes for this user
  await query(
    `UPDATE mutes SET is_active = FALSE WHERE user_id = $1 AND is_active = TRUE`,
    [userId]
  );

  // Calculate muted_until timestamp
  const mutedUntil = new Date(Date.now() + durationMinutes * 60 * 1000);

  const mute = await queryOne<Mute>(
    `INSERT INTO mutes (user_id, issued_by_user_id, reason, duration_minutes, muted_until)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING *`,
    [userId, issuedBy, reason, durationMinutes, mutedUntil]
  );

  if (!mute) {
    throw new Error(
      `Failed to issue mute for user_id=${userId}, ` +
        `issued_by=${issuedBy}, duration=${durationMinutes}min, reason="${reason}". ` +
        `Database returned null. Check constraints.`
    );
  }

  return mute;
}

/**
 * Unmute a user (deactivate active mutes)
 */
export async function unmuteUser(userId: number): Promise<boolean> {
  const result = await query(
    `UPDATE mutes 
     SET is_active = FALSE 
     WHERE user_id = $1 AND is_active = TRUE`,
    [userId]
  );

  return (result.rowCount || 0) > 0;
}

/**
 * Get the active mute for a user
 * Uses SQL-based expiry check to prevent race conditions
 */
export async function getUserActiveMute(userId: number): Promise<Mute | null> {
  // Query checks muted_until > NOW() in SQL to avoid race conditions
  // No need for additional JavaScript-based expiry check
  const mute = await queryOne<Mute>(
    `SELECT * FROM mutes
     WHERE user_id = $1 AND is_active = TRUE AND muted_until > NOW()
     ORDER BY created_at DESC
     LIMIT 1`,
    [userId]
  );

  return mute;
}

/**
 * Check if a user is currently muted
 */
export async function isUserMuted(userId: number): Promise<boolean> {
  const mute = await getUserActiveMute(userId);
  return mute !== null;
}

/**
 * Get all mutes for a user (including expired ones)
 */
export async function getUserMutes(userId: number): Promise<Mute[]> {
  return queryMany<Mute>(
    `SELECT * FROM mutes
     WHERE user_id = $1
     ORDER BY created_at DESC`,
    [userId]
  );
}

/**
 * Create a pending warning (interactive warning system)
 */
export async function createPendingWarning(
  warningId: number,
  userId: number
): Promise<any> {
  const pending = await queryOne(
    `INSERT INTO pending_warnings (warning_id, user_id)
     VALUES ($1, $2)
     RETURNING *`,
    [warningId, userId]
  );

  if (!pending) {
    throw new Error(`Failed to create pending warning for user ${userId}`);
  }

  return pending;
}

/**
 * Get active pending warning for a user
 * Uses SQL-based expiry check to prevent race conditions
 */
export async function getUserPendingWarning(userId: number): Promise<any | null> {
  return queryOne(
    `SELECT * FROM pending_warnings
     WHERE user_id = $1
       AND status IN ('pending', 'accepted')
       AND (unblock_at IS NULL OR unblock_at > NOW())
     ORDER BY created_at DESC
     LIMIT 1`,
    [userId]
  );
}

/**
 * User accepts warning - sets 30-minute block
 */
export async function acceptWarning(pendingWarningId: number): Promise<void> {
  const unblockAt = new Date(Date.now() + 30 * 60 * 1000);

  await query(
    `UPDATE pending_warnings
     SET status = 'accepted', responded_at = NOW(), unblock_at = $1
     WHERE id = $2`,
    [unblockAt, pendingWarningId]
  );
}

/**
 * User rejects warning - marks as rejected (caller handles ban)
 */
export async function rejectWarning(pendingWarningId: number): Promise<void> {
  await query(
    `UPDATE pending_warnings
     SET status = 'rejected', responded_at = NOW()
     WHERE id = $1`,
    [pendingWarningId]
  );
}

/**
 * Get users whose warning accept timeout has expired
 */
export async function getUsersWithExpiredWarningBlock(): Promise<any[]> {
  return queryMany(
    `SELECT * FROM pending_warnings
     WHERE status = 'accepted'
       AND unblock_at IS NOT NULL
       AND unblock_at <= NOW()`,
    []
  );
}

/**
 * Clear expired pending warning
 */
export async function clearExpiredPendingWarning(pendingWarningId: number): Promise<void> {
  await query(
    `DELETE FROM pending_warnings WHERE id = $1`,
    [pendingWarningId]
  );
}

/**
 * Warn a user (wrapper for issueWarning for dashboard API)
 */
export async function warnUser(
  userId: number,
  issuedBy: number,
  reason: string
): Promise<{ warning: Warning; autoBanned: boolean }> {
  return issueWarning(userId, issuedBy, reason);
}

/**
 * Mute a user with duration string (e.g., "5m", "2h", "1d")
 */
export async function muteUser(
  userId: number,
  issuedBy: number,
  reason: string,
  duration: string
): Promise<Mute> {
  const durationMinutes = parseDuration(duration);
  return issueMute(userId, issuedBy, reason, durationMinutes);
}

/**
 * Get full moderation history for a user, including approvals, rejections, and archive/restore events.
 * Joins moderator alias for each action.
 */
export interface ModerationHistoryItem {
  type: "warning" | "kick" | "ban" | "mute" | "approved" | "rejected" | "archived" | "restored";
  id: number;
  reason: string;
  createdAt: Date;
  issuedByUserId: number | null;
  issuedByAlias: string | null;
}

export async function getModerationHistory(
  userId: number
): Promise<ModerationHistoryItem[]> {
  // Unified query that fetches all moderation events with moderator alias in one go
  const rows = await queryMany<{
    type: string;
    id: number;
    reason: string;
    created_at: string;
    issued_by_user_id: number | null;
    issued_by_alias: string | null;
  }>(
    `SELECT type, id, reason, created_at, issued_by_user_id, issued_by_alias FROM (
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
    ORDER BY created_at DESC`,
    [userId]
  );

  return rows.map((r) => ({
    type: r.type as ModerationHistoryItem["type"],
    id: r.id,
    reason: r.reason,
    createdAt: new Date(r.created_at),
    issuedByUserId: r.issued_by_user_id,
    issuedByAlias: r.issued_by_alias,
  }));
}
