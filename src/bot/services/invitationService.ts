// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { query, queryOne, queryMany, queryCount } from "../../db";
import { transaction } from "../../db/transactions";
import { Invitation, InvitationStrike } from "../../types/database";
import { settingsManager } from "../../utils/settingsManager";
import { logger } from "../../utils/logger";
import { LRUCache } from "../../utils/lruCache";
import crypto from "crypto";

// === Invite Session Management ===
// In-memory LRU cache to track invite codes for users going through onboarding
// Same pattern as aliasInputMode in aliasHandler.ts
const inviteSessionCache = new LRUCache<number, string>({
  maxSize: 1000,
  ttlMs: 30 * 60 * 1000, // 30 minutes
});
inviteSessionCache.startAutoCleanup();

/**
 * Store a pending invite code for a user going through onboarding
 */
export function setInviteSession(telegramId: number, inviteCode: string): void {
  inviteSessionCache.set(telegramId, inviteCode);
}

/**
 * Retrieve a pending invite code for a user
 */
export function getInviteSession(telegramId: number): string | undefined {
  return inviteSessionCache.get(telegramId);
}

/**
 * Remove a pending invite code after consumption
 */
export function clearInviteSession(telegramId: number): void {
  inviteSessionCache.delete(telegramId);
}

// === Code Generation ===

/**
 * Generate a unique URL-safe invite code (16 chars)
 */
export function generateInviteCode(): string {
  return crypto.randomBytes(12).toString("base64url").substring(0, 16);
}

// === Invitation CRUD ===

/**
 * Create a pending recommendation (invite request)
 * Validates: user is not invite_banned, hasn't exceeded max_pending_invites
 */
export async function createInvitation(
  recommenderUserId: number,
  reason: string | null
): Promise<{ success: boolean; invitation?: Invitation; error?: string }> {
  // Check if user can invite
  const canInvite = await canUserInvite(recommenderUserId);
  if (!canInvite.canInvite) {
    return { success: false, error: canInvite.reason };
  }

  const inviteCode = generateInviteCode();
  const expiryHours = settingsManager.getInviteLinkExpiryHours();

  try {
    const invitation = await queryOne<Invitation>(
      `INSERT INTO invitations (recommender_user_id, reason, invite_code, status, expires_at)
       VALUES ($1, $2, $3, 'pending_review', NOW() + INTERVAL '1 hour' * $4)
       RETURNING *`,
      [recommenderUserId, reason, inviteCode, expiryHours]
    );

    if (!invitation) {
      return { success: false, error: "Failed to create invitation." };
    }

    logger.info(`Invitation created`, {
      invitationId: invitation.id,
      recommenderUserId,
      inviteCode,
    });

    return { success: true, invitation };
  } catch (error: any) {
    // Handle unique constraint violation on invite_code (extremely unlikely)
    if (error?.code === "23505") {
      logger.warn("Invite code collision, retrying", { inviteCode });
      return createInvitation(recommenderUserId, reason);
    }
    logger.error("Failed to create invitation", { error, recommenderUserId });
    return { success: false, error: "An error occurred creating the invitation." };
  }
}

/**
 * Admin-only direct creation. Creates an already-approved invitation with a
 * configurable usage cap. Bypasses canUserInvite (admins are minting links on
 * behalf of the lobby, not as personal recommendations) and bypasses the
 * pending-invite quota.
 *
 * Caller MUST verify the user is an admin before invoking.
 */
