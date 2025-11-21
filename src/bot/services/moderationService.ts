import { query, queryOne, queryMany } from "../../db";
import { tempBanUser } from "./user";

export interface Warning {
  id: number;
  user_id: number;
  issued_by_user_id: number | null;
  reason: string;
  created_at: Date;
  is_deleted: boolean;
}

export interface Ban {
  id: number;
  user_id: number;
  issued_by_user_id: number | null;
  reason: string;
  created_at: Date;
  is_deleted: boolean;
}

export interface Kick {
  id: number;
  user_id: number;
  issued_by_user_id: number | null;
  reason: string;
  created_at: Date;
  is_deleted: boolean;
}

export interface Mute {
  id: number;
  user_id: number;
  issued_by_user_id: number | null;
  reason: string;
  duration_minutes: number;
  muted_until: Date;
  created_at: Date;
  is_active: boolean;
}

/**
 * Issue a warning to a user
 * Automatically bans user for 24 hours if they reach 3 warnings
 */
export async function issueWarning(
  userId: number,
  issuedBy: number | null,
  reason: string
): Promise<{ warning: Warning; autoBanned: boolean }> {
  const warning = await queryOne<Warning>(
    `INSERT INTO warnings (user_id, issued_by_user_id, reason)
     VALUES ($1, $2, $3)
     RETURNING *`,
    [userId, issuedBy, reason]
  );

  if (!warning) {
    throw new Error(
      `Failed to issue warning for user_id=${userId}, ` +
        `issued_by=${issuedBy}, reason="${reason}". ` +
        `Database returned null. Check constraints.`
    );
  }

  // Check if user has reached 3 warnings
  const warningCount = await getActiveWarningsCount(userId);
  let autoBanned = false;

  if (warningCount >= 3) {
    // Auto-ban user for 24 hours for accumulating 3 warnings
    const banReason = "Automatic 24h ban: 3 warnings accumulated";
    await issueBan(userId, issuedBy, banReason);
    await tempBanUser(userId, 24, banReason);
    autoBanned = true;
  }

  return { warning, autoBanned };
}

/**
 * Get active warnings count for user
 */
export async function getActiveWarningsCount(userId: number): Promise<number> {
  const result = await queryOne<{ count: string }>(
    "SELECT COUNT(*) as count FROM warnings WHERE user_id = $1 AND is_deleted = FALSE",
    [userId]
  );
  return parseInt(result?.count || "0");
}

/**
 * Delete (mark as deleted) the last warning for a user
 */
export async function deleteLastWarning(userId: number): Promise<boolean> {
  const result = await query(
    `UPDATE warnings 
     SET is_deleted = TRUE 
     WHERE id = (
       SELECT id FROM warnings 
       WHERE user_id = $1 AND is_deleted = FALSE 
       ORDER BY created_at DESC 
       LIMIT 1
     )`,
    [userId]
  );

  return (result.rowCount || 0) > 0;
}

/**
 * Issue a kick to a user
 */
export async function issueKick(
  userId: number,
  issuedBy: number | null,
  reason: string
): Promise<Kick> {
  const kick = await queryOne<Kick>(
    `INSERT INTO kicks (user_id, issued_by_user_id, reason)
     VALUES ($1, $2, $3)
     RETURNING *`,
    [userId, issuedBy, reason]
  );

  if (!kick) {
    throw new Error(
      `Failed to issue kick for user_id=${userId}, ` +
        `issued_by=${issuedBy}, reason="${reason}". ` +
        `Database returned null. Check constraints.`
    );
  }

  return kick;
}

/**
 * Delete (mark as deleted) the last kick for a user
 */
export async function deleteLastKick(userId: number): Promise<boolean> {
  const result = await query(
    `UPDATE kicks 
     SET is_deleted = TRUE 
     WHERE id = (
       SELECT id FROM kicks 
       WHERE user_id = $1 AND is_deleted = FALSE 
       ORDER BY created_at DESC 
       LIMIT 1
     )`,
    [userId]
  );

  return (result.rowCount || 0) > 0;
}

/**
 * Issue a ban to a user
 */
