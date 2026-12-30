// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Find (read) — locate archived user records by telegram id, alias, username,
 * or active preban status.
 */

import { queryOne } from "../../../db";
import { logger } from "../../../utils/logger";
import { ArchivedUserDataExtended, DeletionReason } from "./types";

/**
 * Find the most recent archived record for a Telegram user
 * Used when a user returns to check if they should be restored
 *
 * @param telegramId - The user's Telegram ID
 * @returns Promise resolving to archived user data or null if not found
 */
export async function findArchivedUser(telegramId: number): Promise<ArchivedUserDataExtended | null> {
  try {
    const archived = await queryOne<{
      archive_id: number;
      id: number;
      telegram_id: number;
      alias: string | null;
      role: string;
      role_id: number | null;
      reputation: number;
      is_whitelisted: boolean;
      profile_bio: string | null;
      custom_reactions: any;
      archived_at: Date;
      deletion_reason: DeletionReason;
      joined_at: Date | null;
      first_name: string | null;
      last_name: string | null;
      username: string | null;
      language_code: string | null;
    }>(
      `SELECT archive_id, id, telegram_id, alias, role, role_id, reputation, is_whitelisted,
              profile_bio, custom_reactions, archived_at, deletion_reason, joined_at,
              first_name, last_name, username, language_code
       FROM archived_users
       WHERE telegram_id = $1`,
      [telegramId]
    );

    if (!archived) {
      return null;
    }

    return {
      archiveId: archived.archive_id,
      originalId: archived.id,
      telegramId: archived.telegram_id,
      alias: archived.alias,
      role: archived.role,
      roleId: archived.role_id,
      reputation: archived.reputation,
      isWhitelisted: archived.is_whitelisted,
      profileBio: archived.profile_bio,
      customReactions: archived.custom_reactions,
      archivedAt: archived.archived_at,
      deletionReason: archived.deletion_reason,
      joinedAt: archived.joined_at,
      firstName: archived.first_name,
      lastName: archived.last_name,
      username: archived.username,
      languageCode: archived.language_code,
    };
  } catch (error) {
    logger.error(`Failed to find archived user for telegram_id ${telegramId}`, { error });
    return null;
  }
}

/**
 * Find an active preban record for a Telegram user
 * Used in auth middleware to block prebanned users from joining
 *
 * @param telegramId - The user's Telegram ID
 * @returns Promise resolving to the preban archive record or null
 */
export async function findActivePreban(telegramId: number): Promise<{
  archiveId: number;
  banReason: string | null;
  bannedUntil: Date | null;
  archivedAt: Date;
} | null> {
  try {
    const preban = await queryOne<{
      archive_id: number;
      ban_reason: string | null;
      banned_until: Date | null;
      archived_at: Date;
    }>(
      `SELECT archive_id, ban_reason, banned_until, archived_at
       FROM archived_users
       WHERE telegram_id = $1
       AND deletion_reason = 'preban'
       AND is_banned = TRUE`,
      [telegramId]
    );

    if (!preban) {
      return null;
    }

    return {
      archiveId: preban.archive_id,
      banReason: preban.ban_reason,
      bannedUntil: preban.banned_until,
      archivedAt: preban.archived_at,
    };
  } catch (error) {
    logger.error(`Failed to find active preban for telegram_id ${telegramId}`, { error });
    return null;
  }
}

/**
 * Find the most recent archived record for a user by alias
 * Used by admins to manually restore archived users
 *
 * @param alias - The user's alias to search for
 * @returns Promise resolving to archived user data or null if not found
 */
export async function findArchivedUserByAlias(alias: string): Promise<ArchivedUserDataExtended | null> {
  try {
    const archived = await queryOne<{
      archive_id: number;
      id: number;
      telegram_id: number;
      alias: string | null;
      role: string;
      role_id: number | null;
      reputation: number;
      is_whitelisted: boolean;
      profile_bio: string | null;
      custom_reactions: any;
      archived_at: Date;
      deletion_reason: DeletionReason;
      joined_at: Date | null;
      first_name: string | null;
      last_name: string | null;
      username: string | null;
      language_code: string | null;
    }>(
      `SELECT archive_id, id, telegram_id, alias, role, role_id, reputation, is_whitelisted,
              profile_bio, custom_reactions, archived_at, deletion_reason, joined_at,
              first_name, last_name, username, language_code
       FROM archived_users
       WHERE alias = $1`,
      [alias]
    );

    if (!archived) {
      return null;
    }

    return {
      archiveId: archived.archive_id,
      originalId: archived.id,
      telegramId: archived.telegram_id,
      alias: archived.alias,
      role: archived.role,
      roleId: archived.role_id,
      reputation: archived.reputation,
      isWhitelisted: archived.is_whitelisted,
      profileBio: archived.profile_bio,
      customReactions: archived.custom_reactions,
      archivedAt: archived.archived_at,
      deletionReason: archived.deletion_reason,
      joinedAt: archived.joined_at,
      firstName: archived.first_name,
      lastName: archived.last_name,
      username: archived.username,
      languageCode: archived.language_code,
    };
  } catch (error) {
    logger.error(`Failed to find archived user by alias ${alias}`, { error });
    return null;
  }
}

/**
 * Find the most recent archived record for a user by Telegram username (case-insensitive).
 * Used by /unban to locate users archived via executeBan, where the active
 * users-table lookup misses them because of the is_archived=FALSE filter.
 */
export async function findArchivedUserByUsername(
  username: string
): Promise<ArchivedUserDataExtended | null> {
  try {
    const archived = await queryOne<{
      archive_id: number;
      id: number;
      telegram_id: number;
      alias: string | null;
      role: string;
      role_id: number | null;
      reputation: number;
      is_whitelisted: boolean;
      profile_bio: string | null;
      custom_reactions: any;
      archived_at: Date;
      deletion_reason: DeletionReason;
      joined_at: Date | null;
      first_name: string | null;
      last_name: string | null;
      username: string | null;
      language_code: string | null;
    }>(
      `SELECT archive_id, id, telegram_id, alias, role, role_id, reputation, is_whitelisted,
              profile_bio, custom_reactions, archived_at, deletion_reason, joined_at,
              first_name, last_name, username, language_code
       FROM archived_users
       WHERE LOWER(username) = LOWER($1)
       ORDER BY archived_at DESC
       LIMIT 1`,
      [username]
    );

    if (!archived) {
      return null;
    }

    return {
      archiveId: archived.archive_id,
      originalId: archived.id,
      telegramId: archived.telegram_id,
      alias: archived.alias,
      role: archived.role,
      roleId: archived.role_id,
      reputation: archived.reputation,
      isWhitelisted: archived.is_whitelisted,
      profileBio: archived.profile_bio,
      customReactions: archived.custom_reactions,
      archivedAt: archived.archived_at,
      deletionReason: archived.deletion_reason,
      joinedAt: archived.joined_at,
      firstName: archived.first_name,
      lastName: archived.last_name,
      username: archived.username,
      languageCode: archived.language_code,
    };
  } catch (error) {
    logger.error(`Failed to find archived user by username ${username}`, { error });
    return null;
  }
}
