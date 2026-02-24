/**
 * Bot Lifecycle Service
 * Manages running bot instances: start/stop/restart, logs, config, deletion
 */

import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { getDatabase } from '../db/index.js';
import { config } from '../config.js';
import {
  encryptToString,
  decryptFromString,
  isEncryptionConfigured,
} from './encryptionService.js';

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
 * Get managed bot info from SQLite
 */
export function getManagedBotInfo(botId: string): ManagedBotInfo | null {
  const db = getDatabase();
  const row = db.prepare(`
    SELECT id, install_dir, pm2_bot_name, pm2_worker_name, pg_database, pg_user
    FROM bots WHERE id = ? AND managed = 1
  `).get(botId) as any;

  if (!row) return null;

  return {
    id: row.id,
    installDir: row.install_dir,
    pm2BotName: row.pm2_bot_name,
    pm2WorkerName: row.pm2_worker_name,
    pgDatabase: row.pg_database,
    pgUser: row.pg_user,
  };
}

/**
 * Start a managed bot's PM2 processes
 */
export function startBot(botId: string): void {
  const bot = getManagedBotInfo(botId);
  if (!bot) throw new Error('Managed bot not found');

  execSync(`pm2 start ecosystem.config.cjs`, {
    cwd: bot.installDir,
    timeout: 30000,
    stdio: 'pipe',
  });
}

/**
 * Stop a managed bot's PM2 processes
 */
export function stopBot(botId: string): void {
  const bot = getManagedBotInfo(botId);
  if (!bot) throw new Error('Managed bot not found');

  try {
    execSync(`pm2 stop ${bot.pm2BotName} ${bot.pm2WorkerName}`, {
      timeout: 15000,
      stdio: 'pipe',
    });
  } catch {
    // Process may not exist, that's ok
  }
}

/**
 * Restart a managed bot's PM2 processes
 */
export function restartBot(botId: string): void {
  const bot = getManagedBotInfo(botId);
  if (!bot) throw new Error('Managed bot not found');

  execSync(`pm2 restart ecosystem.config.cjs`, {
    cwd: bot.installDir,
    timeout: 30000,
    stdio: 'pipe',
  });
}

/**
 * Get PM2 process status for a managed bot
 */
export function getBotProcessStatus(botId: string): {
  bot: Pm2ProcessInfo | null;
  workers: Pm2ProcessInfo[];
} {
  const managedBot = getManagedBotInfo(botId);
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
export function getBotLogs(
  botId: string,
  logType: 'bot-out' | 'bot-error' | 'worker-out' | 'worker-error',
  lines: number = 200
): string {
  const bot = getManagedBotInfo(botId);
  if (!bot) throw new Error('Managed bot not found');

  const logFile = path.join(bot.installDir, 'logs', `${logType}.log`);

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
export function getBotEnvConfig(botId: string): Record<string, string> {
  const bot = getManagedBotInfo(botId);
  if (!bot) throw new Error('Managed bot not found');

  const envPath = path.join(bot.installDir, '.env');
  if (!fs.existsSync(envPath)) {
    return {};
  }

  const content = fs.readFileSync(envPath, 'utf-8');
  const config: Record<string, string> = {};

  for (const line of content.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    const eqIndex = trimmed.indexOf('=');
    if (eqIndex === -1) continue;

    const key = trimmed.substring(0, eqIndex).trim();
    const value = trimmed.substring(eqIndex + 1).trim();

    config[key] = SENSITIVE_KEYS.has(key) ? '***' : value;
  }

  return config;
}

/**
 * Update bot .env config entries
 */
export function updateBotEnvConfig(botId: string, updates: Record<string, string>): void {
  const bot = getManagedBotInfo(botId);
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
export function runBotMigrations(botId: string): string {
  const bot = getManagedBotInfo(botId);
  if (!bot) throw new Error('Managed bot not found');

  const output = execSync('node -r dotenv/config scripts/migrate.js', {
    cwd: bot.installDir,
    timeout: 60000,
    stdio: 'pipe',
    env: { ...process.env, NODE_ENV: 'production' },
  });

  return output.toString();
}

/**
 * Fully delete a managed bot
 */
export async function deleteFullBot(
  botId: string,
  options: { dropDatabase?: boolean; removeFiles?: boolean } = {}
): Promise<void> {
  const bot = getManagedBotInfo(botId);
  if (!bot) throw new Error('Managed bot not found');

  // Step 1: Stop PM2 processes
  try {
    execSync(`pm2 delete ${bot.pm2BotName}`, { timeout: 15000, stdio: 'pipe' });
  } catch { /* may not exist */ }
  try {
    execSync(`pm2 delete ${bot.pm2WorkerName}`, { timeout: 15000, stdio: 'pipe' });
  } catch { /* may not exist */ }

  // Step 2: Drop PostgreSQL database if requested
  if (options.dropDatabase && config.postgresSuperuserUrl) {
    try {
      const { default: pg } = await import('pg');
      const client = new pg.Client({ connectionString: config.postgresSuperuserUrl });
      await client.connect();

      // Terminate existing connections
      await client.query(`
        SELECT pg_terminate_backend(pid)
        FROM pg_stat_activity
        WHERE datname = $1 AND pid <> pg_backend_pid()
      `, [bot.pgDatabase]);

      await client.query(`DROP DATABASE IF EXISTS "${bot.pgDatabase}"`);
      await client.query(`DROP USER IF EXISTS "${bot.pgUser}"`);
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

  // Step 4: Delete from dashboard SQLite
  const db = getDatabase();
  db.prepare('DELETE FROM bots WHERE id = ?').run(botId);
}