export async function issueBan(
  userId: number,
  issuedBy: number | null,
  reason: string
): Promise<Ban> {
  const ban = await queryOne<Ban>(
    `INSERT INTO bans (user_id, issued_by_user_id, reason)
     VALUES ($1, $2, $3)
     RETURNING *`,
    [userId, issuedBy, reason]
  );

  if (!ban) {
    throw new Error(
      `Failed to issue ban for user_id=${userId}, ` +
        `issued_by=${issuedBy}, reason="${reason}". ` +
        `Database returned null. Check constraints.`
    );
  }

  return ban;
}

/**
 * Delete (mark as deleted) the last ban for a user
 */
export async function deleteLastBan(userId: number): Promise<boolean> {
  const result = await query(
    `UPDATE bans 
     SET is_deleted = TRUE 
     WHERE id = (
       SELECT id FROM bans 
       WHERE user_id = $1 AND is_deleted = FALSE 
       ORDER BY created_at DESC 
       LIMIT 1
     )`,
    [userId]
  );

  return (result.rowCount || 0) > 0;
}

/**
 * Get all warnings for a user
 */
export async function getUserWarnings(userId: number): Promise<Warning[]> {
  return queryMany<Warning>(
    `SELECT * FROM warnings 
     WHERE user_id = $1 AND is_deleted = FALSE 
     ORDER BY created_at DESC`,
    [userId]
  );
}

/**
 * Get all kicks for a user
 */
export async function getUserKicks(userId: number): Promise<Kick[]> {
  return queryMany<Kick>(
    `SELECT * FROM kicks 
     WHERE user_id = $1 AND is_deleted = FALSE 
     ORDER BY created_at DESC`,
    [userId]
  );
}

/**
 * Get all bans for a user
 */
export async function getUserBans(userId: number): Promise<Ban[]> {
  return queryMany<Ban>(
    `SELECT * FROM bans 
     WHERE user_id = $1 AND is_deleted = FALSE 
     ORDER BY created_at DESC`,
    [userId]
  );
}

/**
 * Issue a mute to a user
 */
export async function issueMute(
  userId: number,
  issuedBy: number | null,
  reason: string,
  durationMinutes: number
): Promise<Mute> {
  // Deactivate any existing active mutes for this user
  await query(
    `UPDATE mutes SET is_active = FALSE WHERE user_id = $1 AND is_active = TRUE`,
    [userId]
  );

  // Calculate muted_until timestamp
  const mutedUntil = new Date(Date.now() + durationMinutes * 60 * 1000);

  const mute = await queryOne<Mute>(
    `INSERT INTO mutes (user_id, issued_by_user_id, reason, duration_minutes, muted_until)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING *`,
    [userId, issuedBy, reason, durationMinutes, mutedUntil]
  );

  if (!mute) {
    throw new Error(
      `Failed to issue mute for user_id=${userId}, ` +
        `issued_by=${issuedBy}, duration=${durationMinutes}min, reason="${reason}". ` +
        `Database returned null. Check constraints.`
    );
  }

  return mute;
}

/**
 * Unmute a user (deactivate active mutes)
 */
export async function unmuteUser(userId: number): Promise<boolean> {
  const result = await query(
    `UPDATE mutes 
     SET is_active = FALSE 
     WHERE user_id = $1 AND is_active = TRUE`,
    [userId]
  );

  return (result.rowCount || 0) > 0;
}

/**
 * Get the active mute for a user
 */
export async function getUserActiveMute(userId: number): Promise<Mute | null> {
  const mute = await queryOne<Mute>(
    `SELECT * FROM mutes 
     WHERE user_id = $1 AND is_active = TRUE AND muted_until > NOW()
     ORDER BY created_at DESC 
     LIMIT 1`,
    [userId]
  );

  // If mute has expired, deactivate it
  if (mute && new Date(mute.muted_until) <= new Date()) {
    await query(`UPDATE mutes SET is_active = FALSE WHERE id = $1`, [mute.id]);
    return null;
  }

  return mute;
}

/**
 * Check if a user is currently muted
 */
export async function isUserMuted(userId: number): Promise<boolean> {
  const mute = await getUserActiveMute(userId);
  return mute !== null;
}

/**
 * Get all mutes for a user (including expired ones)
 */
export async function getUserMutes(userId: number): Promise<Mute[]> {
  return queryMany<Mute>(
    `SELECT * FROM mutes 
     WHERE user_id = $1 
     ORDER BY created_at DESC`,
    [userId]
  );
}
