// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Server Scan Service
 * Discovers bot instances on the server and enables bulk registration
 */

import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { BotModel, ServerScanModel, AuditLogModel } from '../db/models.js';
import { config } from '../config.js';

export interface ScannedBot {
  id: string; // Temporary ID for tracking
  lobbyName: string;
  installDir: string;
  pm2ProcessName: string;
  pm2WorkerName?: string;
  botTokenPreview: string; // First 10 chars
  databaseUrl: string; // Masked
  pgDatabase?: string;
  pgUser?: string;
  healthCheckPort: number;
  dashboardApiKey?: string; // Existing DASHBOARD_API_KEY from .env
  version?: string;
  isAlreadyRegistered: boolean;
  existingBotId?: string;
  packageJsonValid: boolean;
  hasTelegrafDependency: boolean;
  envVarsComplete: boolean;
  warnings: string[];
}

export interface ScanResult {
  id: string;
  scannedAt: number;
  totalFound: number;
  alreadyRegistered: number;
  readyToRegister: number;
  bots: ScannedBot[];
}

export interface BulkRegistrationResult {
  success: boolean;
  registered: number;
  skipped: number;
  failed: number;
  registeredBots: Array<{
    id: string;
    name: string;
    lobbyName: string;
  }>;
  errors: Array<{
    lobbyName: string;
    error: string;
  }>;
}

/**
 * Parse .env file from a directory
 */
function parseEnvFile(installDir: string): Record<string, string> {
  const envPath = path.join(installDir, '.env');
  const envConfig: Record<string, string> = {};

  if (!fs.existsSync(envPath)) {
    return envConfig;
  }

  try {
    const content = fs.readFileSync(envPath, 'utf-8');
    const lines = content.split('\n');

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;

      const eqIndex = trimmed.indexOf('=');
      if (eqIndex === -1) continue;

      const key = trimmed.substring(0, eqIndex).trim();
      let value = trimmed.substring(eqIndex + 1).trim();

      // Strip surrounding quotes if present
      if ((value.startsWith('"') && value.endsWith('"')) ||
          (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }

      envConfig[key] = value;
    }
  } catch (error: any) {
    console.error(`[serverScanService] Failed to parse .env in ${installDir}:`, error.message);
  }

  return envConfig;
}

/**
 * Mask a database URL for display
 */
function maskDatabaseUrl(url: string): string {
  return url.replace(/:([^@]+)@/, ':***@');
}

/**
 * Extract database info from DATABASE_URL
 */
function extractDatabaseInfo(databaseUrl: string): { pgUser?: string; pgDatabase?: string } {
  try {
    const match = databaseUrl.match(/postgres(?:ql)?:\/\/([^:]+):[^@]+@[^\/]+\/(.+?)(?:\?|$)/);
    if (match) {
      return {
        pgUser: match[1],
        pgDatabase: match[2],
      };
    }
  } catch (error: any) {
    console.error('[serverScanService] Failed to extract database info:', error.message);
  }
  return {};
}

/**
 * Check if a bot with this lobby name or install directory is already registered
 */
