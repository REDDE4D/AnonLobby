/**
 * Dashboard Session Service
 * Handles session creation, tracking, and revocation
 */

import { getDatabase } from '../db/index.js';
import { hash, generateSecureToken } from './encryptionService.js';
import { config } from '../config.js';

interface Session {
  id: string;
  telegram_id: number;
  token_hash: string;
  ip_address: string | null;
  user_agent: string | null;
  device_name: string | null;
  created_at: number;
  last_active_at: number;
  expires_at: number;
  revoked_at: number | null;
}

interface SessionInfo {
  id: string;
  ipAddress: string | null;
  userAgent: string | null;
  deviceName: string | null;
  createdAt: number;
  lastActiveAt: number;
  expiresAt: number;
  isCurrent: boolean;
}

/**
 * Parse user agent string to get a friendly device name
 */
function parseDeviceName(userAgent: string | null): string {
  if (!userAgent) return 'Unknown device';

  // Check for mobile devices
  if (/iPhone/i.test(userAgent)) return 'iPhone';
  if (/iPad/i.test(userAgent)) return 'iPad';
  if (/Android/i.test(userAgent)) {
    if (/Mobile/i.test(userAgent)) return 'Android Phone';
    return 'Android Tablet';
  }

  // Check for desktop browsers
  if (/Chrome/i.test(userAgent) && !/Edge/i.test(userAgent)) {
    if (/Windows/i.test(userAgent)) return 'Chrome on Windows';
    if (/Mac/i.test(userAgent)) return 'Chrome on Mac';
    if (/Linux/i.test(userAgent)) return 'Chrome on Linux';
    return 'Chrome';
  }
  if (/Firefox/i.test(userAgent)) {
    if (/Windows/i.test(userAgent)) return 'Firefox on Windows';
    if (/Mac/i.test(userAgent)) return 'Firefox on Mac';
    if (/Linux/i.test(userAgent)) return 'Firefox on Linux';
    return 'Firefox';
  }
  if (/Safari/i.test(userAgent) && !/Chrome/i.test(userAgent)) {
    if (/Mac/i.test(userAgent)) return 'Safari on Mac';
    return 'Safari';
  }
  if (/Edge/i.test(userAgent)) {
    if (/Windows/i.test(userAgent)) return 'Edge on Windows';
    if (/Mac/i.test(userAgent)) return 'Edge on Mac';
    return 'Edge';
  }

  // Fallback
  if (/Windows/i.test(userAgent)) return 'Windows';
  if (/Mac/i.test(userAgent)) return 'Mac';
  if (/Linux/i.test(userAgent)) return 'Linux';

  return 'Unknown device';
}

/**
 * Create a new session
 */