export async function createAdminInvitation(
  adminUserId: number,
  reason: string | null,
  maxUses: number
): Promise<{ success: boolean; invitation?: Invitation; error?: string }> {
  if (!Number.isInteger(maxUses) || maxUses < 1) {
    return { success: false, error: "max_uses must be a positive integer." };
  }

  const inviteCode = generateInviteCode();
  const expiryHours = settingsManager.getInviteLinkExpiryHours();

  try {
    const invitation = await queryOne<Invitation>(
      `INSERT INTO invitations
         (recommender_user_id, reason, invite_code, status, expires_at,
          reviewed_by_user_id, reviewed_at, max_uses)
       VALUES ($1, $2, $3, 'approved',
               NOW() + INTERVAL '1 hour' * $4,
               $1, NOW(), $5)
       RETURNING *`,
      [adminUserId, reason, inviteCode, expiryHours, maxUses]
    );

    if (!invitation) {
      return { success: false, error: "Failed to create invitation." };
    }

    logger.info("Admin invitation created", {
      invitationId: invitation.id,
      adminUserId,
      maxUses,
      inviteCode,
    });

    return { success: true, invitation };
  } catch (error: any) {
    if (error?.code === "23505") {
      logger.warn("Invite code collision, retrying", { inviteCode });
      return createAdminInvitation(adminUserId, reason, maxUses);
    }
    logger.error("Failed to create admin invitation", { error, adminUserId });
    return { success: false, error: "An error occurred creating the invitation." };
  }
}

/**
 * Get invitation by ID
 */
export async function getInvitationById(id: number): Promise<Invitation | null> {
  return queryOne<Invitation>(
    `SELECT * FROM invitations WHERE id = $1`,
    [id]
  );
}

/**
 * Get invitation by invite code
 */
export async function getInvitationByCode(code: string): Promise<Invitation | null> {
  return queryOne<Invitation>(
    `SELECT * FROM invitations WHERE invite_code = $1`,
    [code]
  );
}

/**
 * Get count of active (pending_review + approved/unused) invitations for a user
 */
export async function getUserActiveInvitationCount(userId: number): Promise<number> {
  return queryCount(
    `SELECT COUNT(*) FROM invitations
     WHERE recommender_user_id = $1
       AND status IN ('pending_review', 'approved')`,
    [userId]
  );
}

/**
 * Admin approves a recommendation
 * Uses optimistic locking: only updates if status is still 'pending_review'
 */
export async function approveInvitation(
  invitationId: number,
  reviewerUserId: number
): Promise<Invitation | null> {
  const invitation = await queryOne<Invitation>(
    `UPDATE invitations
     SET status = 'approved',
         reviewed_by_user_id = $2,
         reviewed_at = NOW(),
         updated_at = NOW()
     WHERE id = $1 AND status = 'pending_review'
     RETURNING *`,
    [invitationId, reviewerUserId]
  );

  if (invitation) {
    logger.info(`Invitation approved`, {
      invitationId,
      reviewerUserId,
      inviteCode: invitation.invite_code,
    });
  }

  return invitation;
}

/**
 * Admin rejects a recommendation
 * Uses optimistic locking: only updates if status is still 'pending_review'
 */
export async function rejectInvitation(
  invitationId: number,
  reviewerUserId: number
): Promise<Invitation | null> {
  const invitation = await queryOne<Invitation>(
    `UPDATE invitations
     SET status = 'rejected',
         reviewed_by_user_id = $2,
         reviewed_at = NOW(),
         updated_at = NOW()
     WHERE id = $1 AND status = 'pending_review'
     RETURNING *`,
    [invitationId, reviewerUserId]
  );

  if (invitation) {
    logger.info(`Invitation rejected`, {
      invitationId,
      reviewerUserId,
    });
  }

  return invitation;
}

/**
 * Reserve a slot on an invite code. Called when a user clicks an invite
 * link (before they complete onboarding). The slot is held against the
 * invite's max_uses but does NOT increment uses_count — that only happens
 * on confirmInviteReservation. If the user is rejected before completing,
 * releaseInviteReservation frees the slot. Idempotent for (code, user).
 */
