import { query, queryOne, queryMany } from "../../db";
import { addMinutes } from "../../utils/time";
import { config } from "../../utils/config";
import { User, UserRole } from "../../types/database";

// Re-export for backward compatibility
export type { User, UserRole };

/**
 * Get user by Telegram ID
 * @param telegramId - The Telegram user ID to search for
 * @returns Promise resolving to User object or null if not found
 */
export async function getUserByTelegramId(
  telegramId: number
): Promise<User | null> {
  return queryOne<User>("SELECT * FROM users WHERE telegram_id = $1", [
    telegramId,
  ]);
}

/**
 * Get user by database ID
 * @param id - The internal database ID of the user
 * @returns Promise resolving to User object or null if not found
 */
export async function getUserById(id: number): Promise<User | null> {
  return queryOne<User>("SELECT * FROM users WHERE id = $1", [id]);
}

/**
 * Get user by their alias
 * @param alias - The user's alias to search for (case-sensitive)
 * @returns Promise resolving to User object or null if not found
 */
export async function getUserByAlias(alias: string): Promise<User | null> {
  return queryOne<User>("SELECT * FROM users WHERE alias = $1", [alias]);
}

/**
 * Create a new user or update existing user on reconnect
 *
 * Uses ON CONFLICT to handle race conditions when the same user connects multiple times simultaneously.
 * For the initial admin (configured via INITIAL_ADMIN_TELEGRAM_ID), automatically sets role to 'admin'.
 * On reconnect, updates last_active_at and user profile fields while preserving elevated roles.
 *
 * @param telegramId - The user's Telegram ID
 * @param firstName - Optional first name from Telegram profile
 * @param lastName - Optional last name from Telegram profile
 * @param username - Optional username from Telegram profile
 * @param languageCode - Optional language code from Telegram
 * @returns Promise resolving to the created or updated User object
 * @throws {Error} If user creation/update fails
 */
export async function createUser(
  telegramId: number,
  firstName?: string,
  lastName?: string,
  username?: string,
  languageCode?: string
): Promise<User> {
  const now = new Date();
  const initialWindowExpires = addMinutes(
    now,
    config.initialMediaWindowMinutes
  );

  // Check if this user should be the initial admin
  const isInitialAdmin =
    config.initialAdminTelegramId &&
    telegramId.toString() === config.initialAdminTelegramId;

  const role = isInitialAdmin ? "admin" : "user";

  // Use ON CONFLICT to handle race conditions
  // Role logic: Only upgrade from 'user' to 'admin' for initial admin, never downgrade
  const user = await queryOne<User>(
    `INSERT INTO users (
      telegram_id,
      created_at,
      last_active_at,
      initial_window_expires_at,
      weekly_period_start,
      role,
      first_name,
      last_name,
      username,
      language_code
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
    ON CONFLICT (telegram_id) DO UPDATE
    SET last_active_at = EXCLUDED.last_active_at,
        first_name = EXCLUDED.first_name,
        last_name = EXCLUDED.last_name,
        username = EXCLUDED.username,
        language_code = EXCLUDED.language_code,
        role = CASE
          WHEN users.role IN ('admin', 'mod') THEN users.role
          WHEN EXCLUDED.role = 'admin' THEN 'admin'
          ELSE users.role
        END
    RETURNING *`,
    [
      telegramId,
      now,
      now,
      initialWindowExpires,
      now,
      role,
      firstName || null,
      lastName || null,
      username || null,
      languageCode || null,
    ]
  );

  if (!user) {
    throw new Error("Failed to create user");
  }

  return user;
}

/**
 * Set or update a user's alias
 *
 * When changing an existing alias, updates the alias_changed_at timestamp to track the 7-day cooldown period.
 * For first-time alias setting, only updates the alias and joined_at timestamp.
 *
 * @param userId - The database ID of the user
 * @param alias - The new alias to set (must pass validateAlias checks)
 * @returns Promise resolving to the updated User object
 * @throws {Error} If user is not found
 */
export async function setUserAlias(
  userId: number,
  alias: string
): Promise<User> {
  // First, get the current user to check if they already have an alias
  const currentUser = await getUserById(userId);
  if (!currentUser) {
    throw new Error("User not found");
  }

  const isChangingAlias = currentUser.alias !== null;

  // Update alias and set alias_changed_at timestamp if changing alias
  // Note: Assumes migration 004 has been run (alias_changed_at column exists)
  // Run `npm run migrate` before starting the bot if needed
  const updateQuery = isChangingAlias
    ? `UPDATE users
       SET alias = $1,
           joined_at = COALESCE(joined_at, NOW()),
           alias_changed_at = NOW()
       WHERE id = $2
       RETURNING *`
    : `UPDATE users
       SET alias = $1,
           joined_at = COALESCE(joined_at, NOW())
       WHERE id = $2
       RETURNING *`;

  const user = await queryOne<User>(updateQuery, [alias, userId]);

  if (!user) {
    throw new Error("User not found");
  }

  return user;
}

