// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Bot Registry Service
 * Manages registered bot instances in MongoDB
 */

import { randomUUID } from 'crypto';
import { BotModel, IBot } from '../db/models.js';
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
  // Bot token (decrypted from botTokenEncrypted)
  bot_token?: string;
  // Deactivation
  deactivated?: boolean;
  deactivatedAt?: number;
  deactivatedBy?: number;
}

export interface CreateBotInput {
  botToken?: string;
  name: string;
  apiUrl: string;
  apiKey: string;
  createdBy?: number;
}

export interface UpdateBotInput {
  botToken?: string;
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
export async function getAllBots(): Promise<Bot[]> {
  const docs = await BotModel.find().sort({ createdAt: -1 }).lean();
  return docs.map(docToBot);
}

/**
 * Get a bot by ID
 */
export async function getBotById(id: string): Promise<Bot | null> {
  const doc = await BotModel.findById(id).lean();
  return doc ? docToBot(doc) : null;
}

/**
 * Get a bot by API URL
 * Used to check for existing registration when a bot re-registers
 */
export async function getBotByApiUrl(apiUrl: string): Promise<Bot | null> {
  const doc = await BotModel.findOne({ apiUrl }).lean();
  return doc ? docToBot(doc) : null;
}

/**
 * Create a new bot registration
 */
export async function createBot(input: CreateBotInput): Promise<Bot> {
  const id = randomUUID();
  const now = Math.floor(Date.now() / 1000);

  // Encrypt API key if encryption is configured
  const apiKeyToStore = isEncryptionConfigured()
    ? encryptToString(input.apiKey)
    : input.apiKey;
  const isEncrypted = isEncryptionConfigured();

  await BotModel.create({
    _id: id,
    name: input.name,
    apiUrl: input.apiUrl,
    apiKey: apiKeyToStore,
    apiKeyEncrypted: isEncrypted,
    botTokenEncrypted: input.botToken ? encryptToString(input.botToken) : undefined,
    apiKeyRotatedAt: now,
    createdBy: input.createdBy || undefined,
    createdAt: now,
    updatedAt: now,
  });

  return (await getBotById(id))!;
}

/**
 * Update a bot registration
 */
export async function updateBot(id: string, input: UpdateBotInput): Promise<Bot | null> {
  const now = Math.floor(Date.now() / 1000);
  const updates: Record<string, any> = { updatedAt: now };

  if (input.name !== undefined) updates.name = input.name;
  if (input.apiUrl !== undefined) updates.apiUrl = input.apiUrl;
  if (input.apiKey !== undefined) {
    updates.apiKey = isEncryptionConfigured()
      ? encryptToString(input.apiKey)
      : input.apiKey;
    updates.apiKeyEncrypted = isEncryptionConfigured();
    updates.apiKeyRotatedAt = now;
  }
  if (input.botToken !== undefined) updates.botTokenEncrypted = encryptToString(input.botToken);
  if (input.telegramBotUsername !== undefined) updates.telegramBotUsername = input.telegramBotUsername;
  if (input.lobbyName !== undefined) updates.lobbyName = input.lobbyName;
  if (input.status !== undefined) updates.status = input.status;
  if (input.lastHealthCheck !== undefined) updates.lastHealthCheck = input.lastHealthCheck;
  if (input.version !== undefined) updates.version = input.version;

  const result = await BotModel.updateOne({ _id: id }, { $set: updates });
  if (result.matchedCount === 0) return null;

  return getBotById(id);
}

/**
 * Delete a bot registration
 */
export async function deleteBot(id: string): Promise<boolean> {
  const result = await BotModel.deleteOne({ _id: id });
  return result.deletedCount > 0;
}

/**
 * Update bot health status
 */
export async function updateBotHealth(
  id: string,
  status: Bot['status'],
  info?: { version?: string; telegramBotUsername?: string; lobbyName?: string }
): Promise<void> {
  const now = Math.floor(Date.now() / 1000);

  const updates: Record<string, any> = {
    status,
    lastHealthCheck: now,
    updatedAt: now,
  };
  if (info?.version) updates.version = info.version;
  if (info?.telegramBotUsername) updates.telegramBotUsername = info.telegramBotUsername;
  if (info?.lobbyName) updates.lobbyName = info.lobbyName;

  await BotModel.updateOne({ _id: id }, { $set: updates });
}

/**
 * Get count of bots by status
 */
export async function getBotStatusCounts(): Promise<Record<Bot['status'], number>> {
  const results = await BotModel.aggregate([
    { $match: { deactivated: { $ne: true } } },
    { $group: { _id: '$status', count: { $sum: 1 } } },
  ]);

  const counts: Record<Bot['status'], number> = {
    connected: 0,
    disconnected: 0,
    error: 0,
    unknown: 0,
  };

  for (const row of results) {
    if (row._id in counts) {
      counts[row._id as Bot['status']] = row.count;
    }
  }

  return counts;
}

/**
 * Rotate API key for a bot
 * Generates a new API key and returns it (only time it's shown in plaintext)
 */
export async function rotateApiKey(id: string): Promise<{ newApiKey: string; bot: Bot } | null> {
  const bot = await getBotById(id);
  if (!bot) return null;

  const newApiKey = generateSecureToken(32);
  const updatedBot = await updateBot(id, { apiKey: newApiKey });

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
export async function getDecryptedApiKey(id: string): Promise<string | null> {
  const doc = await BotModel.findById(id, { apiKey: 1, apiKeyEncrypted: 1 }).lean();
  if (!doc) return null;

  const encryptionEnabled = isEncryptionConfigured();

  if (doc.apiKeyEncrypted && encryptionEnabled) {
    try {
      return decryptFromString(doc.apiKey);
    } catch (error) {
      console.error(`[BotRegistry] Failed to decrypt API key for bot ${id}:`, error);
      return null;
    }
  } else if (doc.apiKeyEncrypted && !encryptionEnabled) {
    console.error(`[BotRegistry] Bot ${id} has encrypted API key but DASHBOARD_ENCRYPTION_KEY is not configured`);
    return null;
  }

  return doc.apiKey;
}

// Helper to convert Mongoose document to Bot object
function docToBot(doc: any): Bot {
  let apiKey = doc.apiKey;
  const encryptionEnabled = isEncryptionConfigured();

  if (doc.apiKeyEncrypted && encryptionEnabled) {
    try {
      apiKey = decryptFromString(doc.apiKey);
    } catch (error) {
      console.error(`[BotRegistry] Failed to decrypt api_key for bot ${doc._id}:`, error);
      apiKey = "***DECRYPTION_FAILED***";
    }
  } else if (doc.apiKeyEncrypted && !encryptionEnabled) {
    console.error(`[BotRegistry] Bot ${doc._id} has encrypted API key but DASHBOARD_ENCRYPTION_KEY is not configured`);
    apiKey = "***ENCRYPTION_KEY_MISSING***";
  }

  // Decrypt bot token if present
  let botToken: string | undefined = undefined;
  if (doc.botTokenEncrypted && encryptionEnabled) {
    try {
      botToken = decryptFromString(doc.botTokenEncrypted);
    } catch (error) {
      console.error(`[BotRegistry] Failed to decrypt bot_token for bot ${doc._id}:`, error);
      botToken = undefined;
    }
  } else if (doc.botTokenEncrypted && !encryptionEnabled) {
    console.error(`[BotRegistry] Bot ${doc._id} has encrypted bot token but DASHBOARD_ENCRYPTION_KEY is not configured`);
    botToken = undefined;
  }

  // Deactivated bots are never health-checked, so doc.status can be a stale
  // "connected" from before deactivation. Force it to "disconnected" so the UI
  // never shows a deactivated bot as online.
  const isDeactivated = doc.deactivated === true;
  const reportedStatus: Bot['status'] = isDeactivated
    ? 'disconnected'
    : (doc.status || 'unknown');

  return {
    id: doc._id,
    name: doc.name,
    apiUrl: doc.apiUrl,
    apiKey,
    apiKeyRotatedAt: doc.apiKeyRotatedAt || undefined,
    telegramBotUsername: doc.telegramBotUsername || undefined,
    lobbyName: doc.lobbyName || undefined,
    status: reportedStatus,
    lastHealthCheck: doc.lastHealthCheck || undefined,
    version: doc.version || undefined,
    createdAt: doc.createdAt,
    createdBy: doc.createdBy || undefined,
    updatedAt: doc.updatedAt,
    managed: doc.managed || false,
    installDir: doc.installDir || undefined,
    pm2BotName: doc.pm2BotName || undefined,
    pm2WorkerName: doc.pm2WorkerName || undefined,
    healthCheckPort: doc.healthCheckPort || undefined,
    provisionedAt: doc.provisionedAt || undefined,
    bot_token: botToken,
    deactivated: doc.deactivated || false,
    deactivatedAt: doc.deactivatedAt,
    deactivatedBy: doc.deactivatedBy,
  };
}
