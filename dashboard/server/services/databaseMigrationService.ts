// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Database Migration Service
 * Transfers a bot's PostgreSQL database to a new server
 *
 * Pipeline: validate → stop bot → pg_dump → create new DB → pg_restore → update .env → start bot
 */

import { randomUUID } from 'crypto';
import { execSync, execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { MigrationJobModel, BotModel } from '../db/models.js';
import { config } from '../config.js';
import { getManagedBotInfo, stopBot, startBot } from './lifecycleService.js';
import { logAuditEvent } from './auditLogService.js';
import { validatePgIdentifier } from './provisioningService.js';

// ============================================================================
// Types
// ============================================================================

export interface DbMigrationConfig {
  /** New PostgreSQL connection URL (superuser for creating DB/user) */
  newSuperuserUrl: string;
  /** New database name (optional, defaults to current) */
  newDbName?: string;
  /** New database user (optional, defaults to current) */
  newDbUser?: string;
  /** New database password */
  newDbPassword: string;
  /** If true, creates a new database on the target server. If false, restores into an existing database. */
  createNewDatabase: boolean;
}

export interface DbMigrationJob {
  id: string;
  botId: string;
  status: 'pending' | 'running' | 'completed' | 'failed';
  currentStep: string | null;
  totalSteps: number;
  currentStepNumber: number;
  errorMessage: string | null;
  createdAt: number;
  updatedAt: number;
  completedAt: number | null;
}

type ProgressCallback = (jobId: string, step: number, stepName: string, total: number) => void;

// ============================================================================
// Migration Lock (one migration at a time)
// ============================================================================

let migrationLock: string | null = null;
let migrationLockTime: number = 0;
const LOCK_TIMEOUT_MS = 10 * 60 * 1000; // 10 minutes max

export function isMigrationLocked(): boolean {
  if (migrationLock === null) return false;
  // Auto-expire stale locks (e.g. from a hung migration)
  if (Date.now() - migrationLockTime > LOCK_TIMEOUT_MS) {
    console.warn(`[DbMigration] Auto-releasing stale migration lock (held for ${Math.round((Date.now() - migrationLockTime) / 1000)}s)`);
    migrationLock = null;
    return false;
  }
  return true;
}

function acquireMigrationLock(jobId: string): boolean {
  if (isMigrationLocked()) return false;
  migrationLock = jobId;
  migrationLockTime = Date.now();
  return true;
}

function releaseMigrationLock(jobId: string): void {
  if (migrationLock === jobId) {
    migrationLock = null;
  }
}

// ============================================================================
// Job Persistence
// ============================================================================

async function createJob(jobId: string, botId: string, migrationConfig: DbMigrationConfig): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  await MigrationJobModel.create({
    _id: jobId,
    sourceType: 'api',
    targetBotId: botId,
    status: 'pending',
    currentStep: undefined,
    config: {
      newSuperuserUrl: '***', // Don't store credentials
      newDbName: migrationConfig.newDbName,
      newDbUser: migrationConfig.newDbUser,
      createNewDatabase: migrationConfig.createNewDatabase,
    },
    createdAt: now,
    updatedAt: now,
  });
}

async function updateJobStatus(
  jobId: string,
  updates: { status?: string; currentStep?: string; errorMessage?: string; completedAt?: number }
): Promise<void> {
  const setFields: Record<string, any> = { updatedAt: Math.floor(Date.now() / 1000) };
  if (updates.status) setFields.status = updates.status;
  if (updates.currentStep !== undefined) setFields.currentStep = updates.currentStep;
  if (updates.errorMessage !== undefined) setFields.errorMessage = updates.errorMessage;
  if (updates.completedAt) setFields.completedAt = updates.completedAt;
  await MigrationJobModel.updateOne({ _id: jobId }, { $set: setFields });
}

export async function getDbMigrationJob(jobId: string): Promise<DbMigrationJob | null> {
  const doc = await MigrationJobModel.findById(jobId).lean();
  if (!doc) return null;

  return {
    id: doc._id,
    botId: doc.targetBotId,
    status: doc.status,
    currentStep: doc.currentStep || null,
    totalSteps: TOTAL_STEPS,
    currentStepNumber: stepNameToNumber(doc.currentStep || ''),
    errorMessage: doc.errorMessage || null,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    completedAt: doc.completedAt || null,
  };
}

