// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { query, queryOne, queryMany, transaction } from "../../db";
import { PendingApproval, ApprovalStatus } from "../../types/database";
import { CreateApprovalEnhancedParams } from "../../types/approvalConfig";
import { getUserById, invalidateRecipientCache } from "./user";
import { unarchiveUser } from "./userArchiveService";

// Re-export for convenience
export type { ApprovalStatus };

/**
 * Create a pending approval request
 *
 * If a pending approval already exists for this user (due to race condition),
 * returns null instead of throwing an error. The unique constraint on the
 * database ensures atomicity.
 */
export async function createPendingApproval(
  userId: number,
  messageIds: number[]
): Promise<PendingApproval | null> {
  try {
    const approval = await queryOne<PendingApproval>(
      `INSERT INTO pending_approvals (user_id, message_ids)
       VALUES ($1, $2)
       RETURNING *`,
      [userId, JSON.stringify(messageIds)]
    );

    if (!approval) {
      throw new Error(
        `Failed to create pending approval for user_id=${userId}, ` +
          `message_count=${messageIds.length}. ` +
          `Database returned null. Check constraints.`
      );
    }

    return approval;
  } catch (error: any) {
    // Check if error is a unique constraint violation (duplicate pending approval)
    // PostgreSQL error code 23505 = unique_violation
    if (error.code === "23505") {
      // Check if it's specifically the unique pending approval constraint
      if (
        error.constraint?.includes("pending") ||
        error.constraint?.includes("idx_pending_approvals_unique_user_pending")
      ) {
        // This is expected during race conditions - another concurrent process
        // already created the approval. Return null to indicate "already exists"
        // Log at debug level to avoid polluting error logs
        const { logger } = await import("../../utils/logger");
        logger.debug(
          `Duplicate pending approval prevented by database constraint for user_id=${userId}`,
          { constraint: error.constraint }
        );
        return null;
      }
    }
    // Re-throw any other errors
    throw error;
  }
}

/**
 * Create a pending approval request with enhanced fields
 *
 * This version accepts additional context including Telegram account details,
 * introduction text, and approval mode. Used by the configurable approval system.
 *
 * If a pending approval already exists for this user (due to race condition),
 * returns null instead of throwing an error.
 *
 * @param params - Enhanced approval parameters
 * @returns Created approval record or null if duplicate
 */
export async function createPendingApprovalEnhanced(
  params: CreateApprovalEnhancedParams
): Promise<PendingApproval | null> {
  try {
    const approval = await queryOne<PendingApproval>(
      `INSERT INTO pending_approvals (
        user_id,
        message_ids,
        approval_mode,
        introduction_text,
        telegram_account_age_days,
        telegram_username,
        telegram_is_premium,
        telegram_language_code
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
      RETURNING *`,
      [
        params.userId,
        JSON.stringify(params.messageIds),
        params.approvalMode,
        params.introductionText || null,
        params.telegramAccountAgeDays || null,
        params.telegramUsername || null,
        params.telegramIsPremium || false,
        params.telegramLanguageCode || null,
      ]
    );

    if (!approval) {
      throw new Error(
        `Failed to create enhanced pending approval for user_id=${params.userId}. ` +
          `Database returned null. Check constraints.`
      );
    }

    return approval;
  } catch (error: any) {
    // Check if error is a unique constraint violation (duplicate pending approval)
    if (error.code === "23505") {
      if (
        error.constraint?.includes("pending") ||
        error.constraint?.includes("idx_pending_approvals_unique_user_pending")
      ) {
        const { logger } = await import("../../utils/logger");
        logger.debug(
          `Duplicate pending approval prevented for user_id=${params.userId}`,
          { constraint: error.constraint }
        );
        return null;
      }
    }
    // Re-throw any other errors
    throw error;
  }
}

/**
 * Update the notification message ID for an approval
 * This is called after sending the approval notification to track the message for cleanup
 */
