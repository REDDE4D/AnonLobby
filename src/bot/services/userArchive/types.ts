// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * User-archive domain types. DeletionReason enumerates why a user row was
 * archived (quota, manual, federation transfer, preban, etc.); the data shapes
 * describe a restored archive record.
 */

export type DeletionReason = 'quota_weekly' | 'quota_initial' | 'incomplete' | 'admin_manual' | 'account_blocked_bot' | 'account_deactivated' | 'bot_migration' | 'federation_transfer' | 'preban' | 'other';

/**
 * Archived user data returned for restoration
 */
export interface ArchivedUserData {
  archiveId: number;
  telegramId: number;
  alias: string | null;
  role: string;
  roleId: number | null;
  reputation: number;
  isWhitelisted: boolean;
  profileBio: string | null;
  customReactions: any;
  archivedAt: Date;
  deletionReason: DeletionReason;
  joinedAt: Date | null;
}

/**
 * Extended archived user data for admin restoration
 */
export interface ArchivedUserDataExtended extends ArchivedUserData {
  originalId: number;
  firstName: string | null;
  lastName: string | null;
  username: string | null;
  languageCode: string | null;
}
