// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Dashboard TOTP (Time-based One-Time Password) Service
 * Handles 2FA setup, verification, and recovery codes
 */

import crypto from 'crypto';
import { createGuardrails, generateSecret, generateURI, verifySync } from 'otplib';
import QRCode from 'qrcode';
import { AdminMfaModel } from '../db/models.js';
import { encryptToString, decryptFromString, hash, generateSecureToken } from './encryptionService.js';

const TOTP_PERIOD = 30;
// Existing otplib v12 enrollments may use 10-byte secrets.
const LEGACY_TOTP_GUARDRAILS = createGuardrails({ MIN_SECRET_BYTES: 10 });

const RECOVERY_CODE_COUNT = 10;
const RECOVERY_CODE_LENGTH = 8;

/**
 * Generate a new TOTP secret
 */
export function generateTotpSecret(): string {
  return generateSecret();
}

/**
 * Generate QR code data URL for authenticator app setup
 */
export async function generateQrCodeUrl(
  secret: string,
  telegramId: number,
  issuer: string = 'AnonLobby Dashboard'
): Promise<string> {
  const otpauth = generateURI({
    label: `user_${telegramId}`,
    issuer,
    secret,
    period: TOTP_PERIOD,
  });
  return QRCode.toDataURL(otpauth);
}

/**
 * Verify a TOTP token
 */
export function verifyTotp(secret: string, token: string): boolean {
  try {
    return verifySync({
      token,
      secret,
      period: TOTP_PERIOD,
      epochTolerance: TOTP_PERIOD,
      guardrails: LEGACY_TOTP_GUARDRAILS,
    }).valid;
  } catch {
    return false;
  }
}

/**
 * Generate recovery codes
 * Returns array of plaintext codes (to show to user once)
 */
export function generateRecoveryCodes(): string[] {
  const codes: string[] = [];
  for (let i = 0; i < RECOVERY_CODE_COUNT; i++) {
    // Format: XXXX-XXXX for readability
    const code = generateSecureToken(RECOVERY_CODE_LENGTH / 2)
      .toUpperCase()
      .match(/.{1,4}/g)
      ?.join('-') || generateSecureToken(RECOVERY_CODE_LENGTH / 2).toUpperCase();
    codes.push(code);
  }
  return codes;
}

/**
 * Hash recovery codes for storage
 * Returns JSON string of hashed codes
 */
export function hashRecoveryCodes(codes: string[]): string {
  const hashedCodes = codes.map(code => hash(code.replace(/-/g, '').toLowerCase()));
  return JSON.stringify(hashedCodes);
}

/**
 * Start MFA setup - generates secret and QR code
 */
export async function startMfaSetup(telegramId: number): Promise<{
  secret: string;
  qrCode: string;
  manualEntry: string;
}> {
  const secret = generateTotpSecret();
  const qrCode = await generateQrCodeUrl(secret, telegramId);

  return {
    secret,
    qrCode,
    manualEntry: secret,
  };
}

/**
 * Complete MFA setup - verify code and save encrypted secret
 */
export async function completeMfaSetup(
  telegramId: number,
  secret: string,
  token: string
): Promise<{
  success: boolean;
  recoveryCodes?: string[];
  error?: string;
}> {
  // Verify the token first
  if (!verifyTotp(secret, token)) {
    return { success: false, error: 'Invalid verification code' };
  }

  // Encrypt the secret
  const encryptedSecret = encryptToString(secret);

  // Generate recovery codes
  const recoveryCodes = generateRecoveryCodes();
  const hashedCodes = hashRecoveryCodes(recoveryCodes);

  const now = Math.floor(Date.now() / 1000);

  // Upsert MFA record
  await AdminMfaModel.findOneAndUpdate(
    { _id: telegramId },
    {
      $set: {
        totpSecretEncrypted: encryptedSecret,
        totpEnabled: true,
        recoveryCodesHash: hashedCodes,
        updatedAt: now,
      },
      $setOnInsert: {
        _id: telegramId,
        createdAt: now,
      },
    },
    { upsert: true }
  );

  return {
    success: true,
    recoveryCodes,
  };
}

