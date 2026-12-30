// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Bot Lifecycle Service
 * Manages running bot instances: start/stop/restart, logs, config, deletion
 */

import { execSync, execFileSync, spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { BotModel } from '../db/models.js';
import { config } from '../config.js';

export interface Pm2ProcessInfo {
  name: string;
  pid: number;
  status: 'online' | 'stopped' | 'errored' | 'launching' | 'one-launch-status';
  memory: number;
  cpu: number;
  uptime: number;
  restarts: number;
}

export interface ManagedBotInfo {
  id: string;
  installDir: string;
  pm2BotName: string;
  pm2WorkerName: string;
  pgDatabase: string;
  pgUser: string;
}

// Sensitive env keys that should be masked in responses
const SENSITIVE_KEYS = new Set([
  'BOT_TOKEN',
  'DATABASE_URL',
  'REDIS_PASSWORD',
  'DASHBOARD_API_KEY',
  'DASHBOARD_JWT_SECRET',
  'DASHBOARD_ENCRYPTION_KEY',
  'BULL_BOARD_PASSWORD',
]);

/**
 * Get managed bot info from MongoDB
 */
export async function getManagedBotInfo(botId: string): Promise<ManagedBotInfo | null> {
  const doc = await BotModel.findOne(
    { _id: botId, managed: true },
    { installDir: 1, pm2BotName: 1, pm2WorkerName: 1, pgDatabase: 1, pgUser: 1 }
  ).lean();

  if (!doc) return null;

  return {
    id: doc._id,
    installDir: doc.installDir!,
    pm2BotName: doc.pm2BotName!,
    pm2WorkerName: doc.pm2WorkerName!,
    pgDatabase: doc.pgDatabase!,
    pgUser: doc.pgUser!,
  };
}

/**
 * Start a managed bot's PM2 processes
 */
export async function startBot(botId: string): Promise<void> {
  const bot = await getManagedBotInfo(botId);
  if (!bot) throw new Error('Managed bot not found');

  execSync(`pm2 start ecosystem.config.cjs`, {
    cwd: bot.installDir,
    timeout: 30000,
    stdio: 'pipe',
  });

  // Reset status so the UI doesn't show stale state until the next health check
  await BotModel.updateOne({ _id: botId }, {
    $set: { status: 'unknown', updatedAt: Math.floor(Date.now() / 1000) },
  });
}

/**
 * Stop a managed bot's PM2 processes
 */
export async function stopBot(botId: string): Promise<void> {
  const bot = await getManagedBotInfo(botId);
  if (!bot) throw new Error('Managed bot not found');

  try {
    execFileSync('pm2', ['stop', bot.pm2BotName, bot.pm2WorkerName], {
      timeout: 15000,
      stdio: 'pipe',
    });
  } catch {
    // Process may not exist, that's ok
  }

  // Reflect stopped state immediately; next health check will confirm.
  await BotModel.updateOne({ _id: botId }, {
    $set: { status: 'disconnected', updatedAt: Math.floor(Date.now() / 1000) },
  });
}

/**
 * Deactivate a managed bot: set .env flag and stop processes
 */
export async function deactivateBot(botId: string, deactivatedBy?: number): Promise<void> {
  const bot = await getManagedBotInfo(botId);
  if (!bot) throw new Error('Managed bot not found');

  // Set BOT_DEACTIVATED=true in .env
  await updateBotEnvConfig(botId, { BOT_DEACTIVATED: 'true' });

  // Stop PM2 processes
  try {
    execFileSync('pm2', ['stop', bot.pm2BotName, bot.pm2WorkerName], {
      timeout: 15000,
      stdio: 'pipe',
    });
  } catch {
    // Process may not exist, that's ok
  }

  // Health monitor skips deactivated bots, so we must update status here
  // or the UI keeps showing the last-known status (often 'connected') forever.
  await BotModel.updateOne({ _id: botId }, {
    $set: {
      deactivated: true,
      deactivatedAt: Math.floor(Date.now() / 1000),
      deactivatedBy: deactivatedBy || undefined,
      status: 'disconnected',
      updatedAt: Math.floor(Date.now() / 1000),
    },
  });
}

/**
 * Activate a managed bot: remove .env flag (does NOT auto-start)
 */
export async function activateBot(botId: string): Promise<void> {
  const bot = await getManagedBotInfo(botId);
  if (!bot) throw new Error('Managed bot not found');

  // Set BOT_DEACTIVATED=false in .env
  await updateBotEnvConfig(botId, { BOT_DEACTIVATED: 'false' });

  // Bot is activated but not auto-started; status remains disconnected
  // until the operator starts it (which sets it to 'unknown').
  await BotModel.updateOne({ _id: botId }, {
    $set: {
      deactivated: false,
      status: 'disconnected',
      updatedAt: Math.floor(Date.now() / 1000),
    },
    $unset: {
      deactivatedAt: '',
      deactivatedBy: '',
    },
  });
}

/**
 * Check if a bot is deactivated
 */
export async function isBotDeactivated(botId: string): Promise<boolean> {
  const doc = await BotModel.findOne({ _id: botId }, { deactivated: 1 }).lean();
  return doc?.deactivated === true;
}

/**
 * Restart a managed bot's PM2 processes
 */
export async function restartBot(botId: string): Promise<void> {
  const bot = await getManagedBotInfo(botId);
  if (!bot) throw new Error('Managed bot not found');

  execSync(`pm2 restart ecosystem.config.cjs`, {
    cwd: bot.installDir,
    timeout: 30000,
    stdio: 'pipe',
  });

  // Reset status so the UI doesn't show stale state until the next health check
  await BotModel.updateOne({ _id: botId }, {
    $set: { status: 'unknown', updatedAt: Math.floor(Date.now() / 1000) },
  });
}

/**
 * Get PM2 process status for a managed bot
 */
export async function getBotProcessStatus(botId: string): Promise<{
  bot: Pm2ProcessInfo | null;
  workers: Pm2ProcessInfo[];
}> {
  const managedBot = await getManagedBotInfo(botId);
  if (!managedBot) throw new Error('Managed bot not found');

  try {
    const output = execSync('pm2 jlist', { timeout: 10000, stdio: 'pipe' }).toString();
    const processes = JSON.parse(output) as any[];

    let botProcess: Pm2ProcessInfo | null = null;
    const workers: Pm2ProcessInfo[] = [];

    for (const proc of processes) {
      if (proc.name === managedBot.pm2BotName) {
        botProcess = mapPm2Process(proc);
      } else if (proc.name === managedBot.pm2WorkerName) {
        workers.push(mapPm2Process(proc));
      }
    }

    return { bot: botProcess, workers };
  } catch {
    return { bot: null, workers: [] };
  }
}

function mapPm2Process(proc: any): Pm2ProcessInfo {
  return {
    name: proc.name,
    pid: proc.pid,
    status: proc.pm2_env?.status || 'stopped',
    memory: proc.monit?.memory || 0,
    cpu: proc.monit?.cpu || 0,
    uptime: proc.pm2_env?.pm_uptime ? Date.now() - proc.pm2_env.pm_uptime : 0,
    restarts: proc.pm2_env?.restart_time || 0,
  };
}

/**
 * Get bot logs
 */
export async function getBotLogs(
  botId: string,
  logType: 'bot-out' | 'bot-error' | 'worker-out' | 'worker-error',
  lines: number = 200
): Promise<string> {
  // Validate logType against allowlist to prevent path traversal
  const VALID_LOG_TYPES = ['bot-out', 'bot-error', 'worker-out', 'worker-error'];
  if (!VALID_LOG_TYPES.includes(logType)) {
    throw new Error('Invalid log type');
  }

  // Clamp lines to reasonable bounds
  lines = Math.min(Math.max(lines, 1), 10000);

  const bot = await getManagedBotInfo(botId);
  if (!bot) throw new Error('Managed bot not found');

  const logFile = path.join(bot.installDir, 'logs', `${logType}.log`);

  // Verify resolved path is within bot directory
  const resolvedPath = path.resolve(logFile);
  const botDir = path.resolve(bot.installDir);
  if (!resolvedPath.startsWith(botDir + path.sep)) {
    throw new Error('Invalid log path');
  }

  if (!fs.existsSync(logFile)) {
    return '';
  }

  try {
    const content = fs.readFileSync(logFile, 'utf-8');
    const allLines = content.split('\n');
    return allLines.slice(-lines).join('\n');
  } catch {
    return '';
  }
}

/**
 * Get bot .env config (with sensitive values masked)
 */
export async function getBotEnvConfig(botId: string): Promise<Record<string, string>> {
  const bot = await getManagedBotInfo(botId);
  if (!bot) throw new Error('Managed bot not found');

  const envPath = path.join(bot.installDir, '.env');
  if (!fs.existsSync(envPath)) {
    return {};
  }

  const content = fs.readFileSync(envPath, 'utf-8');
  const envConfig: Record<string, string> = {};

  for (const line of content.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    const eqIndex = trimmed.indexOf('=');
    if (eqIndex === -1) continue;

    const key = trimmed.substring(0, eqIndex).trim();
    const value = trimmed.substring(eqIndex + 1).trim();

    envConfig[key] = SENSITIVE_KEYS.has(key) ? '***' : value;
  }

  return envConfig;
}

/**
 * Update bot .env config entries
 */
export async function updateBotEnvConfig(botId: string, updates: Record<string, string>): Promise<void> {
  const bot = await getManagedBotInfo(botId);
  if (!bot) throw new Error('Managed bot not found');

  const envPath = path.join(bot.installDir, '.env');
  if (!fs.existsSync(envPath)) {
    throw new Error('.env file not found');
  }

  const content = fs.readFileSync(envPath, 'utf-8');
  const lines = content.split('\n');
  const updatedKeys = new Set<string>();

  // Update existing lines
  const newLines = lines.map(line => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) return line;

    const eqIndex = trimmed.indexOf('=');
    if (eqIndex === -1) return line;

    const key = trimmed.substring(0, eqIndex).trim();
    if (key in updates) {
      updatedKeys.add(key);
      return `${key}=${updates[key]}`;
    }
    return line;
  });

  // Add new keys that weren't in the file
  for (const [key, value] of Object.entries(updates)) {
    if (!updatedKeys.has(key)) {
      newLines.push(`${key}=${value}`);
    }
  }

  fs.writeFileSync(envPath, newLines.join('\n'));
}