export async function updateApprovalNotificationMessageId(
  approvalId: number,
  messageId: number
): Promise<void> {
  await query(
    "UPDATE pending_approvals SET notification_message_id = $1 WHERE id = $2",
    [messageId, approvalId]
  );
}

/**
 * Get pending approval by ID
 */
export async function getPendingApproval(
  id: number
): Promise<PendingApproval | null> {
  return queryOne<PendingApproval>(
    "SELECT * FROM pending_approvals WHERE id = $1",
    [id]
  );
}

/**
 * Update approval status with optimistic locking
 * Only updates if the approval is currently pending
 * Returns null if the approval was already processed (race condition protection)
 */
export async function updateApprovalStatus(
  id: number,
  status: "approved" | "rejected",
  reviewedByAdminId?: number | null
): Promise<PendingApproval | null> {
  const approval = await queryOne<PendingApproval>(
    `UPDATE pending_approvals
     SET status = $1, updated_at = NOW(), reviewed_by_admin_id = $3
     WHERE id = $2 AND status = 'pending'
     RETURNING *`,
    [status, id, reviewedByAdminId ?? null]
  );

  // On rejection, free any invite slot the user is holding so it doesn't
  // count toward the inviter's max_uses. Decrements uses_count if the
  // reservation had already been confirmed.
  if (approval && status === "rejected") {
    const { releaseInviteReservation } = await import("./invitationService");
    await releaseInviteReservation(approval.user_id);
  }

  // Returns null if no rows were updated (already processed)
  return approval;
}

/**
 * Get pending approvals for a user
 */
export async function getUserPendingApprovals(
  userId: number
): Promise<PendingApproval[]> {
  return queryMany<PendingApproval>(
    `SELECT * FROM pending_approvals 
     WHERE user_id = $1 AND status = 'pending'
     ORDER BY created_at DESC`,
    [userId]
  );
}

/**
 * Delete pending approval
 */
export async function deletePendingApproval(id: number): Promise<boolean> {
  const result = await query("DELETE FROM pending_approvals WHERE id = $1", [
    id,
  ]);

  return (result.rowCount || 0) > 0;
}

/**
 * Reset a user's onboarding state after their approval is rejected, so that
 * their next /start is treated as a fresh re-application instead of replaying
 * the same submission.
 *
 * Mirrors the cleanup the bot's reject callback flow performs
 * (src/bot/handlers/callbacks/approval/rejectFlow.ts). Without this, the
 * /start handler sees `initial_media_count` still at the requirement and
 * fires `sendApprovalRequest()` with the now-rejected media.
 *
 * Does NOT archive the user, delete admin-side preview media, or create a
 * cooldown removal record — those are bot-side-only concerns that depend on
 * the bot Context. Telegram-side cleanup stays with the callers that have it.
 */
export async function resetUserStateAfterRejection(userId: number): Promise<void> {
  await query(
    `UPDATE users SET initial_media_count = 0, is_approved = FALSE,
     needs_reapproval = TRUE, has_submitted_intro = FALSE,
     intro_submitted_at = NULL, initial_window_expires_at = NULL
     WHERE id = $1`,
    [userId]
  );

  const { softDeleteUserInitialMedia } = await import("./mediaService");
  await softDeleteUserInitialMedia(userId);
}

/**
 * Persist the rejection reason onto the approval row so the dashboard history
 * shows it reliably (instead of joining user_removals by telegram_id).
 * Best-effort: never throws into the caller's critical path.
 */
export async function setApprovalRejectionReason(
  approvalId: number,
  reasonId: number | null,
  reasonText: string | null
): Promise<void> {
  await query(
    `UPDATE pending_approvals
        SET rejection_reason_id = $2, rejection_reason_text = $3
      WHERE id = $1`,
    [approvalId, reasonId, reasonText]
  );
}

