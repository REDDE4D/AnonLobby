import { queryOne, queryMany } from "../../db";

export type FlagStatus = "open" | "reviewing" | "resolved" | "dismissed";

export interface Flag {
  id: number;
  flagged_by_user_id: number;
  message_id: number;
  reason: string | null;
  created_at: Date;
  status: FlagStatus;
}

/**
 * Create a flag for a message
 */
export async function createFlag(
  flaggedByUserId: number,
  messageId: number,
  reason?: string
): Promise<Flag> {
  const flag = await queryOne<Flag>(
    `INSERT INTO flags (flagged_by_user_id, message_id, reason)
     VALUES ($1, $2, $3)
     RETURNING *`,
    [flaggedByUserId, messageId, reason || null]
  );

  if (!flag) {
    throw new Error(
      `Failed to create flag for message_id=${messageId}, ` +
        `flagged_by=${flaggedByUserId}, reason="${reason}". ` +
        `Database returned null. Check constraints.`
    );
  }

  return flag;
}

/**
 * Get flag by ID
 */
export async function getFlagById(flagId: number): Promise<Flag | null> {
  return queryOne<Flag>("SELECT * FROM flags WHERE id = $1", [flagId]);
}

/**
 * Update flag status
 */
export async function updateFlagStatus(
  flagId: number,
  status: FlagStatus
): Promise<Flag> {
  const flag = await queryOne<Flag>(
    `UPDATE flags SET status = $1 WHERE id = $2 RETURNING *`,
    [status, flagId]
  );

  if (!flag) {
    throw new Error("Flag not found");
  }

  return flag;
}

/**
 * Get all open flags
 */
export async function getOpenFlags(): Promise<Flag[]> {
  return queryMany<Flag>(
    `SELECT * FROM flags 
     WHERE status = 'open' 
     ORDER BY created_at DESC`
  );
}

/**
 * Get flags for a specific message
 */
export async function getFlagsForMessage(messageId: number): Promise<Flag[]> {
  return queryMany<Flag>(
    `SELECT * FROM flags 
     WHERE message_id = $1 
     ORDER BY created_at DESC`,
    [messageId]
  );
}

/**
 * Get flags by a specific user
 */
export async function getFlagsByUser(userId: number): Promise<Flag[]> {
  return queryMany<Flag>(
    `SELECT * FROM flags 
     WHERE flagged_by_user_id = $1 
     ORDER BY created_at DESC`,
    [userId]
  );
}

/**
 * Check if user has already flagged a message
 */
export async function hasUserFlaggedMessage(
  userId: number,
  messageId: number
): Promise<boolean> {
  const result = await queryOne<{ count: string }>(
    `SELECT COUNT(*) as count FROM flags 
     WHERE flagged_by_user_id = $1 AND message_id = $2`,
    [userId, messageId]
  );

  return parseInt(result?.count || "0") > 0;
}