export async function reserveInviteSlot(
  code: string,
  usedByUserId: number
): Promise<{ success: boolean; invitation?: Invitation; error?: string }> {
  let outcome: { success: boolean; invitation?: Invitation; error?: string };

  try {
    outcome = await transaction(async (client) => {
      const sel = await client.query<Invitation>(
        `SELECT * FROM invitations WHERE invite_code = $1 FOR UPDATE`,
        [code]
      );
      const inv = sel.rows[0];

      if (!inv) return { success: false, error: "Invalid invite code." };
      if (inv.status === "rejected" || inv.status === "cancelled") {
        return { success: false, error: "This invite link is no longer valid." };
      }
      if (inv.status === "expired" || new Date(inv.expires_at) < new Date()) {
        return { success: false, error: "This invite link has expired." };
      }
      if (inv.status !== "approved" && inv.status !== "used") {
        return { success: false, error: "This invite link is not approved." };
      }

      // Capacity: count active (non-released) slots — both reserved and
      // confirmed — against max_uses.
      const cap = await client.query<{ active: string }>(
        `SELECT COUNT(*)::text AS active FROM invitation_uses
          WHERE invitation_id = $1 AND released_at IS NULL`,
        [inv.id]
      );
      if (parseInt(cap.rows[0].active, 10) >= inv.max_uses) {
        return { success: false, error: "This invite link has reached its usage limit." };
      }

      // Idempotency: same user re-claiming the same link returns the
      // existing reservation/confirmation rather than erroring out.
      const dup = await client.query<{ id: number; confirmed_at: Date | null; released_at: Date | null }>(
        `SELECT id, confirmed_at, released_at FROM invitation_uses
          WHERE invitation_id = $1 AND used_by_user_id = $2`,
        [inv.id, usedByUserId]
      );
      if (dup.rows.length > 0) {
        const row = dup.rows[0];
        if (row.released_at) {
          return { success: false, error: "Your previous use of this invite link was released and cannot be re-used." };
        }
        // reserved or confirmed — treat as success (no double-insert)
        return { success: true, invitation: inv };
      }

      await client.query(
        `INSERT INTO invitation_uses (invitation_id, used_by_user_id)
         VALUES ($1, $2)`,
        [inv.id, usedByUserId]
      );

      return { success: true, invitation: inv };
    });
  } catch (error: any) {
    logger.error("reserveInviteSlot transaction failed", { error, code, usedByUserId });
    return { success: false, error: "An error occurred reserving the invite slot." };
  }

  if (outcome.success && outcome.invitation) {
    logger.info("Invite slot reserved", {
      invitationId: outcome.invitation.id,
      inviteCode: code,
      usedByUserId,
      maxUses: outcome.invitation.max_uses,
    });
  }

  return outcome;
}

/**
 * Promote a reservation to confirmed. Called when the user has completed
 * onboarding (alias set + initial media quota met). Only this transition
 * increments uses_count and may flip the invitation to status='used'.
 * No-op if the user has no active reservation. Idempotent.
 */
export async function confirmInviteReservation(
  usedByUserId: number
): Promise<{ confirmed: boolean; invitation?: Invitation }> {
  try {
    const result = await transaction(async (client) => {
      // Find this user's active (non-released, non-confirmed) reservation
      const res = await client.query<{ id: number; invitation_id: number }>(
        `SELECT id, invitation_id FROM invitation_uses
          WHERE used_by_user_id = $1
            AND confirmed_at IS NULL
            AND released_at  IS NULL
          ORDER BY used_at DESC
          LIMIT 1
          FOR UPDATE`,
        [usedByUserId]
      );
      if (res.rows.length === 0) {
        return { confirmed: false as const };
      }
      const useRow = res.rows[0];

      await client.query(
        `UPDATE invitation_uses SET confirmed_at = NOW() WHERE id = $1`,
        [useRow.id]
      );

      const upd = await client.query<Invitation>(
        `UPDATE invitations
            SET uses_count       = uses_count + 1,
                used_by_user_id  = COALESCE(used_by_user_id, $2),
                used_at          = COALESCE(used_at, NOW()),
                status           = CASE WHEN uses_count + 1 >= max_uses
                                        THEN 'used' ELSE status END,
                updated_at       = NOW()
          WHERE id = $1
          RETURNING *`,
        [useRow.invitation_id, usedByUserId]
      );

      return { confirmed: true as const, invitation: upd.rows[0] };
    });

    if (result.confirmed && result.invitation) {
      // Outside the txn: link new user to recommender (existing behavior).
      await query(
        `UPDATE users SET invited_by_user_id = $2 WHERE id = $1`,
        [usedByUserId, result.invitation.recommender_user_id]
      );
      logger.info("Invite reservation confirmed", {
        invitationId: result.invitation.id,
        usedByUserId,
        recommenderUserId: result.invitation.recommender_user_id,
        usesCount: result.invitation.uses_count,
        maxUses: result.invitation.max_uses,
        status: result.invitation.status,
      });
    }

    return result;
  } catch (error: any) {
    logger.error("confirmInviteReservation transaction failed", { error, usedByUserId });
    return { confirmed: false };
  }
}

