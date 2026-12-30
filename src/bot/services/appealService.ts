// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Ban Appeal Service
 *
 * Phase 4 of the operator-config overhaul. Owns the lifecycle of permanent-ban
 * appeals: eligibility, creation, approval, rejection, and listing for the
 * admin-group inline keyboard and dashboard `AppealsPage`.
 *
 * Surfaces (the bot command, callback handlers, and Express API routes) all
 * call into this single service so the business logic has one home.
 */

import { query, queryOne, queryMany } from "../../db";
import { unbanUser } from "./user/banManagement";
import { auditSystemEvent } from "../../utils/auditLog";

export interface AppealRow {
  id: number;
  user_id: number;
  reason: string;
  status: "pending" | "approved" | "rejected";
  decision_reason: string | null;
  decided_by: number | null;
  created_at: Date;
  decided_at: Date | null;
}

export type EligibilityResult =
  | { allowed: true }
  | {
      allowed: false;
      reason:
        | "not_perm_banned"
        | "already_pending"
        | "cooldown"
        | "feature_disabled";
      cooldownRemainingHours?: number;
    };

/**
 * Determine whether the user is allowed to file a new appeal.
 *
 * Rules:
 *  - User must be permanently banned (`is_banned = true AND banned_until IS NULL`).
 *  - No existing `pending` appeal.
 *  - At least `cooldownHours` must have elapsed since the most recent rejection.
 */
export async function getEligibility(
  userId: number,
  cooldownHours = 24
): Promise<EligibilityResult> {
  const user = await queryOne<{ is_banned: boolean; banned_until: Date | null }>(
    "SELECT is_banned, banned_until FROM users WHERE id = $1",
    [userId]
  );
  if (!user || !user.is_banned || user.banned_until !== null) {
    return { allowed: false, reason: "not_perm_banned" };
  }

  const pending = await queryOne<{ id: number }>(
    "SELECT id FROM ban_appeals WHERE user_id = $1 AND status = 'pending' LIMIT 1",
    [userId]
  );
  if (pending) return { allowed: false, reason: "already_pending" };

  const lastReject = await queryOne<{ decided_at: Date }>(
    "SELECT decided_at FROM ban_appeals WHERE user_id = $1 AND status = 'rejected' ORDER BY decided_at DESC LIMIT 1",
    [userId]
  );
  if (lastReject?.decided_at) {
    const elapsedMs = Date.now() - new Date(lastReject.decided_at).getTime();
    const cooldownMs = cooldownHours * 60 * 60 * 1000;
    if (elapsedMs < cooldownMs) {
      const remaining = Math.ceil((cooldownMs - elapsedMs) / (60 * 60 * 1000));
      return {
        allowed: false,
        reason: "cooldown",
        cooldownRemainingHours: remaining,
      };
    }
  }

  return { allowed: true };
}

export async function createAppeal(
  userId: number,
  reason: string
): Promise<AppealRow> {
  const row = await queryOne<AppealRow>(
    `INSERT INTO ban_appeals (user_id, reason, status)
     VALUES ($1, $2, 'pending')
     RETURNING *`,
    [userId, reason]
  );
  if (!row) throw new Error("Failed to create appeal");
  return row;
}

export async function approve(
  appealId: number,
  decidedByTelegramId: number
): Promise<AppealRow> {
  const row = await queryOne<AppealRow>(
    `UPDATE ban_appeals
       SET status = 'approved', decided_at = NOW(), decided_by = $1
     WHERE id = $2 AND status = 'pending'
     RETURNING *`,
    [decidedByTelegramId, appealId]
  );
  if (!row) throw new Error("Appeal not found or already decided");

  await unbanUser(row.user_id);
  await auditSystemEvent(
    "Ban Appeal Approved",
    `Appeal #${appealId} approved by ${decidedByTelegramId}; user ${row.user_id} unbanned.`
  );
  return row;
}

export async function reject(
  appealId: number,
  decidedByTelegramId: number,
  decisionReason: string
): Promise<AppealRow> {
  const row = await queryOne<AppealRow>(
    `UPDATE ban_appeals
       SET status = 'rejected', decided_at = NOW(), decided_by = $1, decision_reason = $2
     WHERE id = $3 AND status = 'pending'
     RETURNING *`,
    [decidedByTelegramId, decisionReason, appealId]
  );
  if (!row) throw new Error("Appeal not found or already decided");

  await auditSystemEvent(
    "Ban Appeal Rejected",
    `Appeal #${appealId} rejected by ${decidedByTelegramId}: ${decisionReason}`
  );
  return row;
}

export async function listPending(): Promise<AppealRow[]> {
  return queryMany<AppealRow>(
    "SELECT * FROM ban_appeals WHERE status = 'pending' ORDER BY created_at ASC"
  );
}

export async function listDecided(
  options: { limit?: number; offset?: number } = {}
): Promise<AppealRow[]> {
  const { limit = 50, offset = 0 } = options;
  return queryMany<AppealRow>(
    "SELECT * FROM ban_appeals WHERE status IN ('approved', 'rejected') ORDER BY decided_at DESC LIMIT $1 OFFSET $2",
    [limit, offset]
  );
}

export async function findActiveAppeal(
  userId: number
): Promise<AppealRow | null> {
  return queryOne<AppealRow>(
    "SELECT * FROM ban_appeals WHERE user_id = $1 AND status = 'pending' ORDER BY created_at DESC LIMIT 1",
    [userId]
  );
}

export async function getAppealById(
  appealId: number
): Promise<AppealRow | null> {
  return queryOne<AppealRow>("SELECT * FROM ban_appeals WHERE id = $1", [
    appealId,
  ]);
}

// Re-exported for tests so they can clean up rows by user without importing db helpers.
export const _internal = { query };
