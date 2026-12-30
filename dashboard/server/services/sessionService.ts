// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Dashboard Session Service
 * Handles session creation, tracking, and revocation
 */

import { SessionModel } from '../db/models.js';
import { hash, generateSecureToken } from './encryptionService.js';
import { config } from '../config.js';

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
export async function createSession(
  telegramId: number,
  token: string,
  ipAddress: string | null,
  userAgent: string | null
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const expiresAt = now + 24 * 60 * 60; // 24 hours

  const sessionId = generateSecureToken(16);
  const tokenHash = hash(token);
  const deviceName = parseDeviceName(userAgent);

  // Check session limit per user
  const existingSessions = await SessionModel.find({
    telegramId,
    revokedAt: { $exists: false },
    expiresAt: { $gt: now },
  }).sort({ lastActiveAt: -1 }).lean();

  // Revoke oldest sessions if limit exceeded
  if (existingSessions.length >= config.maxSessionsPerUser) {
    const sessionsToRevoke = existingSessions.slice(config.maxSessionsPerUser - 1);
    const idsToRevoke = sessionsToRevoke.map(s => s._id);
    await SessionModel.updateMany(
      { _id: { $in: idsToRevoke } },
      { $set: { revokedAt: now } }
    );
  }

  await SessionModel.create({
    _id: sessionId,
    telegramId,
    tokenHash,
    ipAddress: ipAddress || undefined,
    userAgent: userAgent || undefined,
    deviceName,
    createdAt: now,
    lastActiveAt: now,
    expiresAt,
  });

  return sessionId;
}

/**
 * Update session last active time
 */
export async function updateSessionActivity(token: string): Promise<void> {
  const tokenHash = hash(token);
  const now = Math.floor(Date.now() / 1000);

  await SessionModel.updateOne(
    { tokenHash, revokedAt: { $exists: false }, expiresAt: { $gt: now } },
    { $set: { lastActiveAt: now } }
  );
}

/**
 * Check if a session is valid
 */
export async function isSessionValid(token: string): Promise<boolean> {
  const tokenHash = hash(token);
  const now = Math.floor(Date.now() / 1000);

  const session = await SessionModel.findOne({
    tokenHash,
    revokedAt: { $exists: false },
    expiresAt: { $gt: now },
  }, { _id: 1 }).lean();

  return !!session;
}

/**
 * Get all active sessions for a user
 */
export async function getActiveSessions(telegramId: number, currentTokenHash?: string): Promise<SessionInfo[]> {
  const now = Math.floor(Date.now() / 1000);

  const sessions = await SessionModel.find({
    telegramId,
    revokedAt: { $exists: false },
    expiresAt: { $gt: now },
  }).sort({ lastActiveAt: -1 }).lean();

  return sessions.map(session => ({
    id: session._id,
    ipAddress: session.ipAddress || null,
    userAgent: session.userAgent || null,
    deviceName: session.deviceName || null,
    createdAt: session.createdAt,
    lastActiveAt: session.lastActiveAt,
    expiresAt: session.expiresAt,
    isCurrent: currentTokenHash ? session.tokenHash === currentTokenHash : false,
  }));
}

/**
 * Revoke a specific session
 */
export async function revokeSession(telegramId: number, sessionId: string): Promise<boolean> {
  const now = Math.floor(Date.now() / 1000);

  const result = await SessionModel.updateOne(
    { _id: sessionId, telegramId, revokedAt: { $exists: false } },
    { $set: { revokedAt: now } }
  );

  return result.modifiedCount > 0;
}

/**
 * Revoke all sessions for a user (optionally except current)
 */
export async function revokeAllSessions(telegramId: number, exceptTokenHash?: string): Promise<number> {
  const now = Math.floor(Date.now() / 1000);

  const filter: any = { telegramId, revokedAt: { $exists: false } };
  if (exceptTokenHash) {
    filter.tokenHash = { $ne: exceptTokenHash };
  }

  const result = await SessionModel.updateMany(filter, { $set: { revokedAt: now } });
  return result.modifiedCount;
}

/**
 * Revoke session by token
 */
export async function revokeSessionByToken(token: string): Promise<boolean> {
  const tokenHash = hash(token);
  const now = Math.floor(Date.now() / 1000);

  const result = await SessionModel.updateOne(
    { tokenHash, revokedAt: { $exists: false } },
    { $set: { revokedAt: now } }
  );

  return result.modifiedCount > 0;
}

/**
 * Cleanup expired sessions (can be run periodically)
 */
export async function cleanupExpiredSessions(): Promise<number> {
  const oneWeekAgo = Math.floor(Date.now() / 1000) - 7 * 24 * 60 * 60;

  // Delete sessions that expired more than a week ago
  const result = await SessionModel.deleteMany({ expiresAt: { $lt: oneWeekAgo } });
  return result.deletedCount;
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