async function checkIfRegistered(lobbyName: string, installDir: string): Promise<{ isRegistered: boolean; botId?: string }> {
  // Check by lobby name (case-insensitive)
  const byName = await BotModel.findOne(
    { lobbyName: { $regex: new RegExp(`^${lobbyName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i') } },
    { _id: 1 }
  ).lean();

  if (byName) {
    return { isRegistered: true, botId: byName._id };
  }

  // Check by install_dir (exact match)
  const byDir = await BotModel.findOne(
    { installDir },
    { _id: 1 }
  ).lean();

  if (byDir) {
    return { isRegistered: true, botId: byDir._id };
  }

  return { isRegistered: false };
}

/**
 * Scan server for bot instances using PM2
 */
export async function scanServer(telegramId: number): Promise<ScanResult> {
  const scannedBots: ScannedBot[] = [];

  try {
    // Get all PM2 processes
    const output = execSync('pm2 jlist', {
      timeout: 10000,
      stdio: 'pipe',
      encoding: 'utf-8',
    });

    const processes = JSON.parse(output);
    const processedDirs = new Set<string>(); // Avoid duplicates

    for (const proc of processes) {
      const workingDir = proc.pm2_env?.pm_cwd || proc.pm2_env?.cwd;
      if (!workingDir) continue;

      const normalizedDir = path.resolve(workingDir);

      // Skip if already processed
      if (processedDirs.has(normalizedDir)) continue;
      processedDirs.add(normalizedDir);

      // Check if directory has package.json
      const packageJsonPath = path.join(normalizedDir, 'package.json');
      if (!fs.existsSync(packageJsonPath)) continue;

      let packageJsonValid = false;
      let hasTelegrafDependency = false;
      let version: string | undefined;

      try {
        const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf-8'));

        packageJsonValid = true;
        version = packageJson.version;

        // Check for telegraf dependency
        hasTelegrafDependency =
          (packageJson.dependencies && 'telegraf' in packageJson.dependencies) ||
          (packageJson.devDependencies && 'telegraf' in packageJson.devDependencies);
      } catch (error: any) {
        console.error(`[serverScanService] Invalid package.json in ${normalizedDir}`);
        continue;
      }

      // Only include if it has telegraf (likely a bot)
      if (!hasTelegrafDependency) continue;

      // Parse .env file
      const envConfig = parseEnvFile(normalizedDir);
      const warnings: string[] = [];

      // Extract required fields
      const lobbyName = envConfig.LOBBY_NAME || 'Unknown Lobby';
      const botToken = envConfig.BOT_TOKEN || '';
      const databaseUrl = envConfig.DATABASE_URL || '';
      const healthCheckPort = parseInt(envConfig.HEALTH_CHECK_PORT || '5555', 10);
      const dashboardApiKey = envConfig.DASHBOARD_API_KEY || '';

      // Validate required env vars
      const envVarsComplete = !!(botToken && databaseUrl && envConfig.ADMIN_GROUP_CHAT_ID);

      if (!botToken) warnings.push('Missing BOT_TOKEN');
      if (!databaseUrl) warnings.push('Missing DATABASE_URL');
      if (!envConfig.ADMIN_GROUP_CHAT_ID) warnings.push('Missing ADMIN_GROUP_CHAT_ID');

      // Extract database info
      const { pgUser, pgDatabase } = extractDatabaseInfo(databaseUrl);

      // Check if already registered
      const { isRegistered, botId } = await checkIfRegistered(lobbyName, normalizedDir);

      // Find worker process (same directory, different script)
      const workerProc = processes.find((p: any) => {
        const pDir = p.pm2_env?.pm_cwd || p.pm2_env?.cwd;
        return pDir && path.resolve(pDir) === normalizedDir && p.name !== proc.name;
      });

      scannedBots.push({
        id: crypto.randomUUID(),
        lobbyName,
        installDir: normalizedDir,
        pm2ProcessName: proc.name,
        pm2WorkerName: workerProc?.name,
        botTokenPreview: botToken ? botToken.substring(0, 10) + '...' : '',
        databaseUrl: databaseUrl ? maskDatabaseUrl(databaseUrl) : '',
        pgDatabase,
        pgUser,
        healthCheckPort,
        dashboardApiKey: dashboardApiKey || undefined,
        version,
        isAlreadyRegistered: isRegistered,
        existingBotId: botId,
        packageJsonValid,
        hasTelegrafDependency,
        envVarsComplete,
        warnings,
      });
    }
  } catch (error: any) {
    console.error('[serverScanService] Failed to scan server:', error.message);
    throw new Error(`Failed to scan server: ${error.message}`);
  }

  const alreadyRegistered = scannedBots.filter(b => b.isAlreadyRegistered).length;
  const readyToRegister = scannedBots.filter(b => !b.isAlreadyRegistered && b.envVarsComplete).length;

  const scanId = crypto.randomUUID();
  const now = Math.floor(Date.now() / 1000);
  const ttlExpires = now + 3600; // 1 hour TTL

  // Cache scan results
  await ServerScanModel.create({
    _id: scanId,
    scanType: 'pm2',
    scannedAt: now,
    results: scannedBots,
    scannedByTelegramId: telegramId,
    ttlExpiresAt: ttlExpires,
  });

  return {
    id: scanId,
    scannedAt: now,
    totalFound: scannedBots.length,
    alreadyRegistered,
    readyToRegister,
    bots: scannedBots,
  };
}

/**
 * Get cached scan results
 */
export async function getScanResults(scanId: string): Promise<ScanResult | null> {
  const now = Math.floor(Date.now() / 1000);

  const doc = await ServerScanModel.findOne({
    _id: scanId,
    $or: [
      { ttlExpiresAt: { $exists: false } },
      { ttlExpiresAt: { $gt: now } },
    ],
  }).lean();

  if (!doc) return null;

  const bots = doc.results as ScannedBot[];
  const alreadyRegistered = bots.filter(b => b.isAlreadyRegistered).length;
  const readyToRegister = bots.filter(b => !b.isAlreadyRegistered && b.envVarsComplete).length;

  return {
    id: doc._id,
    scannedAt: doc.scannedAt,
    totalFound: bots.length,
    alreadyRegistered,
    readyToRegister,
    bots,
  };
}

/**
 * Bulk register selected bots
 */
export async function bulkRegister(
  scanId: string,
  selectedBotIds: string[],
  telegramId: number
): Promise<BulkRegistrationResult> {
  // Get scan results
  const scanResults = await getScanResults(scanId);
  if (!scanResults) {
    throw new Error('Scan results not found or expired');
  }

  const selectedBots = scanResults.bots.filter(b => selectedBotIds.includes(b.id));
  const registeredBots: Array<{ id: string; name: string; lobbyName: string }> = [];
  const errors: Array<{ lobbyName: string; error: string }> = [];
  let registered = 0;
  let skipped = 0;
  let failed = 0;

  for (const bot of selectedBots) {
    try {
      // Skip if already registered
      if (bot.isAlreadyRegistered) {
        skipped++;
        continue;
      }

      // Skip if incomplete env vars
      if (!bot.envVarsComplete) {
        errors.push({
          lobbyName: bot.lobbyName,
          error: 'Incomplete environment variables',
        });
        failed++;
        continue;
      }

      // Use existing DASHBOARD_API_KEY from .env, or generate and write a new one
      let apiKey: string;
      if (bot.dashboardApiKey) {
        apiKey = bot.dashboardApiKey;
      } else {
        apiKey = crypto.randomBytes(32).toString('hex');
        try {
          const envPath = path.join(bot.installDir, '.env');
          fs.appendFileSync(envPath, `\nDASHBOARD_API_KEY=${apiKey}\n`);
        } catch (err: any) {
          console.error(`[serverScanService] Failed to write DASHBOARD_API_KEY to ${bot.installDir}/.env:`, err.message);
        }
      }
      const botId = crypto.randomUUID();
      const now = Math.floor(Date.now() / 1000);
      const apiUrl = `http://${config.botApiHost}:${bot.healthCheckPort}`;

      // Create bot record
      await BotModel.create({
        _id: botId,
        name: bot.lobbyName,
        lobbyName: bot.lobbyName,
        apiKey,
        apiUrl,
        managed: true,
        installDir: bot.installDir,
        pm2BotName: bot.pm2ProcessName,
        pm2WorkerName: bot.pm2WorkerName || undefined,
        pgDatabase: bot.pgDatabase || undefined,
        pgUser: bot.pgUser || undefined,
        healthCheckPort: bot.healthCheckPort,
        version: bot.version || undefined,
        importSource: 'scan',
        importedAt: now,
        createdAt: now,
        createdBy: telegramId,
        updatedAt: now,
      });

      // Log to audit log
      await AuditLogModel.create({
        _id: crypto.randomUUID(),
        event: 'bot_bulk_registered',
        data: {
          botId,
          lobbyName: bot.lobbyName,
          installDir: bot.installDir,
          scanId,
          registeredBy: telegramId,
        },
        createdAt: now,
      });

      registeredBots.push({
        id: botId,
        name: bot.lobbyName,
        lobbyName: bot.lobbyName,
      });

      registered++;
    } catch (error: any) {
      console.error(`[serverScanService] Failed to register ${bot.lobbyName}:`, error.message);
      errors.push({
        lobbyName: bot.lobbyName,
        error: error.message,
      });
      failed++;
    }
  }

  return {
    success: failed === 0,
    registered,
    skipped,
    failed,
    registeredBots,
    errors,
  };
}