/**
 * Release the user's invite slot, freeing capacity. Handles both lifecycle
 * stages:
 *   - reserved → released: no uses_count change (slot was never counted).
 *   - confirmed → released: decrement uses_count (and reopen invitation
 *     status if it was flipped to 'used' by this reservation).
 * Called when a user is rejected; idempotent (no-op for already-released
 * rows or users without any reservation).
 */
export async function releaseInviteReservation(
  usedByUserId: number
): Promise<{ released: boolean }> {
  try {
    const result = await transaction(async (client) => {
      const sel = await client.query<{
        id: number;
        invitation_id: number;
        confirmed_at: Date | null;
      }>(
        `SELECT id, invitation_id, confirmed_at FROM invitation_uses
          WHERE used_by_user_id = $1 AND released_at IS NULL
          ORDER BY used_at DESC
          FOR UPDATE`,
        [usedByUserId]
      );
      if (sel.rows.length === 0) return { released: false as const };

      let totalReleased = 0;
      let confirmedDecrements = new Map<number, number>();

      for (const row of sel.rows) {
        await client.query(
          `UPDATE invitation_uses SET released_at = NOW() WHERE id = $1`,
          [row.id]
        );
        totalReleased++;
        if (row.confirmed_at) {
          confirmedDecrements.set(
            row.invitation_id,
            (confirmedDecrements.get(row.invitation_id) ?? 0) + 1
          );
        }
      }

      // Decrement uses_count and reopen any invitation whose status was
      // flipped to 'used' by a now-released confirmation.
      for (const [invitationId, dec] of confirmedDecrements) {
        await client.query(
          `UPDATE invitations
              SET uses_count = GREATEST(uses_count - $2, 0),
                  status     = CASE WHEN status = 'used'
                                         AND uses_count - $2 < max_uses
                                         AND expires_at > NOW()
                                    THEN 'approved' ELSE status END,
                  updated_at = NOW()
            WHERE id = $1`,
          [invitationId, dec]
        );
      }

      return { released: true as const, count: totalReleased };
    });

    if (result.released) {
      logger.info("Invite reservation released", {
        usedByUserId,
        count: result.count,
      });
    }
    return { released: result.released };
  } catch (error: any) {
    logger.error("releaseInviteReservation failed", { error, usedByUserId });
    return { released: false };
  }
}

/**
 * Cancel all pending_review invitations for a user (e.g., when they are banned)
 */
export async function cancelPendingInvitationsForUser(userId: number): Promise<number> {
  const result = await query(
    `UPDATE invitations
     SET status = 'cancelled', updated_at = NOW()
     WHERE recommender_user_id = $1 AND status = 'pending_review'`,
    [userId]
  );
  const count = result.rowCount || 0;
  if (count > 0) {
    logger.info(`Cancelled ${count} pending invitations for banned user`, { userId });
  }
  return count;
}

/**
 * Expire all overdue invitations (called by scheduled job)
 */
export async function expireOverdueInvitations(): Promise<number> {
  const result = await query(
    `UPDATE invitations
     SET status = 'expired', updated_at = NOW()
     WHERE status = 'approved'
       AND expires_at <= NOW()`
  );
  return result.rowCount || 0;
}

/**
 * Revoke an approved-unused invitation. Idempotent.
 * Returns the updated row, or null if it was already used/expired/cancelled.
 */
