import { query, queryOne, queryMany } from "../../db";

export interface PendingApproval {
  id: number;
  user_id: number;
  message_ids: string; // JSON array of message IDs
  created_at: Date;
  status: "pending" | "approved" | "rejected";
}

/**
 * Create a pending approval request
 */
export async function createPendingApproval(
  userId: number,
  messageIds: number[]
): Promise<PendingApproval> {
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
