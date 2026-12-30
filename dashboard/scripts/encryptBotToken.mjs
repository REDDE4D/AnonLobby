// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Script to encrypt and store a bot token in the database
 * Usage: node encryptBotToken.mjs <bot_id> <bot_token>
 */

import Database from 'better-sqlite3';
import crypto from 'crypto';

// Get command line args
const [botId, botToken] = process.argv.slice(2);

if (!botId || !botToken) {
  console.error('Usage: node encryptBotToken.mjs <bot_id> <bot_token>');
  process.exit(1);
}

// Read encryption key from environment
const ENCRYPTION_KEY = process.env.DASHBOARD_ENCRYPTION_KEY || 'dev-encryption-key-not-for-production';

// Encryption constants
const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;
const KEY_LENGTH = 32;

/**
 * Derive a 256-bit key from the encryption key using PBKDF2
 */
function deriveKey(salt) {
  return crypto.pbkdf2Sync(
    ENCRYPTION_KEY,
    salt,
    100000, // iterations
    KEY_LENGTH,
    'sha256'
  );
}

/**
 * Encrypt plaintext using AES-256-GCM
 */
function encryptToString(plaintext) {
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

  // Return format: salt:iv:tag:ciphertext
  return `${salt.toString('base64')}:${iv.toString('base64')}:${tag.toString('base64')}:${ciphertext}`;
}

// Open database
const db = new Database('/home/redde4d/dashboard/data/dashboard.db');

// Encrypt bot token
console.log('Encrypting bot token...');
const encryptedToken = encryptToString(botToken);

// Update database
console.log('Updating database...');
const stmt = db.prepare('UPDATE bots SET bot_token_encrypted = ? WHERE id = ?');
const result = stmt.run(encryptedToken, botId);

if (result.changes > 0) {
  console.log(`✓ Successfully encrypted and stored bot token for bot ${botId}`);
} else {
  console.error(`✗ Bot with ID ${botId} not found`);
  process.exit(1);
}

db.close();