/**
 * Reverse a previously-rejected approval: restore the archived user to the lobby
 * and flip the approval back to 'approved'. Blocked if the applicant already came
 * back (no longer archived) or filed a newer application, to avoid inconsistent state.
 * Does NOT re-relay the original media to the lobby.
 */
export async function reverseRejection(
  approvalId: number,
  adminId: number
): Promise<{ ok: boolean; error?: string; alias?: string | null; telegramId?: number }> {
  const approval = await queryOne<any>(
    "SELECT id, user_id, status, created_at FROM pending_approvals WHERE id = $1",
    [approvalId]
  );
  if (!approval) return { ok: false, error: "not_found" };
  if (approval.status !== "rejected") return { ok: false, error: "not_rejected" };

  const user = await getUserById(approval.user_id);
  if (!user) return { ok: false, error: "user_not_found" };
  if (!user.is_archived) return { ok: false, error: "already_active" };

  const newer = await queryOne<{ id: number }>(
    `SELECT id FROM pending_approvals
      WHERE user_id = $1 AND id <> $2 AND created_at > $3 LIMIT 1`,
    [approval.user_id, approvalId, approval.created_at]
  );
  if (newer) return { ok: false, error: "newer_application" };

  const restored = await unarchiveUser(approval.user_id); // default: is_approved = TRUE
  if (!restored) return { ok: false, error: "restore_failed" };

  // Un-soft-delete the user's initial submission so it's visible again
  await query(
    `UPDATE messages SET is_deleted = FALSE, deleted_at = NULL
      WHERE sender_user_id = $1 AND type IN ('photo','video') AND is_deleted = TRUE`,
    [approval.user_id]
  );

  // Flip the approval to approved (rejected -> approved; updateApprovalStatus only
  // transitions from 'pending', so update directly here)
  await query(
    `UPDATE pending_approvals
        SET status = 'approved', updated_at = NOW(), reviewed_by_admin_id = $2
      WHERE id = $1`,
    [approvalId, adminId]
  );

  // Clear any rejection cooldown so a future /start isn't blocked
  await query(
    `UPDATE user_removals SET can_reapply_at = NOW(), acknowledged_at = NOW()
      WHERE telegram_id = $1 AND reason = 'rejected' AND acknowledged_at IS NULL`,
    [user.telegram_id]
  );

  invalidateRecipientCache();
  return { ok: true, alias: restored.alias, telegramId: user.telegram_id };
}

/**
 * Reverse a previously-approved approval: remove the (now active) user from the
 * lobby and flip the approval to 'rejected'. Thin wrapper over the existing
 * removal/reset machinery — overlaps with normal user moderation.
 */
export async function reverseApproval(
  approvalId: number,
  adminId: number,
  reason: string
): Promise<{ ok: boolean; error?: string }> {
  const approval = await queryOne<any>(
    "SELECT id, user_id, status FROM pending_approvals WHERE id = $1",
    [approvalId]
  );
  if (!approval) return { ok: false, error: "not_found" };
  if (approval.status !== "approved") return { ok: false, error: "not_approved" };

  const user = await getUserById(approval.user_id);
  if (!user) return { ok: false, error: "user_not_found" };

  await query(
    `UPDATE pending_approvals
        SET status = 'rejected', updated_at = NOW(), reviewed_by_admin_id = $2,
            rejection_reason_text = $3
      WHERE id = $1`,
    [approvalId, adminId, reason || null]
  );

  await resetUserStateAfterRejection(approval.user_id);
  const { deleteUserWithReason } = await import("./user/userCrud");
  await deleteUserWithReason(approval.user_id, "admin_manual", adminId);

  invalidateRecipientCache();
  return { ok: true };
}

/**
 * Check if user has been rejected
 */
export async function hasBeenRejected(userId: number): Promise<boolean> {
  const result = await queryOne<{ count: string }>(
    `SELECT COUNT(*) as count FROM pending_approvals
     WHERE user_id = $1 AND status = 'rejected'`,
    [userId]
  );

  return parseInt(result?.count || "0") > 0;
}