/**
 * Run database migrations for a managed bot
 */
export async function runBotMigrations(botId: string): Promise<string> {
  const bot = await getManagedBotInfo(botId);
  if (!bot) throw new Error('Managed bot not found');

  // migrate.js writes progress to stderr, so we need to capture both streams
  const result = spawnSync('node', ['-r', 'dotenv/config', 'scripts/migrate.js'], {
    cwd: bot.installDir,
    timeout: 60000,
    stdio: 'pipe',
    env: { ...process.env, NODE_ENV: 'production' },
  });

  // Combine stdout and stderr (migrate.js uses stderr for all output)
  const stdout = result.stdout?.toString() || '';
  const stderr = result.stderr?.toString() || '';
  const output = (stderr + stdout).trim();

  if (result.status !== 0) {
    const error = new Error(`Migration exited with code ${result.status}`);
    (error as any).stderr = stderr;
    (error as any).stdout = stdout;
    throw error;
  }

  return output || 'Migrations completed (no output)';
}

/**
 * Fully delete a managed bot
 */
export async function deleteFullBot(
  botId: string,
  options: { dropDatabase?: boolean; removeFiles?: boolean } = {}
): Promise<void> {
  const bot = await getManagedBotInfo(botId);
  if (!bot) throw new Error('Managed bot not found');

  // Step 1: Stop PM2 processes
  try {
    execFileSync('pm2', ['delete', bot.pm2BotName], { timeout: 15000, stdio: 'pipe' });
  } catch { /* may not exist */ }
  try {
    execFileSync('pm2', ['delete', bot.pm2WorkerName], { timeout: 15000, stdio: 'pipe' });
  } catch { /* may not exist */ }

  // Step 2: Drop PostgreSQL database if requested
  if (options.dropDatabase && config.postgresSuperuserUrl) {
    try {
      const { default: pg } = await import('pg');
      const client = new pg.Client({ connectionString: config.postgresSuperuserUrl });
      await client.connect();

      await client.query(`
        SELECT pg_terminate_backend(pid)
        FROM pg_stat_activity
        WHERE datname = $1 AND pid <> pg_backend_pid()
      `, [bot.pgDatabase]);

      await client.query(`DROP DATABASE IF EXISTS ${client.escapeIdentifier(bot.pgDatabase)}`);
      await client.query(`DROP USER IF EXISTS ${client.escapeIdentifier(bot.pgUser)}`);
      await client.end();
    } catch (error) {
      console.error(`[Lifecycle] Failed to drop database ${bot.pgDatabase}:`, error);
    }
  }

  // Step 3: Remove files if requested
  if (options.removeFiles && bot.installDir) {
    try {
      fs.rmSync(bot.installDir, { recursive: true, force: true });
    } catch (error) {
      console.error(`[Lifecycle] Failed to remove directory ${bot.installDir}:`, error);
    }
  }

  // Step 4: Delete from dashboard MongoDB
  await BotModel.deleteOne({ _id: botId });
}