export function createSession(
  telegramId: number,
  token: string,
  ipAddress: string | null,
  userAgent: string | null
): string {
  const db = getDatabase();
  const now = Math.floor(Date.now() / 1000);
  const expiresAt = now + 24 * 60 * 60; // 24 hours

  const sessionId = generateSecureToken(16);
  const tokenHash = hash(token);
  const deviceName = parseDeviceName(userAgent);

  // Check session limit per user
  const existingSessions = db.prepare(`
    SELECT id FROM sessions
    WHERE telegram_id = ? AND revoked_at IS NULL AND expires_at > ?
    ORDER BY last_active_at DESC
  `).all(telegramId, now) as { id: string }[];

  // Revoke oldest sessions if limit exceeded
  if (existingSessions.length >= config.maxSessionsPerUser) {
    const sessionsToRevoke = existingSessions.slice(config.maxSessionsPerUser - 1);
    for (const session of sessionsToRevoke) {
      db.prepare(`
        UPDATE sessions SET revoked_at = ? WHERE id = ?
      `).run(now, session.id);
    }
  }

  db.prepare(`
    INSERT INTO sessions (id, telegram_id, token_hash, ip_address, user_agent, device_name, created_at, last_active_at, expires_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(sessionId, telegramId, tokenHash, ipAddress, userAgent, deviceName, now, now, expiresAt);

  return sessionId;
}

/**
 * Update session last active time
 */
export function updateSessionActivity(token: string): void {
  const db = getDatabase();
  const tokenHash = hash(token);
  const now = Math.floor(Date.now() / 1000);

  db.prepare(`
    UPDATE sessions SET last_active_at = ?
    WHERE token_hash = ? AND revoked_at IS NULL AND expires_at > ?
  `).run(now, tokenHash, now);
}

/**
 * Check if a session is valid
 */
export function isSessionValid(token: string): boolean {
  const db = getDatabase();
  const tokenHash = hash(token);
  const now = Math.floor(Date.now() / 1000);

  const session = db.prepare(`
    SELECT id FROM sessions
    WHERE token_hash = ? AND revoked_at IS NULL AND expires_at > ?
  `).get(tokenHash, now);

  return !!session;
}

/**
 * Get all active sessions for a user
 */
export function getActiveSessions(telegramId: number, currentTokenHash?: string): SessionInfo[] {
  const db = getDatabase();
  const now = Math.floor(Date.now() / 1000);

  const sessions = db.prepare(`
    SELECT id, token_hash, ip_address, user_agent, device_name, created_at, last_active_at, expires_at
    FROM sessions
    WHERE telegram_id = ? AND revoked_at IS NULL AND expires_at > ?
    ORDER BY last_active_at DESC
  `).all(telegramId, now) as Session[];

  return sessions.map(session => ({
    id: session.id,
    ipAddress: session.ip_address,
    userAgent: session.user_agent,
    deviceName: session.device_name,
    createdAt: session.created_at,
    lastActiveAt: session.last_active_at,
    expiresAt: session.expires_at,
    isCurrent: currentTokenHash ? session.token_hash === currentTokenHash : false,
  }));
}

/**
 * Revoke a specific session
 */
export function revokeSession(telegramId: number, sessionId: string): boolean {
  const db = getDatabase();
  const now = Math.floor(Date.now() / 1000);

  const result = db.prepare(`
    UPDATE sessions SET revoked_at = ?
    WHERE id = ? AND telegram_id = ? AND revoked_at IS NULL
  `).run(now, sessionId, telegramId);

  return result.changes > 0;
}

/**
 * Revoke all sessions for a user (optionally except current)
 */
export function revokeAllSessions(telegramId: number, exceptTokenHash?: string): number {
  const db = getDatabase();
  const now = Math.floor(Date.now() / 1000);

  let result;
  if (exceptTokenHash) {
    result = db.prepare(`
      UPDATE sessions SET revoked_at = ?
      WHERE telegram_id = ? AND revoked_at IS NULL AND token_hash != ?
    `).run(now, telegramId, exceptTokenHash);
  } else {
    result = db.prepare(`
      UPDATE sessions SET revoked_at = ?
      WHERE telegram_id = ? AND revoked_at IS NULL
    `).run(now, telegramId);
  }

  return result.changes;
}

/**
 * Revoke session by token
 */
export function revokeSessionByToken(token: string): boolean {
  const db = getDatabase();
  const tokenHash = hash(token);
  const now = Math.floor(Date.now() / 1000);

  const result = db.prepare(`
    UPDATE sessions SET revoked_at = ?
    WHERE token_hash = ? AND revoked_at IS NULL
  `).run(now, tokenHash);

  return result.changes > 0;
}

/**
 * Cleanup expired sessions (can be run periodically)
 */
export function cleanupExpiredSessions(): number {
  const db = getDatabase();
  const oneWeekAgo = Math.floor(Date.now() / 1000) - 7 * 24 * 60 * 60;

  // Delete sessions that expired more than a week ago
  const result = db.prepare(`
    DELETE FROM sessions WHERE expires_at < ?
  `).run(oneWeekAgo);

  return result.changes;
}

export default {
  createSession,
  updateSessionActivity,
  isSessionValid,
  getActiveSessions,
  revokeSession,
  revokeAllSessions,
  revokeSessionByToken,
  cleanupExpiredSessions,
};