/**
 * Update user's last active timestamp
 */
export async function updateLastActive(userId: number): Promise<void> {
  await query("UPDATE users SET last_active_at = NOW() WHERE id = $1", [
    userId,
  ]);
}

/**
 * Update user's Telegram information (name, username)
 */
export async function updateTelegramInfo(
  userId: number,
  firstName?: string,
  lastName?: string,
  username?: string,
  languageCode?: string
): Promise<void> {
  await query(
    `UPDATE users
     SET first_name = $2,
         last_name = $3,
         username = $4,
         language_code = $5
     WHERE id = $1`,
    [
      userId,
      firstName || null,
      lastName || null,
      username || null,
      languageCode || null,
    ]
  );
}

/**
 * Update user's last media timestamp
 */
export async function updateLastMediaAt(userId: number): Promise<void> {
  await query("UPDATE users SET last_media_at = NOW() WHERE id = $1", [userId]);
}

/**
 * Ban a user
 */
export async function banUser(userId: number, reason: string): Promise<User> {
  const user = await queryOne<User>(
    `UPDATE users 
     SET is_banned = TRUE, ban_reason = $1 
     WHERE id = $2 
     RETURNING *`,
    [reason, userId]
  );

  if (!user) {
    throw new Error("User not found");
  }

  return user;
}

/**
 * Temporarily ban a user for a specified duration
 * @param userId - User ID to ban
 * @param durationHours - How many hours the ban should last
 * @param reason - Reason for the ban
 */
export async function tempBanUser(
  userId: number,
  durationHours: number,
  reason: string
): Promise<User> {
  const bannedUntil = new Date();
  bannedUntil.setHours(bannedUntil.getHours() + durationHours);

  const user = await queryOne<User>(
    `UPDATE users
     SET is_banned = TRUE, ban_reason = $1, banned_until = $2
     WHERE id = $3
     RETURNING *`,
    [reason, bannedUntil, userId]
  );

  if (!user) {
    throw new Error("User not found");
  }

  return user;
}

/**
 * Unban a user
 */
export async function unbanUser(userId: number): Promise<User> {
  const user = await queryOne<User>(
    `UPDATE users
     SET is_banned = FALSE, ban_reason = NULL, banned_until = NULL
     WHERE id = $1
     RETURNING *`,
    [userId]
  );

  if (!user) {
    throw new Error("User not found");
  }

  return user;
}

/**
 * Check and auto-unban users whose temporary bans have expired
 * Returns array of user IDs that were unbanned
 */
export async function checkAndUnbanExpiredBans(): Promise<number[]> {
  const expiredBans = await queryMany<User>(
    `UPDATE users
     SET is_banned = FALSE, ban_reason = NULL, banned_until = NULL
     WHERE banned_until IS NOT NULL
       AND banned_until < NOW()
       AND is_banned = TRUE
     RETURNING id`,
    []
  );

  return expiredBans.map((user) => user.id);
}

/**
 * Delete a user from the database (permanent)
 * This will cascade delete all related records (messages, blocks, warnings, etc.)
 */
export async function deleteUser(userId: number): Promise<boolean> {
  const result = await query(`DELETE FROM users WHERE id = $1`, [userId]);

  return (result.rowCount ?? 0) > 0;
}

/**
 * Set user role
 */
export async function setUserRole(
  userId: number,
  role: UserRole
): Promise<User> {
  const user = await queryOne<User>(
    `UPDATE users SET role = $1 WHERE id = $2 RETURNING *`,
    [role, userId]
  );

  if (!user) {
    throw new Error("User not found");
  }

  return user;
}

/**
 * Set whitelist status
 */
export async function setWhitelist(
  userId: number,
  isWhitelisted: boolean
): Promise<User> {
  const user = await queryOne<User>(
    `UPDATE users SET is_whitelisted = $1 WHERE id = $2 RETURNING *`,
    [isWhitelisted, userId]
  );

  if (!user) {
    throw new Error("User not found");
  }

  return user;
}

/**
 * Get all active users (not banned, has alias)
 */
export async function getActiveUsers(): Promise<User[]> {
  return queryMany<User>(
    `SELECT * FROM users
     WHERE is_banned = FALSE
     AND alias IS NOT NULL
     ORDER BY last_active_at DESC`
  );
}

