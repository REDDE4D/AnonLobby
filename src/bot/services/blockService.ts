import { query, queryOne, queryMany, queryCount } from "../../db";
import { Block } from "../../types/database";

/**
 * Block a user
 * Uses INSERT...ON CONFLICT to prevent race conditions
 */
export async function blockUser(
  blockerUserId: number,
  blockedUserId: number
): Promise<Block> {
  // Use INSERT...ON CONFLICT to atomically create or return existing block
  // This prevents race conditions from concurrent block attempts
  const block = await queryOne<Block>(
    `INSERT INTO blocks (blocker_user_id, blocked_user_id, created_at)
     VALUES ($1, $2, NOW())
     ON CONFLICT (blocker_user_id, blocked_user_id)
     DO UPDATE SET created_at = blocks.created_at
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
  const count = await queryCount(
    `SELECT COUNT(*) as count FROM blocks
     WHERE blocker_user_id = $1 AND blocked_user_id = $2`,
    [blockerUserId, blockedUserId]
  );

  return count > 0;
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