/**
 * Get all pending approvals
 */
export async function getAllPendingApprovals(): Promise<PendingApproval[]> {
  return queryMany<PendingApproval>(
    `SELECT * FROM pending_approvals
     WHERE status = 'pending'
     ORDER BY created_at ASC`
  );
}

/**
 * Get count of pending approvals
 * More efficient than fetching all approvals when only count is needed
 */
export async function getPendingApprovalCount(): Promise<number> {
  const result = await queryOne<{ count: string }>(
    `SELECT COUNT(*) as count FROM pending_approvals
     WHERE status = 'pending'`
  );
  return parseInt(result?.count || "0", 10);
}

/**
 * Atomically approve a user if lobby capacity allows
 *
 * This function uses a conditional UPDATE that only succeeds if:
 * 1. The user is not already approved
 * 2. The lobby has capacity (active user count < max lobby size)
 *
 * This prevents race conditions where multiple concurrent approvals
 * could exceed the lobby capacity limit.
 *
 * @param userId - The database ID of the user to approve
 * @returns Object with success status and capacity info
 */
export async function approveUserWithCapacityCheck(userId: number): Promise<{
  success: boolean;
  reason?: "already_approved" | "capacity_full";
  activeCount?: number;
  maxLobbySize?: number;
}> {
  const { logger } = await import("../../utils/logger");
  const { default: settingsManager } = await import("../../utils/settingsManager");
  const maxLobbySize = settingsManager.getMaxLobbySize();

  logger.debug(`[APPROVAL] approveUserWithCapacityCheck called for userId=${userId}, maxLobbySize=${maxLobbySize}`);

  // If unlimited (0), just approve directly
  if (maxLobbySize === 0) {
    const result = await query(
      `UPDATE users SET is_approved = TRUE, needs_reapproval = FALSE,
       weekly_period_start = NOW(), weekly_media_count = 0, initial_media_count = 0,
       initial_window_expires_at = NULL
       WHERE id = $1 AND is_approved = FALSE RETURNING id`,
      [userId]
    );

    logger.debug(`[APPROVAL] Unlimited mode UPDATE result: rowCount=${result.rowCount}`);

    if ((result.rowCount || 0) === 0) {
      // Verify why - could be already approved or user doesn't exist
      const verifyUser = await queryOne<{ is_approved: boolean; alias: string | null }>(
        `SELECT is_approved, alias FROM users WHERE id = $1`,
        [userId]
      );

      if (!verifyUser) {
        logger.error(`[APPROVAL] CRITICAL: User ${userId} not found in database!`);
        return { success: false, reason: "capacity_full" }; // Fail safe
      }

      if (verifyUser.is_approved) {
        logger.debug(`[APPROVAL] User ${userId} was already approved`);
        return { success: false, reason: "already_approved" };
      }

      // User exists, not approved, but UPDATE didn't match - this shouldn't happen
      logger.error(`[APPROVAL] UNEXPECTED: User ${userId} exists with is_approved=${verifyUser.is_approved} but UPDATE returned 0 rows`);
      return { success: false, reason: "capacity_full" }; // Fail safe
    }

    // Verify the update actually persisted
    const verifyResult = await queryOne<{ is_approved: boolean }>(
      `SELECT is_approved FROM users WHERE id = $1`,
      [userId]
    );

    if (!verifyResult?.is_approved) {
      logger.error(`[APPROVAL] CRITICAL: UPDATE reported success but is_approved is still FALSE for user ${userId}!`);
      return { success: false, reason: "capacity_full" }; // Fail safe
    }

    logger.info(`[APPROVAL] Successfully set is_approved=TRUE for user ${userId} (unlimited mode)`);
    return { success: true };
  }

  // Get current count before attempting update for logging
  const preCountResult = await queryOne<{ count: string }>(
    `SELECT COUNT(*) as count FROM users
     WHERE is_banned = FALSE AND alias IS NOT NULL AND is_approved = TRUE AND is_archived = FALSE`
  );
  const preCount = parseInt(preCountResult?.count || "0", 10);

  logger.debug(`[APPROVAL] Pre-update count: ${preCount}/${maxLobbySize} approved users`);

  // Use atomic conditional update - only approves if capacity allows
  // The subquery count is evaluated atomically with the update
  // Also clears needs_reapproval and resets weekly quota to give a fresh 7-day period from approval
  const result = await query(
    `UPDATE users
     SET is_approved = TRUE, needs_reapproval = FALSE,
         weekly_period_start = NOW(), weekly_media_count = 0, initial_media_count = 0,
         initial_window_expires_at = NULL
     WHERE id = $1
       AND is_approved = FALSE
       AND (
         SELECT COUNT(*) FROM users
         WHERE is_banned = FALSE AND alias IS NOT NULL AND is_approved = TRUE AND is_archived = FALSE
       ) < $2
     RETURNING id`,
    [userId, maxLobbySize]
  );

  logger.debug(`[APPROVAL] Capacity-checked UPDATE result: rowCount=${result.rowCount}`);

  if ((result.rowCount || 0) > 0) {
    // Verify the update actually persisted
    const verifyResult = await queryOne<{ is_approved: boolean }>(
      `SELECT is_approved FROM users WHERE id = $1`,
      [userId]
    );

    if (!verifyResult?.is_approved) {
      logger.error(`[APPROVAL] CRITICAL: UPDATE reported success but is_approved is still FALSE for user ${userId}!`);
      return { success: false, reason: "capacity_full" }; // Fail safe
    }

    logger.info(`[APPROVAL] Successfully set is_approved=TRUE for user ${userId} (capacity: ${preCount + 1}/${maxLobbySize})`);
    return { success: true };
  }

  // Update failed - determine why
  // Check if user was already approved
  const user = await queryOne<{ is_approved: boolean; alias: string | null }>(
    `SELECT is_approved, alias FROM users WHERE id = $1`,
    [userId]
  );

  if (!user) {
    logger.error(`[APPROVAL] CRITICAL: User ${userId} not found in database during approval!`);
    return { success: false, reason: "capacity_full" }; // Fail safe
  }

  if (user.is_approved) {
    logger.debug(`[APPROVAL] User ${userId} was already approved`);
    return { success: false, reason: "already_approved" };
  }

  // User not approved and update failed = capacity full
  const countResult = await queryOne<{ count: string }>(
    `SELECT COUNT(*) as count FROM users
     WHERE is_banned = FALSE AND alias IS NOT NULL AND is_approved = TRUE AND is_archived = FALSE`
  );
  const activeCount = parseInt(countResult?.count || "0", 10);

  logger.warn(`[APPROVAL] Capacity full: cannot approve user ${userId}. Current: ${activeCount}/${maxLobbySize}`);

  return {
    success: false,
    reason: "capacity_full",
    activeCount,
    maxLobbySize,
  };
}

