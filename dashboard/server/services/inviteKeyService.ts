/**
 * Invite Key Service
 * Manages invite keys for bot self-registration
 */

import { randomBytes } from 'crypto';
import { getDatabase } from '../db/index.js';

export interface InviteKey {
  key: string;
  createdAt: number;
  createdBy?: number;
  usedAt?: number;
  usedByBotId?: string;
  expiresAt: number;
}

/**
 * Generate a new invite key
 * @param createdBy Telegram ID of the admin who created the key
 * @param expiresInHours Hours until the key expires (default: 24)
 */
export function generateInviteKey(createdBy?: number, expiresInHours: number = 24): InviteKey {
  const db = getDatabase();
  const key = randomBytes(16).toString('hex'); // 32 character hex string
  const now = Math.floor(Date.now() / 1000);
  const expiresAt = now + (expiresInHours * 60 * 60);

  db.prepare(`
    INSERT INTO invite_keys (key, created_at, created_by, expires_at)
    VALUES (?, ?, ?, ?)
  `).run(key, now, createdBy || null, expiresAt);

  return {
    key,
    createdAt: now,
    createdBy,
    expiresAt,
  };
}

/**
 * Get an invite key by its key value
 */
export function getInviteKey(key: string): InviteKey | null {
  const db = getDatabase();
  const row = db.prepare(`
    SELECT key, created_at, created_by, used_at, used_by_bot_id, expires_at
    FROM invite_keys
    WHERE key = ?
  `).get(key) as any;

  if (!row) return null;

  return rowToInviteKey(row);
}

/**
 * Validate an invite key
 * Returns the key if valid, null otherwise
 */
export function validateInviteKey(key: string): { valid: boolean; error?: string; inviteKey?: InviteKey } {
  const inviteKey = getInviteKey(key);

  if (!inviteKey) {
    return { valid: false, error: 'Invalid invite key' };
  }

  const now = Math.floor(Date.now() / 1000);

  if (inviteKey.expiresAt < now) {
    return { valid: false, error: 'Invite key has expired' };
  }

  if (inviteKey.usedAt) {
    return { valid: false, error: 'Invite key has already been used' };
  }

  return { valid: true, inviteKey };
}

/**
 * Mark an invite key as used
 */
export function markKeyUsed(key: string, botId: string): boolean {
  const db = getDatabase();
  const now = Math.floor(Date.now() / 1000);

  const result = db.prepare(`
    UPDATE invite_keys
    SET used_at = ?, used_by_bot_id = ?
    WHERE key = ? AND used_at IS NULL
  `).run(now, botId, key);

  return result.changes > 0;
}

/**
 * Get all invite keys (for admin view)
 */
export function getAllInviteKeys(): InviteKey[] {
  const db = getDatabase();
  const rows = db.prepare(`
    SELECT key, created_at, created_by, used_at, used_by_bot_id, expires_at
    FROM invite_keys
    ORDER BY created_at DESC
  `).all() as any[];

  return rows.map(rowToInviteKey);
}

/**
 * Delete expired and used invite keys (cleanup)
 */
export function cleanupInviteKeys(): number {
  const db = getDatabase();
  const now = Math.floor(Date.now() / 1000);

  // Delete keys that are both expired AND older than 7 days
  const sevenDaysAgo = now - (7 * 24 * 60 * 60);

  const result = db.prepare(`
    DELETE FROM invite_keys
    WHERE (expires_at < ? AND created_at < ?)
       OR (used_at IS NOT NULL AND used_at < ?)
  `).run(now, sevenDaysAgo, sevenDaysAgo);

  return result.changes;
}

/**
 * Delete a specific invite key
 */
export function deleteInviteKey(key: string): boolean {
  const db = getDatabase();
  const result = db.prepare('DELETE FROM invite_keys WHERE key = ?').run(key);
  return result.changes > 0;
}

// Helper to convert database row to InviteKey object
function rowToInviteKey(row: any): InviteKey {
  return {
    key: row.key,
    createdAt: row.created_at,
    createdBy: row.created_by || undefined,
    usedAt: row.used_at || undefined,
    usedByBotId: row.used_by_bot_id || undefined,
    expiresAt: row.expires_at,
  };
}
