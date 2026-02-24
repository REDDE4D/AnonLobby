/**
 * Dashboard TOTP (Time-based One-Time Password) Service
 * Handles 2FA setup, verification, and recovery codes
 */

import { authenticator } from 'otplib';
import crypto from 'crypto';
import QRCode from 'qrcode';
import { getDatabase } from '../db/index.js';
import { encryptToString, decryptFromString, hash, generateSecureToken } from './encryptionService.js';

// Configure TOTP settings
authenticator.options = {
  digits: 6,
  step: 30, // 30-second window
  window: 1, // Allow 1 step in either direction for clock skew
};

const RECOVERY_CODE_COUNT = 10;
const RECOVERY_CODE_LENGTH = 8;

/**
 * MFA record from database
 */
interface MfaRecord {
  telegram_id: number;
  totp_secret_encrypted: string | null;
  totp_enabled: number;
  recovery_codes_hash: string | null;
  created_at: number;
  updated_at: number;
}

/**
 * Generate a new TOTP secret
 */
export function generateTotpSecret(): string {
  return authenticator.generateSecret();
}

/**
 * Generate QR code data URL for authenticator app setup
 */
export async function generateQrCodeUrl(
  secret: string,
  telegramId: number,
  issuer: string = 'AnonLobby Dashboard'
): Promise<string> {
  const otpauth = authenticator.keyuri(
    `user_${telegramId}`,
    issuer,
    secret
  );
  return QRCode.toDataURL(otpauth);
}

/**
 * Verify a TOTP token
 */
export function verifyTotp(secret: string, token: string): boolean {
  try {
    return authenticator.verify({ token, secret });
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
    manualEntry: secret, // For manual entry in authenticator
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

  const db = getDatabase();

  // Encrypt the secret
  const encryptedSecret = encryptToString(secret);

  // Generate recovery codes
  const recoveryCodes = generateRecoveryCodes();
  const hashedCodes = hashRecoveryCodes(recoveryCodes);

  const now = Math.floor(Date.now() / 1000);

  // Upsert MFA record
  db.prepare(`
    INSERT INTO admin_mfa (telegram_id, totp_secret_encrypted, totp_enabled, recovery_codes_hash, created_at, updated_at)
    VALUES (?, ?, 1, ?, ?, ?)
    ON CONFLICT(telegram_id) DO UPDATE SET
      totp_secret_encrypted = excluded.totp_secret_encrypted,
      totp_enabled = 1,
      recovery_codes_hash = excluded.recovery_codes_hash,
      updated_at = excluded.updated_at
  `).run(telegramId, encryptedSecret, hashedCodes, now, now);

  return {
    success: true,
    recoveryCodes, // Show these to user ONCE
  };
}

/**
 * Verify MFA for login
 */
export function verifyMfaToken(telegramId: number, token: string): boolean {
  const db = getDatabase();

  const record = db.prepare(`
    SELECT totp_secret_encrypted FROM admin_mfa
    WHERE telegram_id = ? AND totp_enabled = 1
  `).get(telegramId) as { totp_secret_encrypted: string } | undefined;

  if (!record?.totp_secret_encrypted) {
    return false;
  }

  try {
    const secret = decryptFromString(record.totp_secret_encrypted);
    return verifyTotp(secret, token);
  } catch {
    console.error('[TOTP] Failed to decrypt secret for user:', telegramId);
    return false;
  }
}

/**
 * Use a recovery code (one-time use)
 */
export function useRecoveryCode(telegramId: number, code: string): boolean {
  const db = getDatabase();

  const record = db.prepare(`
    SELECT recovery_codes_hash FROM admin_mfa
    WHERE telegram_id = ? AND totp_enabled = 1
  `).get(telegramId) as { recovery_codes_hash: string } | undefined;

  if (!record?.recovery_codes_hash) {
    return false;
  }

  try {
    const hashedCodes: string[] = JSON.parse(record.recovery_codes_hash);
    const normalizedCode = code.replace(/-/g, '').toLowerCase();
    const codeHash = hash(normalizedCode);

    const codeIndex = hashedCodes.indexOf(codeHash);
    if (codeIndex === -1) {
      return false;
    }

    // Remove the used code
    hashedCodes.splice(codeIndex, 1);
    const newHashedCodes = JSON.stringify(hashedCodes);
    const now = Math.floor(Date.now() / 1000);

    db.prepare(`
      UPDATE admin_mfa SET recovery_codes_hash = ?, updated_at = ?
      WHERE telegram_id = ?
    `).run(newHashedCodes, now, telegramId);

    return true;
  } catch {
    console.error('[TOTP] Failed to process recovery code for user:', telegramId);
    return false;
  }
}

/**
 * Check if MFA is enabled for a user
 */
export function isMfaEnabled(telegramId: number): boolean {
  const db = getDatabase();

  const record = db.prepare(`
    SELECT totp_enabled FROM admin_mfa
    WHERE telegram_id = ? AND totp_enabled = 1
  `).get(telegramId) as { totp_enabled: number } | undefined;

  return record?.totp_enabled === 1;
}

/**
 * Disable MFA for a user
 */
export function disableMfa(telegramId: number): boolean {
  const db = getDatabase();

  const result = db.prepare(`
    DELETE FROM admin_mfa WHERE telegram_id = ?
  `).run(telegramId);

  return result.changes > 0;
}

/**
 * Get remaining recovery code count
 */
export function getRecoveryCodeCount(telegramId: number): number {
  const db = getDatabase();

  const record = db.prepare(`
    SELECT recovery_codes_hash FROM admin_mfa
    WHERE telegram_id = ? AND totp_enabled = 1
  `).get(telegramId) as { recovery_codes_hash: string } | undefined;

  if (!record?.recovery_codes_hash) {
    return 0;
  }

  try {
    const hashedCodes: string[] = JSON.parse(record.recovery_codes_hash);
    return hashedCodes.length;
  } catch {
    return 0;
  }
}

/**
 * Regenerate recovery codes
 */
export function regenerateRecoveryCodes(telegramId: number): string[] | null {
  const db = getDatabase();

  // Check MFA is enabled
  if (!isMfaEnabled(telegramId)) {
    return null;
  }

  // Generate new codes
  const recoveryCodes = generateRecoveryCodes();
  const hashedCodes = hashRecoveryCodes(recoveryCodes);
  const now = Math.floor(Date.now() / 1000);

  db.prepare(`
    UPDATE admin_mfa SET recovery_codes_hash = ?, updated_at = ?
    WHERE telegram_id = ?
  `).run(hashedCodes, now, telegramId);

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