/**
 * Mark a user as needing re-approval (e.g., after being kicked)
 *
 * This function:
 * 1. Sets the needs_reapproval flag to TRUE
 * 2. Deletes any existing approval records
 * 3. Resets quota tracking fields
 *
 * The user's alias and other data are preserved.
 *
 * @param userId - The database ID of the user to mark for re-approval
 */
export async function markUserForReapproval(userId: number): Promise<void> {
  await transaction(async (client) => {
    // 1. Set needs_reapproval flag, clear approval, and reset quota tracking atomically
    await client.query(
      `UPDATE users
       SET needs_reapproval = TRUE,
           is_approved = FALSE,
           initial_media_count = 0,
           initial_window_expires_at = NULL,
           has_submitted_intro = FALSE,
           intro_submitted_at = NULL
       WHERE id = $1`,
      [userId]
    );

    // 2. Delete existing approval records
    await client.query(
      `DELETE FROM pending_approvals WHERE user_id = $1`,
      [userId]
    );
  });
}

export interface ApprovalHistoryRow {
  id: number;
  userId: number;
  telegramId: number | null;
  alias: string | null;
  status: ApprovalStatus;
  approvalMode: string | null;
  introductionText: string | null;
  mediaCount: number;
  rejectionReasonText: string | null;
  reviewerAlias: string | null;
  isArchived: boolean;
  noteCount: number;
  createdAt: Date;
  updatedAt: Date | null;
}