export async function revokeInvitation(
  invitationId: number,
  reviewerUserId: number
): Promise<Invitation | null> {
  const invitation = await queryOne<Invitation>(
    `UPDATE invitations
     SET status = 'cancelled',
         reviewed_by_user_id = $2,
         reviewed_at = NOW(),
         updated_at = NOW()
     WHERE id = $1 AND status = 'approved'
     RETURNING *`,
    [invitationId, reviewerUserId]
  );

  if (invitation) {
    logger.info(`Invitation revoked`, {
      invitationId,
      reviewerUserId,
      inviteCode: invitation.invite_code,
    });
  }

  return invitation;
}

/**
 * Update the admin notification message ID for an invitation
 */
export async function updateInvitationNotificationMessageId(
  invitationId: number,
  messageId: number
): Promise<void> {
  await query(
    `UPDATE invitations SET admin_notification_message_id = $2 WHERE id = $1`,
    [invitationId, messageId]
  );
}

// === Strike System ===

/**
 * Check if a strike should be issued and issue it
 * Only issues a strike if the warned user was invited AND this is their 2nd+ warning
 */
export async function checkAndIssueStrike(
  warnedUserId: number,
  warningId: number,
  warningCount: number
): Promise<{ strikeIssued: boolean; inviterBanned: boolean; inviterUserId?: number }> {
  // Only strike on 2nd+ warning
  if (warningCount < 2) {
    return { strikeIssued: false, inviterBanned: false };
  }

  // Look up the inviter
  const user = await queryOne<{ invited_by_user_id: number | null }>(
    `SELECT invited_by_user_id FROM users WHERE id = $1`,
    [warnedUserId]
  );

  if (!user?.invited_by_user_id) {
    return { strikeIssued: false, inviterBanned: false };
  }

  const inviterUserId = user.invited_by_user_id;

  // Find the invitation that links these users. Joins through invitation_uses
  // so multi-use links match every joiner, not just the first.
  const invitation = await queryOne<Invitation>(
    `SELECT i.*
       FROM invitations i
       JOIN invitation_uses u ON u.invitation_id = i.id
      WHERE i.recommender_user_id = $1
        AND u.used_by_user_id    = $2
      LIMIT 1`,
    [inviterUserId, warnedUserId]
  );

  if (!invitation) {
    logger.warn("Could not find invitation record for strike", {
      inviterUserId,
      warnedUserId,
    });
    return { strikeIssued: false, inviterBanned: false };
  }

  // Insert strike with ON CONFLICT to prevent duplicate strikes for same warning
  const strike = await queryOne<InvitationStrike>(
    `INSERT INTO invitation_strikes (inviter_user_id, invited_user_id, warning_id, invitation_id)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (warning_id) DO NOTHING
     RETURNING *`,
    [inviterUserId, warnedUserId, warningId, invitation.id]
  );

  if (!strike) {
    // Already had a strike for this warning
    return { strikeIssued: false, inviterBanned: false };
  }

  // Count total strikes for the inviter
  const strikeCount = await getStrikeCount(inviterUserId);
  const threshold = settingsManager.getInviteStrikeThreshold();

  let inviterBanned = false;
  if (strikeCount >= threshold) {
    // Ban user from inviting
    await query(
      `UPDATE users SET invite_banned = TRUE WHERE id = $1`,
      [inviterUserId]
    );
    inviterBanned = true;
    logger.warn(`Inviter ${inviterUserId} hit strike threshold (${strikeCount}/${threshold}), invite privileges revoked`);
  }

  logger.info(`Strike issued to inviter`, {
    inviterUserId,
    warnedUserId,
    warningId,
    strikeCount,
    threshold,
    inviterBanned,
  });

  return { strikeIssued: true, inviterBanned, inviterUserId };
}

/**
 * Get strike count for a user
 */
export async function getStrikeCount(userId: number): Promise<number> {
  return queryCount(
    `SELECT COUNT(*) FROM invitation_strikes WHERE inviter_user_id = $1`,
    [userId]
  );
}