/**
 * Verify MFA for login
 */
export async function verifyMfaToken(telegramId: number, token: string): Promise<boolean> {
  const record = await AdminMfaModel.findOne(
    { _id: telegramId, totpEnabled: true },
    { totpSecretEncrypted: 1 }
  ).lean();

  if (!record?.totpSecretEncrypted) {
    return false;
  }

  try {
    const secret = decryptFromString(record.totpSecretEncrypted);
    return verifyTotp(secret, token);
  } catch {
    console.error('[TOTP] Failed to decrypt secret for user:', telegramId);
    return false;
  }
}

/**
 * Use a recovery code (one-time use)
 */
export async function useRecoveryCode(telegramId: number, code: string): Promise<boolean> {
  const record = await AdminMfaModel.findOne(
    { _id: telegramId, totpEnabled: true },
    { recoveryCodesHash: 1 }
  ).lean();

  if (!record?.recoveryCodesHash) {
    return false;
  }

  try {
    const hashedCodes: string[] = JSON.parse(record.recoveryCodesHash);
    const normalizedCode = code.replace(/-/g, '').toLowerCase();
    const codeHash = hash(normalizedCode);

    // Use constant-time comparison to prevent timing oracle attacks
    let codeIndex = -1;
    for (let i = 0; i < hashedCodes.length; i++) {
      const storedBuf = Buffer.from(hashedCodes[i]);
      const inputBuf = Buffer.from(codeHash);
      if (storedBuf.length === inputBuf.length && crypto.timingSafeEqual(storedBuf, inputBuf)) {
        codeIndex = i;
      }
    }
    if (codeIndex === -1) {
      return false;
    }

    // Remove the used code
    hashedCodes.splice(codeIndex, 1);
    const newHashedCodes = JSON.stringify(hashedCodes);
    const now = Math.floor(Date.now() / 1000);

    await AdminMfaModel.updateOne(
      { _id: telegramId },
      { $set: { recoveryCodesHash: newHashedCodes, updatedAt: now } }
    );

    return true;
  } catch {
    console.error('[TOTP] Failed to process recovery code for user:', telegramId);
    return false;
  }
}

/**
 * Check if MFA is enabled for a user
 */
export async function isMfaEnabled(telegramId: number): Promise<boolean> {
  const record = await AdminMfaModel.findOne(
    { _id: telegramId, totpEnabled: true },
    { _id: 1 }
  ).lean();

  return !!record;
}

/**
 * Disable MFA for a user
 */
export async function disableMfa(telegramId: number): Promise<boolean> {
  const result = await AdminMfaModel.deleteOne({ _id: telegramId });
  return result.deletedCount > 0;
}

/**
 * Get remaining recovery code count
 */
export async function getRecoveryCodeCount(telegramId: number): Promise<number> {
  const record = await AdminMfaModel.findOne(
    { _id: telegramId, totpEnabled: true },
    { recoveryCodesHash: 1 }
  ).lean();

  if (!record?.recoveryCodesHash) {
    return 0;
  }

  try {
    const hashedCodes: string[] = JSON.parse(record.recoveryCodesHash);
    return hashedCodes.length;
  } catch {
    return 0;
  }
}

/**
 * Regenerate recovery codes
 */
export async function regenerateRecoveryCodes(telegramId: number): Promise<string[] | null> {
  if (!(await isMfaEnabled(telegramId))) {
    return null;
  }

  const recoveryCodes = generateRecoveryCodes();
  const hashedCodes = hashRecoveryCodes(recoveryCodes);
  const now = Math.floor(Date.now() / 1000);

  await AdminMfaModel.updateOne(
    { _id: telegramId },
    { $set: { recoveryCodesHash: hashedCodes, updatedAt: now } }
  );

  return recoveryCodes;
}

export default {
  generateTotpSecret,
  generateQrCodeUrl,
  verifyTotp,
  generateRecoveryCodes,
  startMfaSetup,
  completeMfaSetup,
  verifyMfaToken,
  useRecoveryCode,
  isMfaEnabled,
  disableMfa,
  getRecoveryCodeCount,
  regenerateRecoveryCodes,
};
