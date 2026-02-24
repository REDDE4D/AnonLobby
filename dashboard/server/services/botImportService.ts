/**
 * Bot Import Service
 * Handles converting unmanaged bots to managed and validating bot directories
 */

import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { getDatabase } from '../db/index.js';
import { config } from '../config.js';
import crypto from 'crypto';

export interface BotDirectoryValidation {
  valid: boolean;
  errors: string[];
  warnings: string[];
  metadata?: {
    hasPackageJson: boolean;
    hasEnvFile: boolean;
    hasEcosystemConfig: boolean;
    hasTelegrafDependency: boolean;
    lobbyName?: string;
    botUsername?: string;
  };
}

export interface Pm2ProcessMatch {
  name: string;
  pmId: number;
  pid: number;
  status: string;
  workingDir: string;
  scriptName: string;
}

export interface ConversionResult {
  success: boolean;
  botId: string;
  message: string;
  pm2Processes?: {
    bot?: Pm2ProcessMatch;
    worker?: Pm2ProcessMatch;
    bullboard?: Pm2ProcessMatch;
  };
}

/**
 * Validate a bot installation directory
 */
export function validateBotDirectory(installDir: string): BotDirectoryValidation {
  const errors: string[] = [];
  const warnings: string[] = [];
  const metadata: BotDirectoryValidation['metadata'] = {
    hasPackageJson: false,
    hasEnvFile: false,
    hasEcosystemConfig: false,
    hasTelegrafDependency: false,
  };

  // Check directory exists
  if (!fs.existsSync(installDir)) {
    errors.push('Directory does not exist');
    return { valid: false, errors, warnings };
  }

  // Check if it's a directory
  if (!fs.statSync(installDir).isDirectory()) {
    errors.push('Path is not a directory');
    return { valid: false, errors, warnings };
  }

  // Check for package.json
  const packageJsonPath = path.join(installDir, 'package.json');
  if (!fs.existsSync(packageJsonPath)) {
    errors.push('package.json not found');
  } else {
    metadata.hasPackageJson = true;

    try {
      const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf-8'));

      // Check for telegraf dependency
      const hasTelegraf =
        (packageJson.dependencies && 'telegraf' in packageJson.dependencies) ||
        (packageJson.devDependencies && 'telegraf' in packageJson.devDependencies);

      if (!hasTelegraf) {
        errors.push('telegraf dependency not found in package.json');
      } else {
        metadata.hasTelegrafDependency = true;
      }
    } catch (error: any) {
      errors.push(`Failed to parse package.json: ${error.message}`);
    }
  }

  // Check for .env file
  const envPath = path.join(installDir, '.env');
  if (!fs.existsSync(envPath)) {
    errors.push('.env file not found');
  } else {
    metadata.hasEnvFile = true;

    try {
      const envContent = fs.readFileSync(envPath, 'utf-8');
      const lines = envContent.split('\n');

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;

        const eqIndex = trimmed.indexOf('=');
        if (eqIndex === -1) continue;

        const key = trimmed.substring(0, eqIndex).trim();
        const value = trimmed.substring(eqIndex + 1).trim();

        if (key === 'LOBBY_NAME') {
          metadata.lobbyName = value;
        }
      }

      // Check for required env vars
      const requiredVars = ['BOT_TOKEN', 'DATABASE_URL', 'ADMIN_GROUP_CHAT_ID'];
      const missingVars: string[] = [];

      for (const requiredVar of requiredVars) {
        const found = lines.some(line => {
          const trimmed = line.trim();
          return trimmed.startsWith(`${requiredVar}=`);
        });

        if (!found) {
          missingVars.push(requiredVar);
        }
      }

      if (missingVars.length > 0) {
        errors.push(`Missing required environment variables: ${missingVars.join(', ')}`);
      }
    } catch (error: any) {
      errors.push(`Failed to read .env file: ${error.message}`);
    }
  }

  // Check for ecosystem.config.cjs
  const ecosystemPath = path.join(installDir, 'ecosystem.config.cjs');
  if (!fs.existsSync(ecosystemPath)) {
    warnings.push('ecosystem.config.cjs not found (PM2 auto-detection will be limited)');
  } else {
    metadata.hasEcosystemConfig = true;
  }

  // Check for dist/ directory (compiled code)
  const distPath = path.join(installDir, 'dist');
  if (!fs.existsSync(distPath)) {
    warnings.push('dist/ directory not found (bot may need to be built first)');
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    metadata,
  };
}

/**
 * Detect PM2 processes for a bot installation directory
 */