/**
 * Get all strikes for a user
 */
export async function getUserStrikes(userId: number): Promise<InvitationStrike[]> {
  return queryMany<InvitationStrike>(
    `SELECT * FROM invitation_strikes
     WHERE inviter_user_id = $1
     ORDER BY created_at DESC`,
    [userId]
  );
}

/**
 * Reset all strikes for a user (admin command)
 * Also resets invite_banned flag
 */
export async function resetStrikes(userId: number): Promise<number> {
  const result = await query(
    `DELETE FROM invitation_strikes WHERE inviter_user_id = $1`,
    [userId]
  );

  await query(
    `UPDATE users SET invite_banned = FALSE WHERE id = $1`,
    [userId]
  );

  const count = result.rowCount || 0;
  logger.info(`Reset ${count} strikes for user ${userId}`);
  return count;
}

/**
 * Check if a user can create invitations
 * Returns canInvite=false with a reason if they cannot
 */
export async function canUserInvite(userId: number): Promise<{
  canInvite: boolean;
  reason?: string;
  currentCount?: number;
  maxAllowed?: number;
  strikeCount?: number;
  strikeThreshold?: number;
}> {
  // Check invite_banned flag
  const user = await queryOne<{ invite_banned: boolean }>(
    `SELECT invite_banned FROM users WHERE id = $1`,
    [userId]
  );

  if (!user) {
    return { canInvite: false, reason: "User not found." };
  }

  const strikeCount = await getStrikeCount(userId);
  const strikeThreshold = settingsManager.getInviteStrikeThreshold();

  if (user.invite_banned) {
    return {
      canInvite: false,
      reason: `You have lost invite privileges due to ${strikeCount} strike(s). Contact an admin for assistance.`,
      strikeCount,
      strikeThreshold,
    };
  }

  // Check pending invitation count
  const currentCount = await getUserActiveInvitationCount(userId);
  const maxAllowed = settingsManager.getMaxPendingInvites();

  if (currentCount >= maxAllowed) {
    return {
      canInvite: false,
      reason: `You have reached the maximum number of pending invitations (${currentCount}/${maxAllowed}). Wait for existing invitations to be used or expire.`,
      currentCount,
      maxAllowed,
      strikeCount,
      strikeThreshold,
    };
  }

  return {
    canInvite: true,
    currentCount,
    maxAllowed,
    strikeCount,
    strikeThreshold,
  };
}

// === Query Helpers ===

/**
 * Get invitation that was used to invite a specific user
 */
export async function getInvitationForUser(userId: number): Promise<Invitation | null> {
  return queryOne<Invitation>(
    `SELECT * FROM invitations
     WHERE used_by_user_id = $1 AND status = 'used'
     LIMIT 1`,
    [userId]
  );
}

/**
 * Get all users invited by a specific user (with aliases)
 */
export async function getUsersInvitedBy(
  inviterUserId: number
): Promise<Array<{ user_id: number; alias: string | null; created_at: Date }>> {
  return queryMany<{ user_id: number; alias: string | null; created_at: Date }>(
    `SELECT u.id AS user_id, u.alias, i.used_at AS created_at
     FROM invitations i
     JOIN users u ON u.id = i.used_by_user_id
     WHERE i.recommender_user_id = $1 AND i.status = 'used'
     ORDER BY i.used_at DESC`,
    [inviterUserId]
  );
}

/**
 * Get count of users invited by a specific user
 */
export async function getInvitedUserCount(inviterUserId: number): Promise<number> {
  return queryCount(
    `SELECT COUNT(*) FROM invitations
     WHERE recommender_user_id = $1 AND status = 'used'`,
    [inviterUserId]
  );
}

/**
 * Get all pending review invitations (for admin queue)
 */
export async function getAllPendingReviewInvitations(): Promise<Invitation[]> {
  return queryMany<Invitation>(
    `SELECT * FROM invitations
     WHERE status = 'pending_review'
     ORDER BY created_at ASC`
  );
}
