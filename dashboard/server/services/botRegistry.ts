/**
 * Bot Registry Service
 * Manages registered bot instances in the SQLite database
 */

import { randomUUID, randomBytes } from 'crypto';
import { getDatabase } from '../db/index.js';
import {
  encryptToString,
  decryptFromString,
  isEncryptionConfigured,
  generateSecureToken,
} from './encryptionService.js';

export interface Bot {
  id: string;
  name: string;
  apiUrl: string;
  apiKey: string;
  apiKeyRotatedAt?: number;
  telegramBotUsername?: string;
  lobbyName?: string;
  status: 'connected' | 'disconnected' | 'error' | 'unknown';
  lastHealthCheck?: number;
  version?: string;
  createdAt: number;
  createdBy?: number;
  updatedAt: number;
  // Managed bot fields
  managed?: boolean;
  installDir?: string;
  pm2BotName?: string;
  pm2WorkerName?: string;
  healthCheckPort?: number;
  provisionedAt?: number;
  // Bot token (decrypted from bot_token_encrypted)
  bot_token?: string;
}

export interface CreateBotInput {
  name: string;
  apiUrl: string;
  apiKey: string;
  createdBy?: number;
}

export interface UpdateBotInput {
  name?: string;
  apiUrl?: string;
  apiKey?: string;
  telegramBotUsername?: string;
  lobbyName?: string;
  status?: Bot['status'];
  lastHealthCheck?: number;
  version?: string;
}

/**
 * Get all registered bots
 */
export function getAllBots(): Bot[] {
  const db = getDatabase();
  const rows = db.prepare(`
    SELECT id, name, api_url, api_key, api_key_encrypted, api_key_rotated_at,
           telegram_bot_username, lobby_name, status, last_health_check, version,
           created_at, created_by, updated_at,
           managed, install_dir, pm2_bot_name, pm2_worker_name, health_check_port, provisioned_at,
           bot_token_encrypted
    FROM bots
    ORDER BY created_at DESC
  `).all() as any[];

  return rows.map(rowToBot);
}

/**
 * Get a bot by ID
 */
export function getBotById(id: string): Bot | null {
  const db = getDatabase();
  const row = db.prepare(`
    SELECT id, name, api_url, api_key, api_key_encrypted, api_key_rotated_at,
           telegram_bot_username, lobby_name, status, last_health_check, version,
           created_at, created_by, updated_at,
           managed, install_dir, pm2_bot_name, pm2_worker_name, health_check_port, provisioned_at,
           bot_token_encrypted
    FROM bots
    WHERE id = ?
  `).get(id) as any;

  return row ? rowToBot(row) : null;
}

/**
 * Get a bot by API URL
 * Used to check for existing registration when a bot re-registers
 */
export function getBotByApiUrl(apiUrl: string): Bot | null {
  const db = getDatabase();
  const row = db.prepare(`
    SELECT id, name, api_url, api_key, api_key_encrypted, api_key_rotated_at,
           telegram_bot_username, lobby_name, status, last_health_check, version,
           created_at, created_by, updated_at,
           managed, install_dir, pm2_bot_name, pm2_worker_name, health_check_port, provisioned_at,
           bot_token_encrypted
    FROM bots
    WHERE api_url = ?
  `).get(apiUrl) as any;

  return row ? rowToBot(row) : null;
}

/**
 * Create a new bot registration
 */