/**
 * Get all users who should receive a relayed message from the sender
 *
 * This function implements the core relay filtering logic with optimized SQL joins to avoid N+1 queries.
 *
 * **Exclusion criteria:**
 * - Banned users (is_banned = TRUE)
 * - Users without aliases (alias IS NULL)
 * - The sender themselves
 * - Users who have blocked the sender
 * - Users with pending approval status
 * - Users who were rejected from the lobby
 * - Users still in initial onboarding (unless whitelisted)
 *
 * Results are sorted by last_active_at DESC for optimal relay order.
 *
 * @param senderUserId - The database ID of the user sending the message
 * @returns Promise resolving to array of User objects who should receive the message
 */
export async function getRecipientsForRelay(
  senderUserId: number
): Promise<User[]> {
  const { config } = await import("../../utils/config");

  return queryMany<User>(
    `SELECT u.* FROM users u
     LEFT JOIN blocks b ON (b.blocker_user_id = u.id AND b.blocked_user_id = $1)
     LEFT JOIN pending_approvals pa_pending ON (pa_pending.user_id = u.id AND pa_pending.status = 'pending')
     LEFT JOIN pending_approvals pa_rejected ON (pa_rejected.user_id = u.id AND pa_rejected.status = 'rejected')
     WHERE u.is_banned = FALSE
       AND u.alias IS NOT NULL
       AND u.id != $1
       AND b.id IS NULL
       AND pa_pending.id IS NULL
       AND pa_rejected.id IS NULL
       AND (u.initial_media_count >= $2 OR u.is_whitelisted = TRUE)
     ORDER BY u.last_active_at DESC`,
    [senderUserId, config.initialMediaRequirement]
  );
}

/**
 * Get all users for admin/mod panel
 */
export async function getAllUsers(): Promise<User[]> {
  return queryMany<User>("SELECT * FROM users ORDER BY created_at DESC");
}

/**
 * Check if alias is taken
 */
export async function isAliasTaken(
  alias: string,
  excludeUserId?: number
): Promise<boolean> {
  const result = await queryOne<{ count: string }>(
    `SELECT COUNT(*) as count FROM users 
     WHERE alias = $1 AND ($2::INTEGER IS NULL OR id != $2)`,
    [alias, excludeUserId || null]
  );

  return parseInt(result?.count || "0") > 0;
}

/**
 * Validate alias format and security requirements
 *
 * Checks for:
 * - Length: 3-24 characters
 * - No HTML special characters (XSS prevention)
 * - No colons (used as callback data separator)
 * - No newlines/tabs (security and UX)
 * - No leading/trailing whitespace
 *
 * @param alias - The alias string to validate
 * @returns Object with valid boolean and optional error message
 */
export function validateAlias(alias: string): {
  valid: boolean;
  error?: string;
} {
  if (!alias || alias.length < 3) {
    return { valid: false, error: "Alias must be at least 3 characters long" };
  }

  if (alias.length > 24) {
    return { valid: false, error: "Alias must be at most 24 characters long" };
  }

  // Check for HTML/script characters (security)
  if (/<|>|&|"|'/.test(alias)) {
    return {
      valid: false,
      error: "Alias cannot contain HTML special characters",
    };
  }

  // Disallow colons (used as separators in callback data)
  if (/:/.test(alias)) {
    return {
      valid: false,
      error: "Alias cannot contain colons",
    };
  }

  // Disallow newlines and tabs for security/UX
  if (/[\n\r\t]/.test(alias)) {
    return {
      valid: false,
      error: "Alias cannot contain line breaks or tabs",
    };
  }

  // Disallow leading/trailing whitespace
  if (alias !== alias.trim()) {
    return {
      valid: false,
      error: "Alias cannot start or end with spaces",
    };
  }

  // Note: Emoji and spaces are now allowed!

  // Basic profanity filter (extend as needed)
  const bannedWords = ["admin", "mod", "moderator", "system", "bot"];
  const lowerAlias = alias.toLowerCase();
  for (const word of bannedWords) {
    if (lowerAlias.includes(word)) {
      return { valid: false, error: "This alias is not allowed" };
    }
  }

  return { valid: true };
}

/**
 * Check if user can change alias (7-day cooldown)
 */
export function canChangeAlias(user: User): {
  canChange: boolean;
  reason?: string;
  daysRemaining?: number;
} {
  if (!user.alias_changed_at) {
    // First time setting alias or old user without tracking
    return { canChange: true };
  }

  const now = new Date();
  const lastChanged = new Date(user.alias_changed_at);
  const daysSinceChange =
    (now.getTime() - lastChanged.getTime()) / (1000 * 60 * 60 * 24);
  const cooldownDays = 7;

  if (daysSinceChange < cooldownDays) {
    const daysRemaining = Math.ceil(cooldownDays - daysSinceChange);
    return {
      canChange: false,
      reason: `You can change your alias again in ${daysRemaining} day${
        daysRemaining !== 1 ? "s" : ""
      }`,
      daysRemaining,
    };
  }

  return { canChange: true };
}

