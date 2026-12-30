// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Reason predicates — classify a DeletionReason for restore/reapproval/ban
 * eligibility. Pure, no I/O.
 */

import { DeletionReason } from "./types";

/**
 * Check if a user should be restored from archive
 * Returns true for restorable deletion reasons (incomplete onboarding only)
 * Returns false for quota failures (require re-approval) and admin actions
 *
 * Note: Quota failures used to be restorable, but now require re-approval
 * with cooldown period. See removalService.ts for the new flow.
 *
 * @param reason - The deletion reason from the archived record
 */
export function isRestorableReason(reason: DeletionReason): boolean {
  // Incomplete users (never finished onboarding) and bot migration users are auto-restored.
  // Bot migration users get full restoration (alias, reputation, role, whitelist, bio, etc.)
  // with is_approved = TRUE, no cooldown, and no acknowledgment needed.
  // Quota failures require re-approval through the standard flow (see isReapprovableReason)
  const restorableReasons: DeletionReason[] = ['incomplete', 'bot_migration', 'federation_transfer'];
  return restorableReasons.includes(reason);
}

/**
 * Check if a deletion reason allows re-approval (restore with needs_reapproval flag)
 * These users get their alias and reputation restored but must go through the
 * re-approval process before they can rejoin the lobby.
 *
 * @param reason - The deletion reason from the archived record
 */
export function isReapprovableReason(reason: DeletionReason): boolean {
  const reapprovableReasons: DeletionReason[] = ['quota_weekly', 'quota_initial'];
  return reapprovableReasons.includes(reason);
}

/**
 * Deletion reasons that represent a ban-style archive (admin or automated
 * abuse-related removal) and are therefore restorable via /unban.
 *
 * Excludes 'preban' (handled by markArchiveAsRestored directly), 'incomplete'
 * / 'quota_*' (re-onboarding flow), and 'bot_migration' / 'federation_transfer'
 * (federation moves, not bans).
 */
const BAN_ARCHIVE_REASONS: DeletionReason[] = [
  'admin_manual',
  'account_blocked_bot',
  'account_deactivated',
  'other',
];

export function isBanArchiveReason(reason: DeletionReason): boolean {
  return BAN_ARCHIVE_REASONS.includes(reason);
}