export function detectPm2Processes(installDir: string): Pm2ProcessMatch[] {
  try {
    const output = execSync('pm2 jlist', {
      timeout: 10000,
      stdio: 'pipe',
      encoding: 'utf-8',
    });

    const processes = JSON.parse(output);
    const matches: Pm2ProcessMatch[] = [];

    // Normalize paths for comparison
    const normalizedInstallDir = path.resolve(installDir);

    for (const proc of processes) {
      const procDir = proc.pm2_env?.pm_cwd || proc.pm2_env?.cwd;
      if (!procDir) continue;

      const normalizedProcDir = path.resolve(procDir);

      // Match if working directory matches
      if (normalizedProcDir === normalizedInstallDir) {
        matches.push({
          name: proc.name,
          pmId: proc.pm_id,
          pid: proc.pid,
          status: proc.pm2_env?.status || 'unknown',
          workingDir: procDir,
          scriptName: proc.pm2_env?.pm_exec_path || proc.pm2_env?.script || 'unknown',
        });
      }
    }

    return matches;
  } catch (error: any) {
    // PM2 may not be running or installed
    console.error('[botImportService] Failed to detect PM2 processes:', error.message);
    return [];
  }
}

/**
 * Convert an unmanaged bot to managed status
 */
export function convertToManaged(
  botId: string,
  installDir: string,
  telegramId: number
): ConversionResult {
  const db = getDatabase();

  // Verify bot exists and is unmanaged
  const bot = db.prepare(`
    SELECT id, managed FROM bots WHERE id = ?
  `).get(botId) as any;

  if (!bot) {
    return {
      success: false,
      botId,
      message: 'Bot not found',
    };
  }

  if (bot.managed === 1) {
    return {
      success: false,
      botId,
      message: 'Bot is already managed',
    };
  }

  // Validate directory
  const validation = validateBotDirectory(installDir);
  if (!validation.valid) {
    return {
      success: false,
      botId,
      message: `Directory validation failed: ${validation.errors.join(', ')}`,
    };
  }

  // Detect PM2 processes
  const pm2Processes = detectPm2Processes(installDir);

  // Try to identify bot, worker, and bullboard processes
  const botProcess = pm2Processes.find(p =>
    p.scriptName.includes('dist/bot/index.js') || p.name.includes('bot') && !p.name.includes('worker')
  );
  const workerProcess = pm2Processes.find(p =>
    p.scriptName.includes('dist/workers/relayWorker.js') || p.name.includes('worker')
  );
  const bullboardProcess = pm2Processes.find(p =>
    p.scriptName.includes('dist/workers/bullBoardServer.js') || p.name.includes('bullboard')
  );

  // Extract database info and API config from .env
  const envPath = path.join(installDir, '.env');
  let pgDatabase: string | null = null;
  let pgUser: string | null = null;
  let dashboardApiKey: string | null = null;
  let healthCheckPort = 5555;

  try {
    const envContent = fs.readFileSync(envPath, 'utf-8');
    const lines = envContent.split('\n');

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

      if (key === 'DATABASE_URL') {
        // Parse postgres://user:password@host:port/database
        const match = value.match(/postgres(?:ql)?:\/\/([^:]+):[^@]+@[^\/]+\/(.+?)(?:\?|$)/);
        if (match) {
          pgUser = match[1];
          pgDatabase = match[2];
        }
      } else if (key === 'DASHBOARD_API_KEY') {
        dashboardApiKey = value;
      } else if (key === 'HEALTH_CHECK_PORT') {
        healthCheckPort = parseInt(value, 10) || 5555;
      }
    }
  } catch (error: any) {
    console.error('[botImportService] Failed to parse .env:', error.message);
  }

  // Use existing DASHBOARD_API_KEY or generate and write a new one
  let apiKey: string;
  if (dashboardApiKey) {
    apiKey = dashboardApiKey;
  } else {
    apiKey = crypto.randomBytes(32).toString('hex');
    try {
      fs.appendFileSync(envPath, `\nDASHBOARD_API_KEY=${apiKey}\n`);
    } catch (err: any) {
      console.error(`[botImportService] Failed to write DASHBOARD_API_KEY to ${envPath}:`, err.message);
    }
  }
  const apiUrl = `http://${config.botApiHost}:${healthCheckPort}`;

  // Update bot record
  const now = Math.floor(Date.now() / 1000);
  db.prepare(`
    UPDATE bots
    SET
      managed = 1,
      install_dir = ?,
      pm2_bot_name = ?,
      pm2_worker_name = ?,
      pg_database = ?,
      pg_user = ?,
      api_url = ?,
      api_key = ?,
      health_check_port = ?,
      import_source = 'conversion',
      imported_at = ?,
      updated_at = ?
    WHERE id = ?
  `).run(
    installDir,
    botProcess?.name || null,
    workerProcess?.name || null,
    pgDatabase,
    pgUser,
    apiUrl,
    apiKey,
    healthCheckPort,
    now,
    now,
    botId
  );

  // Log to audit log
  db.prepare(`
    INSERT INTO audit_log (id, event, data, created_at)
    VALUES (?, 'bot_converted_to_managed', ?, ?)
  `).run(
    crypto.randomUUID(),
    JSON.stringify({
      botId,
      installDir,
      pm2BotName: botProcess?.name || null,
      pm2WorkerName: workerProcess?.name || null,
      convertedBy: telegramId,
    }),
    now
  );

  return {
    success: true,
    botId,
    message: `Bot converted to managed status. ${pm2Processes.length} PM2 process(es) detected.`,
    pm2Processes: {
      bot: botProcess,
      worker: workerProcess,
      bullboard: bullboardProcess,
    },
  };
}