export interface ApprovalHistoryQuery {
  status?: "approved" | "rejected" | "all";
  search?: string;
  limit: number;
  offset: number;
}

/**
 * List resolved approvals (approved + rejected) for the dashboard history view.
 * Never returns pending approvals. Returns rows plus the total matching count
 * (for pagination). message_ids length is computed in JS to tolerate non-JSON.
 */
export async function getApprovalHistory(
  opts: ApprovalHistoryQuery
): Promise<{ rows: ApprovalHistoryRow[]; total: number }> {
  const statuses =
    opts.status === "approved"
      ? ["approved"]
      : opts.status === "rejected"
      ? ["rejected"]
      : ["approved", "rejected"];

  const params: unknown[] = [statuses];
  let whereSearch = "";
  if (opts.search && opts.search.trim()) {
    params.push(`%${opts.search.trim()}%`);
    whereSearch = ` AND (u.alias ILIKE $${params.length} OR CAST(u.telegram_id AS TEXT) ILIKE $${params.length})`;
  }

  const countRow = await queryOne<{ count: string }>(
    `SELECT COUNT(*) AS count
       FROM pending_approvals pa
       LEFT JOIN users u ON u.id = pa.user_id
      WHERE pa.status = ANY($1::text[])${whereSearch}`,
    params
  );

  const limitIdx = params.length + 1;
  const offsetIdx = params.length + 2;
  params.push(opts.limit, opts.offset);

  const rows = await queryMany<any>(
    `SELECT pa.id, pa.user_id, pa.status, pa.approval_mode, pa.introduction_text,
            pa.message_ids, pa.created_at, pa.updated_at, pa.rejection_reason_text,
            u.alias, u.telegram_id, u.is_archived,
            r.alias AS reviewer_alias,
            (SELECT COUNT(*) FROM approval_review_notes n WHERE n.approval_id = pa.id) AS note_count
       FROM pending_approvals pa
       LEFT JOIN users u ON u.id = pa.user_id
       LEFT JOIN users r ON r.id = pa.reviewed_by_admin_id
      WHERE pa.status = ANY($1::text[])${whereSearch}
      ORDER BY pa.updated_at DESC NULLS LAST, pa.created_at DESC
      LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
    params
  );

  const mapped: ApprovalHistoryRow[] = rows.map((row) => {
    let mediaCount = 0;
    try {
      const ids = JSON.parse(row.message_ids || "[]");
      mediaCount = Array.isArray(ids) ? ids.length : 0;
    } catch {
      mediaCount = 0;
    }
    return {
      id: row.id,
      userId: row.user_id,
      telegramId: row.telegram_id ?? null,
      alias: row.alias ?? null,
      status: row.status,
      approvalMode: row.approval_mode ?? null,
      introductionText: row.introduction_text ?? null,
      mediaCount,
      rejectionReasonText: row.rejection_reason_text ?? null,
      reviewerAlias: row.reviewer_alias ?? null,
      isArchived: !!row.is_archived,
      noteCount: parseInt(row.note_count || "0", 10),
      createdAt: row.created_at,
      updatedAt: row.updated_at ?? null,
    };
  });

  return { rows: mapped, total: parseInt(countRow?.count || "0", 10) };
}
