// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Dashboard Encryption Service
 * AES-256-GCM encryption for sensitive data like API keys and TOTP secrets
 */

import crypto from 'crypto';
import { config } from '../config.js';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12; // 96 bits for GCM
const TAG_LENGTH = 16; // 128 bits
const KEY_LENGTH = 32; // 256 bits

/**
 * Derive a 256-bit key from the encryption key using PBKDF2
 * This allows using passwords of any length
 */
function deriveKey(salt: Buffer): Buffer {
  return crypto.pbkdf2Sync(
    config.encryptionKey,
    salt,
    100000, // iterations
    KEY_LENGTH,
    'sha256'
  );
}

/**
 * Encrypted data structure
 */
export interface EncryptedData {
  iv: string;      // Base64 encoded initialization vector
  tag: string;     // Base64 encoded authentication tag
  ciphertext: string; // Base64 encoded ciphertext
  salt: string;    // Base64 encoded salt for key derivation
}

/**
 * Encrypt plaintext using AES-256-GCM
 */
export function encrypt(plaintext: string): EncryptedData {
  // Generate random IV and salt
  const iv = crypto.randomBytes(IV_LENGTH);
  const salt = crypto.randomBytes(16);
  const key = deriveKey(salt);

  // Create cipher
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);

  // Encrypt
  let ciphertext = cipher.update(plaintext, 'utf8', 'base64');
  ciphertext += cipher.final('base64');

  // Get auth tag
  const tag = cipher.getAuthTag();

  return {
    iv: iv.toString('base64'),
    tag: tag.toString('base64'),
    ciphertext,
    salt: salt.toString('base64'),
  };
}

/**
 * Decrypt encrypted data using AES-256-GCM
 */
export function decrypt(encrypted: EncryptedData): string {
  // Decode from base64
  const iv = Buffer.from(encrypted.iv, 'base64');
  const tag = Buffer.from(encrypted.tag, 'base64');
  const salt = Buffer.from(encrypted.salt, 'base64');
  const key = deriveKey(salt);

  // Create decipher
  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(tag);

  // Decrypt
  let plaintext = decipher.update(encrypted.ciphertext, 'base64', 'utf8');
  plaintext += decipher.final('utf8');

  return plaintext;
}

/**
 * Encrypt to a single string format (for storage in database)
 * Format: salt:iv:tag:ciphertext (all base64)
 */
export function encryptToString(plaintext: string): string {
  const encrypted = encrypt(plaintext);
  return `${encrypted.salt}:${encrypted.iv}:${encrypted.tag}:${encrypted.ciphertext}`;
}

/**
 * Decrypt from single string format
 */
export function decryptFromString(encryptedString: string): string {
  const parts = encryptedString.split(':');
  if (parts.length !== 4) {
    throw new Error('Invalid encrypted string format');
  }

  const [salt, iv, tag, ciphertext] = parts;
  return decrypt({ salt, iv, tag, ciphertext });
}

/**
 * Hash a value using SHA-256 (for token hashing, not reversible)
 */
export function hash(value: string): string {
  return crypto
    .createHash('sha256')
    .update(value)
    .digest('hex');
}

/**
 * Generate a cryptographically secure random string
 */
export function generateSecureToken(length: number = 32): string {
  return crypto.randomBytes(length).toString('hex');
}

/**
 * Check if encryption is properly configured
 */
export function isEncryptionConfigured(): boolean {
  return config.encryptionKey !== 'dev-encryption-key-not-for-production' &&
         config.encryptionKey.length >= 32;
}

export default {
  encrypt,
  decrypt,
  encryptToString,
  decryptFromString,
  hash,
  generateSecureToken,
  isEncryptionConfigured,
};