export function createBot(input: CreateBotInput): Bot {
  const db = getDatabase();
  const id = randomUUID();
  const now = Math.floor(Date.now() / 1000);

  // Encrypt API key if encryption is configured
  const apiKeyToStore = isEncryptionConfigured()
    ? encryptToString(input.apiKey)
    : input.apiKey;
  const isEncrypted = isEncryptionConfigured() ? 1 : 0;

  db.prepare(`
    INSERT INTO bots (id, name, api_url, api_key, api_key_encrypted, api_key_rotated_at, created_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, input.name, input.apiUrl, apiKeyToStore, isEncrypted, now, input.createdBy || null, now, now);

  return getBotById(id)!;
}

/**
 * Update a bot registration
 */
export function updateBot(id: string, input: UpdateBotInput): Bot | null {
  const db = getDatabase();
  const now = Math.floor(Date.now() / 1000);

  const updates: string[] = ['updated_at = ?'];
  const values: any[] = [now];

  if (input.name !== undefined) {
    updates.push('name = ?');
    values.push(input.name);
  }
  if (input.apiUrl !== undefined) {
    updates.push('api_url = ?');
    values.push(input.apiUrl);
  }
  if (input.apiKey !== undefined) {
    // Encrypt API key if encryption is configured
    const apiKeyToStore = isEncryptionConfigured()
      ? encryptToString(input.apiKey)
      : input.apiKey;
    updates.push('api_key = ?');
    values.push(apiKeyToStore);
    updates.push('api_key_encrypted = ?');
    values.push(isEncryptionConfigured() ? 1 : 0);
    updates.push('api_key_rotated_at = ?');
    values.push(now);
  }
  if (input.telegramBotUsername !== undefined) {
    updates.push('telegram_bot_username = ?');
    values.push(input.telegramBotUsername);
  }
  if (input.lobbyName !== undefined) {
    updates.push('lobby_name = ?');
    values.push(input.lobbyName);
  }
  if (input.status !== undefined) {
    updates.push('status = ?');
    values.push(input.status);
  }
  if (input.lastHealthCheck !== undefined) {
    updates.push('last_health_check = ?');
    values.push(input.lastHealthCheck);
  }
  if (input.version !== undefined) {
    updates.push('version = ?');
    values.push(input.version);
  }

  values.push(id);

  const result = db.prepare(`
    UPDATE bots SET ${updates.join(', ')} WHERE id = ?
  `).run(...values);

  if (result.changes === 0) {
    return null;
  }

  return getBotById(id);
}

/**
 * Delete a bot registration
 */
export function deleteBot(id: string): boolean {
  const db = getDatabase();
  const result = db.prepare('DELETE FROM bots WHERE id = ?').run(id);
  return result.changes > 0;
}

/**
 * Update bot health status
 */
export function updateBotHealth(
  id: string,
  status: Bot['status'],
  info?: { version?: string; telegramBotUsername?: string; lobbyName?: string }
): void {
  const db = getDatabase();
  const now = Math.floor(Date.now() / 1000);

  db.prepare(`
    UPDATE bots
    SET status = ?, last_health_check = ?,
        version = COALESCE(?, version),
        telegram_bot_username = COALESCE(?, telegram_bot_username),
        lobby_name = COALESCE(?, lobby_name),
        updated_at = ?
    WHERE id = ?
  `).run(
    status,
    now,
    info?.version || null,
    info?.telegramBotUsername || null,
    info?.lobbyName || null,
    now,
    id
  );
}

/**
 * Get count of bots by status
 */
export function getBotStatusCounts(): Record<Bot['status'], number> {
  const db = getDatabase();
  const rows = db.prepare(`
    SELECT status, COUNT(*) as count
    FROM bots
    GROUP BY status
  `).all() as any[];

  const counts: Record<Bot['status'], number> = {
    connected: 0,
    disconnected: 0,
    error: 0,
    unknown: 0,
  };

  for (const row of rows) {
    if (row.status in counts) {
      counts[row.status as Bot['status']] = row.count;
    }
  }

  return counts;
}

/**
 * Rotate API key for a bot
 * Generates a new API key and returns it (only time it's shown in plaintext)
 */
export function rotateApiKey(id: string): { newApiKey: string; bot: Bot } | null {
  const bot = getBotById(id);
  if (!bot) return null;

  const newApiKey = generateSecureToken(32);
  const updatedBot = updateBot(id, { apiKey: newApiKey });

  if (!updatedBot) return null;

  return {
    newApiKey,
    bot: updatedBot,
  };
}

/**
 * Get decrypted API key for internal use (e.g., health checks)
 * Returns the API key in plaintext
 */
export function getDecryptedApiKey(id: string): string | null {
  const db = getDatabase();
  const row = db.prepare(`
    SELECT api_key, api_key_encrypted FROM bots WHERE id = ?
  `).get(id) as { api_key: string; api_key_encrypted: string | number | null } | undefined;

  if (!row) return null;

  // Handle encryption - api_key_encrypted can be:
  // 1. A number (0 or 1) flag indicating if api_key is encrypted (SQLite may return as string "1" or "0")
  // 2. A string containing the actual encrypted data (legacy format with ":" separators)
  const encryptedField = row.api_key_encrypted;
  const encryptionEnabled = isEncryptionConfigured();

  // Check if this row has encrypted data that needs decryption
  // SQLite returns integers as strings, and may return as "1", "1.0", or 1
  const isEncryptedFlag = encryptedField === 1 || encryptedField === "1" || encryptedField === "1.0" || Number(encryptedField) === 1;
  const isLegacyEncrypted = typeof encryptedField === "string" && encryptedField.includes(":");

  if ((isEncryptedFlag || isLegacyEncrypted) && encryptionEnabled) {
    if (isLegacyEncrypted) {
      // Legacy format: encrypted data is in api_key_encrypted column
      try {
        return decryptFromString(encryptedField);
      } catch (error) {
        console.error(`[BotRegistry] Failed to decrypt from api_key_encrypted for bot ${id}:`, error);
        return row.api_key; // Fall back to plain api_key
      }
    } else if (isEncryptedFlag) {
      // Flag format: api_key contains encrypted data
      try {
        return decryptFromString(row.api_key);
      } catch (error) {
        console.error(`[BotRegistry] Failed to decrypt API key for bot ${id}:`, error);
        return null;
      }
    }
  } else if ((isEncryptedFlag || isLegacyEncrypted) && !encryptionEnabled) {
    // Data is encrypted but encryption key not configured - this is a configuration error
    console.error(`[BotRegistry] Bot ${id} has encrypted API key but DASHBOARD_ENCRYPTION_KEY is not configured`);
    return null;
  }

  return row.api_key;
}

// Helper to convert database row to Bot object
function rowToBot(row: any): Bot {
  let apiKey = row.api_key;

  // Handle encryption - api_key_encrypted can be:
  // 1. A number (0 or 1) flag indicating if api_key is encrypted (SQLite may return as string "1" or "0")
  // 2. A string containing the actual encrypted data (legacy format with ":" separators)
  const encryptedField = row.api_key_encrypted;
  const encryptionEnabled = isEncryptionConfigured();

  // Check if this row has encrypted data that needs decryption
  // SQLite returns integers as strings, and may return as "1", "1.0", or 1
  const isEncryptedFlag = encryptedField === 1 || encryptedField === "1" || encryptedField === "1.0" || Number(encryptedField) === 1;
  const isLegacyEncrypted = typeof encryptedField === "string" && encryptedField.includes(":");

  if ((isEncryptedFlag || isLegacyEncrypted) && encryptionEnabled) {
    if (isLegacyEncrypted) {
      // Legacy format: encrypted data is stored in api_key_encrypted column
      try {
        apiKey = decryptFromString(encryptedField);
      } catch (error) {
        console.error(`[BotRegistry] Failed to decrypt from api_key_encrypted for bot ${row.id}:`, error);
        // Fall back to api_key (might be plain text)
        apiKey = row.api_key;
      }
    } else if (isEncryptedFlag) {
      // Flag format: api_key contains encrypted data
      try {
        apiKey = decryptFromString(row.api_key);
      } catch (error) {
        console.error(`[BotRegistry] Failed to decrypt api_key for bot ${row.id}:`, error);
        apiKey = "***DECRYPTION_FAILED***";
      }
    }
  } else if ((isEncryptedFlag || isLegacyEncrypted) && !encryptionEnabled) {
    // Data is encrypted but encryption key not configured - this is a configuration error
    console.error(`[BotRegistry] Bot ${row.id} has encrypted API key but DASHBOARD_ENCRYPTION_KEY is not configured`);
    apiKey = "***ENCRYPTION_KEY_MISSING***";
  }
  // If flag is 0/"0"/null or no encryption indicator, use api_key as-is

  // Decrypt bot token if present
  let botToken: string | undefined = undefined;
  if (row.bot_token_encrypted && encryptionEnabled) {
    try {
      botToken = decryptFromString(row.bot_token_encrypted);
    } catch (error) {
      console.error(`[BotRegistry] Failed to decrypt bot_token for bot ${row.id}:`, error);
      botToken = undefined;
    }
  } else if (row.bot_token_encrypted && !encryptionEnabled) {
    console.error(`[BotRegistry] Bot ${row.id} has encrypted bot token but DASHBOARD_ENCRYPTION_KEY is not configured`);
    botToken = undefined;
  }

  return {
    id: row.id,
    name: row.name,
    apiUrl: row.api_url,
    apiKey: apiKey,
    apiKeyRotatedAt: row.api_key_rotated_at || undefined,
    telegramBotUsername: row.telegram_bot_username || undefined,
    lobbyName: row.lobby_name || undefined,
    status: row.status || "unknown",
    lastHealthCheck: row.last_health_check || undefined,
    version: row.version || undefined,
    createdAt: row.created_at,
    createdBy: row.created_by || undefined,
    updatedAt: row.updated_at,
    // Managed bot fields
    managed: row.managed === 1,
    installDir: row.install_dir || undefined,
    pm2BotName: row.pm2_bot_name || undefined,
    pm2WorkerName: row.pm2_worker_name || undefined,
    healthCheckPort: row.health_check_port || undefined,
    provisionedAt: row.provisioned_at || undefined,
    // Bot token (decrypted)
    bot_token: botToken,
  };
}