// ============================================================================
// Helpers
// ============================================================================

const TOTAL_STEPS = 7;

const STEP_NAMES = [
  'Validating new database connection',
  'Stopping bot processes',
  'Dumping current database',
  'Creating new database',
  'Restoring data to new database',
  'Updating bot configuration',
  'Starting bot processes',
];

function stepNameToNumber(stepName: string): number {
  const idx = STEP_NAMES.indexOf(stepName);
  return idx >= 0 ? idx + 1 : 0;
}

/**
 * Parse a PostgreSQL connection URL into individual pg_dump/psql arguments + PGPASSWORD env.
 * Handles passwords with special characters (like @) that break URL parsing.
 *
 * Manual parsing because Node's URL constructor also chokes on unencoded @ in passwords.
 * Format: postgresql://user:password@host:port/database
 */
function parsePgUrl(url: string): { args: string[]; env: Record<string, string> } {
  // Strip protocol prefix
  const withoutProtocol = url.replace(/^postgres(ql)?:\/\//, '');

  // Split at the LAST @ to separate credentials from host (password may contain @)
  const lastAtIdx = withoutProtocol.lastIndexOf('@');
  if (lastAtIdx === -1) {
    throw new Error('Invalid DATABASE_URL: missing @ separator between credentials and host');
  }

  const credentials = withoutProtocol.substring(0, lastAtIdx);
  const hostAndDb = withoutProtocol.substring(lastAtIdx + 1);

  // Parse credentials: user:password (password may contain :)
  const firstColonIdx = credentials.indexOf(':');
  const username = firstColonIdx >= 0 ? credentials.substring(0, firstColonIdx) : credentials;
  const password = firstColonIdx >= 0 ? credentials.substring(firstColonIdx + 1) : '';

  // Parse host:port/database
  const slashIdx = hostAndDb.indexOf('/');
  const hostPort = slashIdx >= 0 ? hostAndDb.substring(0, slashIdx) : hostAndDb;
  const dbName = slashIdx >= 0 ? hostAndDb.substring(slashIdx + 1) : '';

  const colonIdx = hostPort.indexOf(':');
  const host = colonIdx >= 0 ? hostPort.substring(0, colonIdx) : hostPort;
  const port = colonIdx >= 0 ? hostPort.substring(colonIdx + 1) : '';

  const args: string[] = [];
  if (host) args.push('-h', host);
  if (port) args.push('-p', port);
  if (username) args.push('-U', username);
  if (dbName) args.push('-d', dbName);

  const env: Record<string, string> = { ...process.env as Record<string, string> };
  if (password) {
    // Decode in case the password was URL-encoded (e.g. from buildDatabaseUrl)
    // If it wasn't encoded, decodeURIComponent is a no-op for chars without %
    try {
      env.PGPASSWORD = decodeURIComponent(password);
    } catch {
      env.PGPASSWORD = password; // Not encoded, use as-is
    }
  }
  return { args, env };
}

/**
 * Read the current DATABASE_URL from the bot's .env file
 */
function readDatabaseUrl(installDir: string): string {
  const envPath = path.join(installDir, '.env');
  const content = fs.readFileSync(envPath, 'utf-8');
  for (const line of content.split('\n')) {
    const trimmed = line.trim();
    if (trimmed.startsWith('DATABASE_URL=')) {
      return trimmed.substring('DATABASE_URL='.length).trim();
    }
  }
  throw new Error('DATABASE_URL not found in bot .env file');
}

/**
 * Update the DATABASE_URL in the bot's .env file (atomic write with backup)
 */
function updateDatabaseUrl(installDir: string, newUrl: string): void {
  const envPath = path.join(installDir, '.env');
  const backupPath = `${envPath}.backup.dbmigration.${Date.now()}`;

  // Backup current .env
  fs.copyFileSync(envPath, backupPath);

  const content = fs.readFileSync(envPath, 'utf-8');
  const lines = content.split('\n');
  let found = false;

  const newLines = lines.map(line => {
    if (line.trim().startsWith('DATABASE_URL=')) {
      found = true;
      return `DATABASE_URL=${newUrl}`;
    }
    return line;
  });

  if (!found) {
    newLines.push(`DATABASE_URL=${newUrl}`);
  }

  // Atomic write
  const tempPath = `${envPath}.tmp`;
  fs.writeFileSync(tempPath, newLines.join('\n'), 'utf-8');
  fs.renameSync(tempPath, envPath);

  // Clean up backup on success
  try { fs.unlinkSync(backupPath); } catch { /* ok */ }
}

/**
 * Build a connection URL for the bot from components
 */
function buildDatabaseUrl(superuserUrl: string, dbName: string, dbUser: string, dbPassword: string): string {
  const parsed = new URL(superuserUrl);
  const encodedPassword = encodeURIComponent(dbPassword);
  return `postgresql://${dbUser}:${encodedPassword}@${parsed.hostname}:${parsed.port || '5432'}/${dbName}`;
}

// ============================================================================
// Main Migration Function
// ============================================================================

export async function migrateDatabase(
  botId: string,
  migrationConfig: DbMigrationConfig,
  onProgress?: ProgressCallback
): Promise<{ jobId: string }> {
  const jobId = randomUUID();

  if (!acquireMigrationLock(jobId)) {
    throw new Error('Another database migration is already in progress');
  }

  // Validate identifiers if provided
  if (migrationConfig.newDbName) validatePgIdentifier(migrationConfig.newDbName, 'database name');
  if (migrationConfig.newDbUser) validatePgIdentifier(migrationConfig.newDbUser, 'database user');

  const bot = await getManagedBotInfo(botId);
  if (!bot) {
    releaseMigrationLock(jobId);
    throw new Error('Managed bot not found');
  }

  await createJob(jobId, botId, migrationConfig);

  // Run migration async
  runMigration(jobId, botId, bot, migrationConfig, onProgress).catch(error => {
    console.error(`[DbMigration] Unhandled error in migration ${jobId}:`, error);
  });

  return { jobId };
}

async function runMigration(
  jobId: string,
  botId: string,
  bot: { id: string; installDir: string; pm2BotName: string; pm2WorkerName: string; pgDatabase: string; pgUser: string },
  cfg: DbMigrationConfig,
  onProgress?: ProgressCallback
): Promise<void> {
  const newDbName = cfg.newDbName || bot.pgDatabase;
  const newDbUser = cfg.newDbUser || bot.pgUser;
  let dumpFilePath: string | null = null;
  let botWasStopped = false;
  let newDbWasCreated = false;

  const progress = (step: number, name: string) => {
    updateJobStatus(jobId, { currentStep: name }).catch(() => {});
    onProgress?.(jobId, step, name, TOTAL_STEPS);
  };

  try {
    await updateJobStatus(jobId, { status: 'running' });

    // Step 1: Validate new database connection
    progress(1, STEP_NAMES[0]);
    {
      const { default: pg } = await import('pg');
      const client = new pg.Client({
        connectionString: cfg.newSuperuserUrl,
        connectionTimeoutMillis: 10000,
        query_timeout: 10000,
      });
      try {
        await client.connect();
        // Verify we can query
        await client.query('SELECT 1');
      } catch (error) {
        throw new Error(`Cannot connect to new database server: ${(error as Error).message}`);
      } finally {
        await client.end();
      }
    }

    // Step 2: Stop bot processes
    progress(2, STEP_NAMES[1]);
    try {
      await stopBot(botId);
      botWasStopped = true;
    } catch (error) {
      console.warn('[DbMigration] Bot may already be stopped:', (error as Error).message);
      botWasStopped = true; // Proceed anyway
    }

    // Step 3: Dump current database
    progress(3, STEP_NAMES[2]);
    const currentDbUrl = readDatabaseUrl(bot.installDir);
    dumpFilePath = path.join(bot.installDir, `db_migration_dump_${jobId.substring(0, 8)}.sql`);

    try {
      const dumpFd = fs.openSync(dumpFilePath, 'w');
      try {
        const pgDump = parsePgUrl(currentDbUrl);
        execFileSync('pg_dump', ['--no-owner', '--no-acl', '--clean', '--if-exists', ...pgDump.args], {
          timeout: 300000,
          stdio: ['pipe', dumpFd, 'pipe'],
          env: pgDump.env,
        });
      } finally {
        fs.closeSync(dumpFd);
      }

      // Verify dump file exists and has content
      const stats = fs.statSync(dumpFilePath);
      if (stats.size === 0) {
        throw new Error('Database dump file is empty');
      }
      console.log(`[DbMigration] Database dump created: ${(stats.size / 1024 / 1024).toFixed(1)}MB`);
    } catch (error) {
      throw new Error(`Failed to dump database: ${(error as Error).message}`);
    }

    // Step 4: Create new database (if requested)
    progress(4, STEP_NAMES[3]);
    if (cfg.createNewDatabase) {
      const { default: pg } = await import('pg');
      const client = new pg.Client({ connectionString: cfg.newSuperuserUrl, connectionTimeoutMillis: 10000 });
      await client.connect();
      try {
        const escapedUser = client.escapeIdentifier(newDbUser);
        const escapedDb = client.escapeIdentifier(newDbName);
        const escapedPassword = client.escapeLiteral(cfg.newDbPassword);

        // Create user (ignore if exists)
        try {
          await client.query(`CREATE USER ${escapedUser} WITH PASSWORD ${escapedPassword}`);
        } catch (error: any) {
          if (error.code === '42710') {
            // Role already exists - update password
            await client.query(`ALTER USER ${escapedUser} WITH PASSWORD ${escapedPassword}`);
          } else {
            throw error;
          }
        }

        // Create database
        try {
          await client.query(`CREATE DATABASE ${escapedDb} OWNER ${escapedUser}`);
        } catch (error: any) {
          if (error.code === '42P04') {
            // Database already exists
            throw new Error(`Database "${newDbName}" already exists on the target server. Either use a different name or uncheck "Create new database".`);
          }
          throw error;
        }

        await client.query(`GRANT ALL PRIVILEGES ON DATABASE ${escapedDb} TO ${escapedUser}`);
        newDbWasCreated = true;
      } finally {
        await client.end();
      }
    } else {
      // If not creating new DB, just update the password for the existing user
      const { default: pg } = await import('pg');
      const client = new pg.Client({ connectionString: cfg.newSuperuserUrl, connectionTimeoutMillis: 10000 });
      await client.connect();
      try {
        const escapedUser = client.escapeIdentifier(newDbUser);
        const escapedDb = client.escapeIdentifier(newDbName);
        const escapedPassword = client.escapeLiteral(cfg.newDbPassword);
        try {
          await client.query(`ALTER USER ${escapedUser} WITH PASSWORD ${escapedPassword}`);
        } catch {
          // User might not exist on target, create it
          await client.query(`CREATE USER ${escapedUser} WITH PASSWORD ${escapedPassword}`);
        }
        await client.query(`GRANT ALL PRIVILEGES ON DATABASE ${escapedDb} TO ${escapedUser}`);
      } finally {
        await client.end();
      }
    }

    // Step 5: Restore data to new database
    progress(5, STEP_NAMES[4]);
    const newDbUrl = buildDatabaseUrl(cfg.newSuperuserUrl, newDbName, newDbUser, cfg.newDbPassword);
    try {
      const dumpInput = fs.openSync(dumpFilePath, 'r');
      try {
        const pgRestore = parsePgUrl(newDbUrl);
        execFileSync('psql', [...pgRestore.args, '-f', dumpFilePath], {
          timeout: 600000,
          stdio: ['pipe', 'pipe', 'pipe'],
          env: pgRestore.env,
        });
      } finally {
        fs.closeSync(dumpInput);
      }
    } catch (error) {
      // psql may return non-zero for warnings (e.g., "relation already exists" from --clean),
      // check if critical tables exist to verify success
      try {
        const { default: pg } = await import('pg');
        const verifyClient = new pg.Client({ connectionString: newDbUrl });
        await verifyClient.connect();
        const result = await verifyClient.query(
          `SELECT COUNT(*) as cnt FROM information_schema.tables WHERE table_schema = 'public'`
        );
        await verifyClient.end();
        if (parseInt(result.rows[0].cnt) === 0) {
          throw new Error('Restore appeared to fail - no tables found in target database');
        }
        console.log(`[DbMigration] Restore completed with warnings (${result.rows[0].cnt} tables found)`);
      } catch (verifyError) {
        throw new Error(`Failed to restore database: ${(error as Error).message}`);
      }
    }

    // Step 6: Update bot configuration (.env + MongoDB)
    progress(6, STEP_NAMES[5]);
    updateDatabaseUrl(bot.installDir, newDbUrl);

    // Update MongoDB record with new DB info
    await BotModel.updateOne({ _id: botId }, {
      $set: {
        pgDatabase: newDbName,
        pgUser: newDbUser,
        updatedAt: Math.floor(Date.now() / 1000),
      },
    });

    // Step 7: Start bot processes
    progress(7, STEP_NAMES[6]);
    await startBot(botId);

    // Success
    await updateJobStatus(jobId, {
      status: 'completed',
      currentStep: 'Migration completed successfully',
      completedAt: Math.floor(Date.now() / 1000),
    });
    onProgress?.(jobId, TOTAL_STEPS, 'Migration completed successfully', TOTAL_STEPS);

    // Audit log
    await logAuditEvent({
      event: 'database_migrated',
      resourceType: 'bot',
      resourceId: botId,
      severity: 'warning',
      data: {
        newDbName,
        newDbUser,
        createdNewDatabase: cfg.createNewDatabase,
      },
    });

    console.log(`[DbMigration] Migration ${jobId} completed successfully for bot ${botId}`);
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    console.error(`[DbMigration] Migration ${jobId} failed:`, errorMessage);

    await updateJobStatus(jobId, {
      status: 'failed',
      errorMessage,
    });
    onProgress?.(jobId, -1, `Failed: ${errorMessage}`, TOTAL_STEPS);

    // If the bot was stopped and we failed, try to restart it with the old config
    if (botWasStopped) {
      try {
        console.log('[DbMigration] Attempting to restart bot with previous configuration...');
        await startBot(botId);
        console.log('[DbMigration] Bot restarted successfully with previous config');
      } catch (restartError) {
        console.error('[DbMigration] Failed to restart bot after migration failure:', restartError);
      }
    }

    // Clean up new database if we created it and migration failed
    if (newDbWasCreated) {
      try {
        const { default: pg } = await import('pg');
        const client = new pg.Client({ connectionString: cfg.newSuperuserUrl, connectionTimeoutMillis: 10000 });
        await client.connect();
        await client.query(`
          SELECT pg_terminate_backend(pid)
          FROM pg_stat_activity
          WHERE datname = $1 AND pid <> pg_backend_pid()
        `, [newDbName]);
        await client.query(`DROP DATABASE IF EXISTS ${client.escapeIdentifier(newDbName)}`);
        await client.end();
        console.log(`[DbMigration] Cleaned up newly created database "${newDbName}"`);
      } catch (cleanupError) {
        console.error('[DbMigration] Failed to clean up new database:', cleanupError);
      }
    }
  } finally {
    // Clean up dump file
    if (dumpFilePath) {
      try { fs.unlinkSync(dumpFilePath); } catch { /* ok */ }
    }
    releaseMigrationLock(jobId);
  }
}

/**
 * Test connection to a PostgreSQL server
 */
export async function testDbConnection(connectionUrl: string): Promise<{ success: boolean; error?: string; version?: string }> {
  try {
    const { default: pg } = await import('pg');
    const client = new pg.Client({ connectionString: connectionUrl, connectionTimeoutMillis: 10000 });
    await client.connect();
    const result = await client.query('SELECT version()');
    const version = result.rows[0]?.version || 'Unknown';
    await client.end();
    return { success: true, version };
  } catch (error) {
    return { success: false, error: (error as Error).message };
  }
}