/**
 * Get active members for member list (users who can receive messages)
 * These are users who are fully onboarded, not banned, not awaiting approval, and have met quotas
 */
export async function getActiveMembersForList(): Promise<User[]> {
  const { config } = await import("../../utils/config");

  return queryMany<User>(
    `SELECT u.* FROM users u
     LEFT JOIN pending_approvals pa_pending ON (pa_pending.user_id = u.id AND pa_pending.status = 'pending')
     LEFT JOIN pending_approvals pa_rejected ON (pa_rejected.user_id = u.id AND pa_rejected.status = 'rejected')
     WHERE u.is_banned = FALSE
       AND u.alias IS NOT NULL
       AND pa_pending.id IS NULL
       AND pa_rejected.id IS NULL
       AND (u.initial_media_count >= $1 OR u.is_whitelisted = TRUE)
     ORDER BY u.alias ASC`,
    [config.initialMediaRequirement]
  );
}

/**
 * Get inactive members for member list (users who were onboarded but no longer qualify as active)
 * Includes users with pending/rejected approval or who haven't met initial quota (excluding banned)
 */
export async function getInactiveMembersForList(): Promise<User[]> {
  const { config } = await import("../../utils/config");

  return queryMany<User>(
    `SELECT DISTINCT u.* FROM users u
     LEFT JOIN pending_approvals pa_pending ON (pa_pending.user_id = u.id AND pa_pending.status = 'pending')
     LEFT JOIN pending_approvals pa_rejected ON (pa_rejected.user_id = u.id AND pa_rejected.status = 'rejected')
     WHERE u.is_banned = FALSE
       AND u.alias IS NOT NULL
       AND (
         pa_pending.id IS NOT NULL
         OR pa_rejected.id IS NOT NULL
         OR (u.initial_media_count < $1 AND u.is_whitelisted = FALSE)
       )
     ORDER BY u.alias ASC`,
    [config.initialMediaRequirement]
  );
}

/**
 * Get banned members for member list
 */
export async function getBannedMembers(): Promise<User[]> {
  return queryMany<User>(
    `SELECT * FROM users
     WHERE is_banned = TRUE
     ORDER BY alias ASC NULLS LAST`
  );
}

/**
 * Calculate Levenshtein distance between two strings
 * Used for fuzzy matching of aliases
 *
 * Performance optimizations to prevent DoS:
 * - Max string length of 100 characters
 * - Early termination if length difference is too large
 */
function levenshteinDistance(a: string, b: string): number {
  // Prevent DoS by limiting string length
  const MAX_LENGTH = 100;
  if (a.length > MAX_LENGTH || b.length > MAX_LENGTH) {
    return Infinity; // Return max distance for very long strings
  }

  const aLower = a.toLowerCase();
  const bLower = b.toLowerCase();

  // Early termination: if length difference is too large, distance will be large
  const lengthDiff = Math.abs(aLower.length - bLower.length);
  if (lengthDiff > 10) {
    return lengthDiff; // Return length difference as approximate distance
  }

  const matrix: number[][] = [];

  for (let i = 0; i <= bLower.length; i++) {
    matrix[i] = [i];
  }

  for (let j = 0; j <= aLower.length; j++) {
    matrix[0][j] = j;
  }

  for (let i = 1; i <= bLower.length; i++) {
    for (let j = 1; j <= aLower.length; j++) {
      if (bLower.charAt(i - 1) === aLower.charAt(j - 1)) {
        matrix[i][j] = matrix[i - 1][j - 1];
      } else {
        matrix[i][j] = Math.min(
          matrix[i - 1][j - 1] + 1, // substitution
          matrix[i][j - 1] + 1, // insertion
          matrix[i - 1][j] + 1 // deletion
        );
      }
    }
  }

  return matrix[bLower.length][aLower.length];
}

/**
 * Find similar aliases based on string similarity
 * Returns up to maxResults aliases sorted by similarity
 */
export async function findSimilarAliases(
  searchAlias: string,
  maxResults: number = 5
): Promise<string[]> {
  // Get all users with aliases
  const users = await queryMany<User>(
    `SELECT alias FROM users WHERE alias IS NOT NULL`
  );

  if (users.length === 0) {
    return [];
  }

  // Calculate distance for each alias
  const aliasesWithDistance = users
    .map((user) => ({
      alias: user.alias!,
      distance: levenshteinDistance(searchAlias, user.alias!),
    }))
    .filter((item) => {
      // Only include if distance is reasonable (not too far off)
      // Max distance of 3 for short aliases, or 30% of the search term length
      const maxDistance = Math.max(3, Math.ceil(searchAlias.length * 0.3));
      return item.distance > 0 && item.distance <= maxDistance;
    })
    .sort((a, b) => a.distance - b.distance)
    .slice(0, maxResults)
    .map((item) => item.alias);

  return aliasesWithDistance;
}
