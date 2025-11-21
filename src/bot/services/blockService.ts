import { query, queryOne, queryMany } from "../../db";

export interface Block {
  id: number;
  blocker_user_id: number;
  blocked_user_id: number;
  created_at: Date;
}

/**
 * Block a user
 */
export async function blockUser(
  blockerUserId: number,
  blockedUserId: number
): Promise<Block> {
  // Check if already blocked
  const existing = await queryOne<Block>(
    `SELECT * FROM blocks 
     WHERE blocker_user_id = $1 AND blocked_user_id = $2`,
    [blockerUserId, blockedUserId]
  );

  if (existing) {
    return existing;
  }

  const block = await queryOne<Block>(
    `INSERT INTO blocks (blocker_user_id, blocked_user_id)
     VALUES ($1, $2)
     RETURNING *`,
    [blockerUserId, blockedUserId]
  );

  if (!block) {
    throw new Error(
      `Failed to create block: blocker_user_id=${blockerUserId}, ` +
        `blocked_user_id=${blockedUserId}. ` +
        `Database returned null. Check constraints.`
    );
  }

  return block;
}

/**
 * Unblock a user
 */
export async function unblockUser(
  blockerUserId: number,
  blockedUserId: number
): Promise<boolean> {
  const result = await query(
    `DELETE FROM blocks 
     WHERE blocker_user_id = $1 AND blocked_user_id = $2`,
    [blockerUserId, blockedUserId]
  );

  return (result.rowCount || 0) > 0;
}

/**
 * Check if user A has blocked user B
 */
export async function isBlocked(
  blockerUserId: number,
  blockedUserId: number
): Promise<boolean> {
  const result = await queryOne<{ count: string }>(
    `SELECT COUNT(*) as count FROM blocks 
     WHERE blocker_user_id = $1 AND blocked_user_id = $2`,
    [blockerUserId, blockedUserId]
  );

  return parseInt(result?.count || "0") > 0;
}

/**
 * Get all users blocked by a user
 */
export async function getBlockedUsers(
  blockerUserId: number
): Promise<number[]> {
  const blocks = await queryMany<Block>(
    "SELECT * FROM blocks WHERE blocker_user_id = $1",
    [blockerUserId]
  );

  return blocks.map((b) => b.blocked_user_id);
}

/**
 * Get all users who have blocked a user
 */
export async function getUsersWhoBlocked(
  blockedUserId: number
): Promise<number[]> {
  const blocks = await queryMany<Block>(
    "SELECT * FROM blocks WHERE blocked_user_id = $1",
    [blockedUserId]
  );

  return blocks.map((b) => b.blocker_user_id);
}

/**
 * Toggle block status
 */
export async function toggleBlock(
  blockerUserId: number,
  blockedUserId: number
): Promise<boolean> {
  const blocked = await isBlocked(blockerUserId, blockedUserId);

  if (blocked) {
    await unblockUser(blockerUserId, blockedUserId);
    return false;
  } else {
    await blockUser(blockerUserId, blockedUserId);
    return true;
  }
}
