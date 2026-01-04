import { query, queryOne, queryMany } from "../../db";
import { PendingApproval, ApprovalStatus } from "../../types/database";
import { CreateApprovalEnhancedParams } from "../../types/approvalConfig";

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
  status: "approved" | "rejected"
): Promise<PendingApproval | null> {
  const approval = await queryOne<PendingApproval>(
    `UPDATE pending_approvals
     SET status = $1, updated_at = NOW()
     WHERE id = $2 AND status = 'pending'
     RETURNING *`,
    [status, id]
  );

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
  // 1. Set needs_reapproval flag
  await query(
    `UPDATE users SET needs_reapproval = TRUE WHERE id = $1`,
    [userId]
  );

  // 2. Delete existing approval records
  await query(
    `DELETE FROM pending_approvals WHERE user_id = $1`,
    [userId]
  );

  // 3. Reset quota tracking
  await query(
    `UPDATE users
     SET initial_media_count = 0,
         initial_window_expires_at = NULL,
         has_submitted_intro = FALSE,
         intro_submitted_at = NULL
     WHERE id = $1`,
    [userId]
  );
}
