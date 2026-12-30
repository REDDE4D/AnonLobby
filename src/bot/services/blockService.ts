// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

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
 * Toggle block status - atomic operation in a single query
 * Returns true if user is now blocked, false if user is now unblocked
 *
 * Uses a CTE that either deletes the existing block or inserts a new one,
 * and returns the final state in a single round-trip to the database.
 */
export async function toggleBlock(
  blockerUserId: number,
  blockedUserId: number
): Promise<boolean> {
  // Atomic toggle using a CTE:
  // 1. Try to delete existing block
  // 2. If nothing was deleted, insert new block
  // 3. Return whether we inserted (blocked) or deleted (unblocked)
  const result = await queryOne<{ is_blocked: boolean }>(
    `WITH deleted AS (
       DELETE FROM blocks
       WHERE blocker_user_id = $1 AND blocked_user_id = $2
       RETURNING 1
     ),
     inserted AS (
       INSERT INTO blocks (blocker_user_id, blocked_user_id, created_at)
       SELECT $1, $2, NOW()
       WHERE NOT EXISTS (SELECT 1 FROM deleted)
       RETURNING 1
     )
     SELECT EXISTS (SELECT 1 FROM inserted) AS is_blocked`,
    [blockerUserId, blockedUserId]
  );

  return result?.is_blocked ?? false;
}
