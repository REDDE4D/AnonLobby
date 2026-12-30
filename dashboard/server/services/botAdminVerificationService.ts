// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Bot Admin Verification Service
 * Queries each bot's PostgreSQL database to check if a Telegram ID has admin role
 */

import { readFileSync, existsSync } from 'fs';
import { join } from 'path';
import { BotModel } from '../db/models.js';
import { config } from '../config.js';
import { decryptFromString, isEncryptionConfigured } from './encryptionService.js';

// Cache PG pools per bot to avoid creating new connections each time
const pgPools = new Map<string, any>();

/**
 * Get or create a PG pool for a managed bot's database
 * Tries the bot's own DATABASE_URL first, then falls back to superuser URL
 */
async function getPoolForBot(pgDatabase: string, installDir?: string): Promise<any> {
  const cacheKey = installDir || pgDatabase;
  if (pgPools.has(cacheKey)) {
    return pgPools.get(cacheKey)!;
  }

  const { default: pg } = await import('pg');

  // Try to read the bot's own DATABASE_URL from its .env file
  if (installDir) {
    const envPath = join(installDir, '.env');
    if (existsSync(envPath)) {
      try {
        const envContent = readFileSync(envPath, 'utf8');
        const match = envContent.match(/^DATABASE_URL=(.+)$/m);
        if (match) {
          const dbUrl = match[1].trim();
          const pool = new pg.Pool({
            connectionString: dbUrl,
            max: 2,
            idleTimeoutMillis: 60000,
            connectionTimeoutMillis: 10000,
          });
          pgPools.set(cacheKey, pool);
          return pool;
        }
      } catch { /* fall through to superuser URL */ }
    }
  }

  // Fallback to superuser URL with the given database name
  if (!config.postgresSuperuserUrl) {
    throw new Error('POSTGRES_SUPERUSER_URL not configured and no bot .env found');
  }

  const superUrl = new URL(config.postgresSuperuserUrl);
  const pool = new pg.Pool({
    host: superUrl.hostname,
    port: parseInt(superUrl.port || '5432'),
    user: superUrl.username,
    password: superUrl.password,
    database: pgDatabase,
    max: 2,
    idleTimeoutMillis: 60000,
    connectionTimeoutMillis: 10000,
  });

  pgPools.set(cacheKey, pool);
  return pool;
}

/**
 * Check if a Telegram ID is admin in a specific managed bot
 */
async function checkAdminInManagedBot(telegramId: number, pgDatabase: string, installDir?: string): Promise<boolean> {
  try {
    const pool = await getPoolForBot(pgDatabase, installDir);

    // Try new role system first (role_id + roles table)
    // hierarchy_level >= 50 allows both mods and admins to access the dashboard
    const result = await pool.query(
      `SELECT u.telegram_id FROM users u
       JOIN roles r ON u.role_id = r.id
       WHERE u.telegram_id = $1 AND r.hierarchy_level >= 50
       LIMIT 1`,
      [telegramId]
    );

    if (result.rows.length > 0) return true;

    // Fallback to legacy role ENUM column
    const legacyResult = await pool.query(
      `SELECT telegram_id FROM users
       WHERE telegram_id = $1 AND role IN ('admin', 'mod')
       LIMIT 1`,
      [telegramId]
    );

    return legacyResult.rows.length > 0;
  } catch (error) {
    console.error(`[BotAdminVerify] Failed to check admin in DB ${pgDatabase}:`, error);
    return false;
  }
}

/**
 * Check if a Telegram ID is admin via unmanaged bot's API
 */
async function checkAdminViaApi(telegramId: number, bot: any): Promise<boolean> {
  try {
    const apiKey = bot.apiKeyEncrypted && isEncryptionConfigured()
      ? decryptFromString(bot.apiKey)
      : bot.apiKey;

    const response = await fetch(`${bot.apiUrl}/api/users/admin-check/${telegramId}`, {
      headers: {
        'X-Dashboard-API-Key': apiKey,
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(5000),
    });

    if (!response.ok) return false;
    const data = await response.json() as { isAdmin?: boolean };
    return data.isAdmin === true;
  } catch (error) {
    console.error(`[BotAdminVerify] Failed to check admin via API for bot ${bot._id}:`, error);
    return false;
  }
}

/**
 * Find all bots where a Telegram ID is admin
 * Returns list of { botId, botName } for each bot where the user has admin role
 */
export async function findAdminBots(telegramId: number): Promise<{ botId: string; botName: string }[]> {
  const bots = await BotModel.find(
    { status: { $ne: 'disconnected' } },
    { _id: 1, name: 1, lobbyName: 1, managed: 1, pgDatabase: 1, installDir: 1, apiUrl: 1, apiKey: 1, apiKeyEncrypted: 1 }
  ).lean();

  const results: { botId: string; botName: string }[] = [];

  // Check each bot in parallel
  // Prefer API check (works regardless of DB location), fall back to direct DB for local databases
  const checks = bots.map(async (bot) => {
    let isAdmin = false;

    if (bot.apiUrl) {
      // Try API check first (works for all bots regardless of DB location)
      isAdmin = await checkAdminViaApi(telegramId, bot);
    }

    if (!isAdmin && bot.managed && bot.pgDatabase) {
      // Fallback: direct DB query using bot's own DATABASE_URL or superuser connection
      isAdmin = await checkAdminInManagedBot(telegramId, bot.pgDatabase, bot.installDir);
    }

    if (isAdmin) {
      results.push({
        botId: bot._id,
        botName: bot.lobbyName || bot.name,
      });
    }
  });

  await Promise.allSettled(checks);
  return results;
}

/**
 * Clean up all cached PG pools (for graceful shutdown)
 */
export async function closeBotAdminPools(): Promise<void> {
  for (const [db, pool] of pgPools) {
    try {
      await pool.end();
    } catch { /* ignore */ }
  }
  pgPools.clear();
}
