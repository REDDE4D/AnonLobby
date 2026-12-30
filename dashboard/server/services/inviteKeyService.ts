// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Invite Key Service
 * Manages invite keys for bot self-registration
 */

import { randomBytes } from 'crypto';
import { InviteKeyModel } from '../db/models.js';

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
export async function generateInviteKey(createdBy?: number, expiresInHours: number = 24): Promise<InviteKey> {
  const key = randomBytes(16).toString('hex'); // 32 character hex string
  const now = Math.floor(Date.now() / 1000);
  const expiresAt = now + (expiresInHours * 60 * 60);

  await InviteKeyModel.create({
    _id: key,
    createdAt: now,
    createdBy: createdBy || undefined,
    expiresAt,
  });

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
export async function getInviteKey(key: string): Promise<InviteKey | null> {
  const doc = await InviteKeyModel.findById(key).lean();
  if (!doc) return null;
  return docToInviteKey(doc);
}

/**
 * Validate an invite key
 * Returns the key if valid, null otherwise
 */
export async function validateInviteKey(key: string): Promise<{ valid: boolean; error?: string; inviteKey?: InviteKey }> {
  const inviteKey = await getInviteKey(key);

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
export async function markKeyUsed(key: string, botId: string): Promise<boolean> {
  const now = Math.floor(Date.now() / 1000);

  const result = await InviteKeyModel.updateOne(
    { _id: key, usedAt: { $exists: false } },
    { $set: { usedAt: now, usedByBotId: botId } }
  );

  return result.modifiedCount > 0;
}

/**
 * Get all invite keys (for admin view)
 */
export async function getAllInviteKeys(): Promise<InviteKey[]> {
  const docs = await InviteKeyModel.find().sort({ createdAt: -1 }).lean();
  return docs.map(docToInviteKey);
}

/**
 * Delete expired and used invite keys (cleanup)
 */
export async function cleanupInviteKeys(): Promise<number> {
  const now = Math.floor(Date.now() / 1000);
  const sevenDaysAgo = now - (7 * 24 * 60 * 60);

  const result = await InviteKeyModel.deleteMany({
    $or: [
      { expiresAt: { $lt: now }, createdAt: { $lt: sevenDaysAgo } },
      { usedAt: { $exists: true, $lt: sevenDaysAgo } },
    ],
  });

  return result.deletedCount;
}

/**
 * Delete a specific invite key
 */
export async function deleteInviteKey(key: string): Promise<boolean> {
  const result = await InviteKeyModel.deleteOne({ _id: key });
  return result.deletedCount > 0;
}

// Helper to convert document to InviteKey object
function docToInviteKey(doc: any): InviteKey {
  return {
    key: doc._id,
    createdAt: doc.createdAt,
    createdBy: doc.createdBy || undefined,
    usedAt: doc.usedAt || undefined,
    usedByBotId: doc.usedByBotId || undefined,
    expiresAt: doc.expiresAt,
  };
}
