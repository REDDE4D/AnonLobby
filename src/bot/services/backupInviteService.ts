// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { query, queryOne, queryCount } from "../../db";
import * as dynamicSettings from '../../utils/dynamicSettings';
import { Api } from "grammy";

/**
 * Backup Invite Service
 *
 * Manages one-time backup group invites for users reaching configured reputation threshold.
 * Provides functions to check eligibility, generate invite links, and track sent invites.
 */

/**
 * Check if user should receive backup invite
 * Returns true if user hasn't received invite yet (backup_invite_sent_at IS NULL)
 *
 * @param userId - Database ID of the user
 * @returns Promise resolving to true if user should receive invite, false otherwise
 */
export async function shouldSendBackupInvite(userId: number): Promise<boolean> {
  const result = await queryOne<{ backup_invite_sent_at: Date | null }>(
    `SELECT backup_invite_sent_at FROM users WHERE id = $1`,
    [userId]
  );

  return result?.backup_invite_sent_at === null;
}

/**
 * Mark user as having received backup invite (idempotent)
 * Uses WHERE backup_invite_sent_at IS NULL to prevent race conditions
 *
 * @param userId - Database ID of the user
 * @returns Promise resolving when update completes
 */
export async function markBackupInviteSent(userId: number): Promise<void> {
  await query(
    `UPDATE users
     SET backup_invite_sent_at = NOW()
     WHERE id = $1 AND backup_invite_sent_at IS NULL`,
    [userId]
  );
}

/**
 * Generate single-use invite link with 24h expiry
 * Uses Telegram's createChatInviteLink with member_limit=1 for one-time use
 *
 * @param telegram - Telegram bot instance
 * @returns Promise resolving to invite link URL
 * @throws Error if BACKUP_GROUP_CHAT_ID not configured
 */
export async function generateBackupInviteLink(telegram: Api): Promise<string> {
  const backupGroupChatId = dynamicSettings.getBackupGroupChatId();
  if (!backupGroupChatId) {
    throw new Error("BACKUP_GROUP_CHAT_ID not configured");
  }

  const expireDate = Math.floor(Date.now() / 1000) + (24 * 60 * 60); // 24 hours

  const invite = await telegram.createChatInviteLink(
    backupGroupChatId,
    {
      member_limit: 1,  // Single use
      expire_date: expireDate,
    }
  );

  return invite.invite_link;
}

/**
 * Get count of users who have received backup invites
 * Used for stats and monitoring
 *
 * @returns Promise resolving to count of users with backup_invite_sent_at set
 */
export async function getBackupInviteCount(): Promise<number> {
  return queryCount(
    `SELECT COUNT(*) as count FROM users WHERE backup_invite_sent_at IS NOT NULL`,
    []
  );
}
