// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Bot Provisioning Service
 * Orchestrates the full bot deployment pipeline with saga-pattern rollback
 */

import { randomUUID } from 'crypto';
import { execSync, execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { ProvisioningJobModel, BotModel } from '../db/models.js';
import { config } from '../config.js';
import {
  encryptToString,
  generateSecureToken,
  isEncryptionConfigured,
} from './encryptionService.js';
import { validateBotToken } from './telegramValidationService.js';
import { logAuditEvent } from './auditLogService.js';

// ============================================================================
// Types
// ============================================================================

export interface ProvisioningConfig {
  // Step 1: Bot identity
  botToken: string;
  lobbyName: string;
  botUsername: string;

  // Step 2: Telegram groups (optional in topics mode)
  adminGroupChatId?: string;
  backupGroupChatId?: string;
  approvalTopicId?: string;
  auditLogTopicId?: string;
  botLogTopicId?: string;
  flagTopicId?: string;

  // Step 3: Database & Redis
  dbName: string;
  dbUser: string;
  dbPassword: string;
  redisHost: string;
  redisPort: number;
  redisPassword?: string;
  redisDb: number;
  queuePrefix: string;

  // Step 4: Optional settings
  initialAdminTelegramId?: string;
  weeklyMediaRequirement?: number;
  initialMediaRequirement?: number;
  initialMediaWindowMinutes?: number;
  maintenanceMode?: boolean;
  healthCheckPort: number;

  // Topics mode settings (written to bot_settings after migration)
  topicsEnabled?: boolean;
  topicsApprovalRouting?: 'admin_group' | 'private_topics' | 'both' | 'none';
  topicsFlagRouting?: 'admin_group' | 'private_topics' | 'both' | 'none';
  topicsAuditRouting?: 'admin_group' | 'private_topics' | 'both' | 'none';

  // Federation: automatically add this bot to an existing federation after provisioning
  federationId?: string;

  // Settings copy: copy copy-safe settings from an existing template bot
  templateBotId?: string;
  settingsCategories?: string[];
}

export interface ProvisioningContext {
  jobId: string;
  botId?: string;
  installDir: string;
  databaseUrl: string;
  apiKey: string;
}

export interface ProvisioningJob {
  id: string;
  botId: string | null;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'rolling_back';
  currentStep: number;
  totalSteps: number;
  currentStepName: string | null;
  errorMessage: string | null;
  completedSteps: string[];
  createdAt: number;
  updatedAt: number;
  completedAt: number | null;
}

type ProgressCallback = (jobId: string, step: number, stepName: string, total: number) => void;

// ============================================================================
// Provisioning Lock
// ============================================================================

let provisioningLock: string | null = null;

export function acquireProvisioningLock(jobId: string): boolean {
  if (provisioningLock !== null) return false;
  provisioningLock = jobId;
  return true;
}

export function releaseProvisioningLock(jobId: string): void {
  if (provisioningLock === jobId) {
    provisioningLock = null;
  }
}

export function isProvisioningLocked(): boolean {
  return provisioningLock !== null;
}

// ============================================================================
// Job Persistence
// ============================================================================

async function createJob(jobId: string, provisioningConfig: ProvisioningConfig): Promise<void> {
  const configData = isEncryptionConfigured()
    ? encryptToString(JSON.stringify(provisioningConfig))
    : JSON.stringify(provisioningConfig);
  const now = Math.floor(Date.now() / 1000);

  await ProvisioningJobModel.create({
    _id: jobId,
    status: 'pending',
    config: configData,
    createdAt: now,
    updatedAt: now,
  });
}

async function updateJobStatus(
  jobId: string,
  updates: {
    status?: string;
    currentStep?: number;
    currentStepName?: string;
    errorMessage?: string;
    completedSteps?: string[];
    botId?: string;
    completedAt?: number;
  }
): Promise<void> {
  const setFields: Record<string, any> = { updatedAt: Math.floor(Date.now() / 1000) };

  if (updates.status) setFields.status = updates.status;
  if (updates.currentStep !== undefined) setFields.currentStep = updates.currentStep;
  if (updates.currentStepName !== undefined) setFields.currentStepName = updates.currentStepName;
  if (updates.errorMessage !== undefined) setFields.errorMessage = updates.errorMessage;
  if (updates.completedSteps) setFields.completedSteps = updates.completedSteps;
  if (updates.botId) setFields.botId = updates.botId;
  if (updates.completedAt) setFields.completedAt = updates.completedAt;

  await ProvisioningJobModel.updateOne({ _id: jobId }, { $set: setFields });
}

export async function getJob(jobId: string): Promise<ProvisioningJob | null> {
  const doc = await ProvisioningJobModel.findById(jobId).lean();
  if (!doc) return null;

  return {
    id: doc._id,
    botId: doc.botId || null,
    status: doc.status,
    currentStep: doc.currentStep,
    totalSteps: doc.totalSteps,
    currentStepName: doc.currentStepName || null,
    errorMessage: doc.errorMessage || null,
    completedSteps: Array.isArray(doc.completedSteps) ? doc.completedSteps : [],
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
    completedAt: doc.completedAt || null,
  };
}

// ============================================================================
// Port Allocation
// ============================================================================

export async function getNextAvailablePort(): Promise<number> {
  const docs = await BotModel.find(
    { managed: true, healthCheckPort: { $exists: true, $ne: null } },
    { healthCheckPort: 1 }
  ).sort({ healthCheckPort: -1 }).limit(1).lean();

  if (docs.length === 0) return 3100;
  return docs[0].healthCheckPort! + 1;
}

// ============================================================================
// Name Suggestion
// ============================================================================

export function suggestNamesFromLobby(lobbyName: string): {
  dbName: string;
  dbUser: string;
  queuePrefix: string;
  installDir: string;
} {
  const sanitized = lobbyName
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .substring(0, 30);

  const short = sanitized.substring(0, 20);

  return {
    dbName: `lobby_${sanitized}`,
    dbUser: `lobby_${short}_user`,
    queuePrefix: short,
    installDir: path.join(config.botsBaseDir, sanitized),
  };
}

// ============================================================================
// Provisioning Steps
// ============================================================================

interface ProvisioningStep {
  name: string;
  execute: (cfg: ProvisioningConfig, ctx: ProvisioningContext) => Promise<void>;
  rollback: (cfg: ProvisioningConfig, ctx: ProvisioningContext) => Promise<void>;
}

const steps: ProvisioningStep[] = [
  // Step 1: Validate bot token
  {
    name: 'Validating bot token',
    async execute(cfg) {
      const result = await validateBotToken(cfg.botToken);
      if (!result.valid) {
        throw new Error(`Invalid bot token: ${result.error}`);
      }
    },
    async rollback() { /* nothing to undo */ },
  },

  // Step 2: Create PostgreSQL database
  {
    name: 'Creating database',
    async execute(cfg) {
      if (!config.postgresSuperuserUrl) {
        throw new Error('POSTGRES_SUPERUSER_URL is not configured');
      }
      const { default: pg } = await import('pg');
      const client = new pg.Client({ connectionString: config.postgresSuperuserUrl });
      await client.connect();
      try {
        const escapedUser = client.escapeIdentifier(cfg.dbUser);
        const escapedDb = client.escapeIdentifier(cfg.dbName);
        const escapedPassword = client.escapeLiteral(cfg.dbPassword);
        await client.query(`CREATE USER ${escapedUser} WITH PASSWORD ${escapedPassword}`);
        await client.query(`CREATE DATABASE ${escapedDb} OWNER ${escapedUser}`);
        await client.query(`GRANT ALL PRIVILEGES ON DATABASE ${escapedDb} TO ${escapedUser}`);
      } finally {
        await client.end();
      }
    },
    async rollback(cfg) {
      try {
        const { default: pg } = await import('pg');
        const client = new pg.Client({ connectionString: config.postgresSuperuserUrl });
        await client.connect();
        try {
          await client.query(`
            SELECT pg_terminate_backend(pid)
            FROM pg_stat_activity
            WHERE datname = $1 AND pid <> pg_backend_pid()
          `, [cfg.dbName]);
          await client.query(`DROP DATABASE IF EXISTS ${client.escapeIdentifier(cfg.dbName)}`);
          await client.query(`DROP USER IF EXISTS ${client.escapeIdentifier(cfg.dbUser)}`);
        } finally {
          await client.end();
        }
      } catch (error) {
        console.error('[Provisioning] Rollback: Failed to drop database:', error);
      }
    },
  },

  // Step 3: Create bot directory
  {
    name: 'Creating directory structure',
    async execute(_cfg, ctx) {
      fs.mkdirSync(ctx.installDir, { recursive: true });
      fs.mkdirSync(path.join(ctx.installDir, 'logs'), { recursive: true });
    },
    async rollback(_cfg, ctx) {
      try {
        fs.rmSync(ctx.installDir, { recursive: true, force: true });
      } catch (error) {
        console.error('[Provisioning] Rollback: Failed to remove directory:', error);
      }
    },
  },

  // Step 4: Copy bot code
  {
    name: 'Copying bot code',
    async execute(_cfg, ctx) {
      if (!config.botCodeSourceDir) {
        throw new Error('BOT_CODE_SOURCE_DIR is not configured');
      }
      const sourceDir = config.botCodeSourceDir;

      const filesToCopy = [
        { src: 'dist', dest: 'dist' },
        { src: 'db/migrations', dest: 'db/migrations' },
        { src: 'scripts', dest: 'scripts' },
        { src: 'package.json', dest: 'package.json' },
        { src: 'package-lock.json', dest: 'package-lock.json' },
      ];

      const requiredItems = new Set(['package.json', 'package-lock.json']);

      for (const item of filesToCopy) {
        const srcPath = path.join(sourceDir, item.src);
        const destPath = path.join(ctx.installDir, item.dest);

        if (!fs.existsSync(srcPath)) {
          if (requiredItems.has(item.src)) {
            throw new Error(
              `Required source file missing: ${srcPath}. ` +
                `Ensure BOT_CODE_SOURCE_DIR (${sourceDir}) contains an up-to-date checkout including ${item.src}.`,
            );
          }
          console.warn(`[Provisioning] Source path not found, skipping: ${srcPath}`);
          continue;
        }

        const stat = fs.statSync(srcPath);
        if (stat.isDirectory()) {
          fs.mkdirSync(path.dirname(destPath), { recursive: true });
          fs.cpSync(srcPath, destPath, { recursive: true });
        } else {
          fs.mkdirSync(path.dirname(destPath), { recursive: true });
          fs.copyFileSync(srcPath, destPath);
        }
      }
    },
    async rollback() { /* covered by step 3 */ },
  },

  // Step 5: Write .env file
  {
    name: 'Writing configuration',
    async execute(cfg, ctx) {
      const envContent = generateEnvFile(cfg, ctx);
      fs.writeFileSync(path.join(ctx.installDir, '.env'), envContent);
    },
    async rollback() { /* covered by step 3 */ },
  },

  // Step 6: Install dependencies
  {
    name: 'Installing dependencies',
    async execute(_cfg, ctx) {
      const npmEnv = { ...process.env, NODE_ENV: 'production' };
      try {
        execSync('npm ci --omit=dev', {
          cwd: ctx.installDir,
          timeout: 180000, // 3 minutes
          stdio: 'pipe',
          env: npmEnv,
        });
      } catch (err) {
        // Fallback when the copied lockfile is out of sync with package.json
        // (matches deploy-interactive.sh:497 behavior).
        console.warn(
          '[Provisioning] npm ci failed, falling back to npm install --omit=dev:',
          (err as Error)?.message,
        );
        execSync('npm install --omit=dev', {
          cwd: ctx.installDir,
          timeout: 240000, // 4 minutes
          stdio: 'pipe',
          env: npmEnv,
        });
      }
    },
    async rollback() { /* covered by step 3 */ },
  },

  // Step 7: Run migrations
  {
    name: 'Running database migrations',
    async execute(_cfg, ctx) {
      execSync('node -r dotenv/config scripts/migrate.js', {
        cwd: ctx.installDir,
        timeout: 60000,
        stdio: 'pipe',
        env: { ...process.env, DATABASE_URL: ctx.databaseUrl },
      });
    },
    async rollback() { /* covered by step 2 (database drop) */ },
  },

  // Step 7.5: Seed bot_settings from .env values written in step 5.
  // Without this, bot_settings rows seeded by migrations 128/130 keep their
  // placeholder defaults (empty strings, "Anonymous Lobby", etc.) and the
  // dashboard SettingsPage shows blanks instead of the wizard-supplied values.
  // The script only overwrites rows that still hold the migration placeholder,
  // so it is safe to re-run.
  {
    name: 'Seeding bot_settings from .env',
    async execute(_cfg, ctx) {
      execSync('npm run seed-settings', {
        cwd: ctx.installDir,
        timeout: 60000,
        stdio: 'pipe',
        env: { ...process.env, DATABASE_URL: ctx.databaseUrl },
      });
    },
    async rollback() { /* covered by step 2 (database drop) */ },
  },

  // Step 8: Configure bot settings (topics mode)
  {
    name: 'Configuring bot settings',
    async execute(cfg, ctx) {
      if (cfg.topicsEnabled) {
        const { default: pg } = await import('pg');
        const client = new pg.Client({ connectionString: ctx.databaseUrl });
        await client.connect();
        try {
          await client.query(
            `UPDATE bot_settings SET value = 'true' WHERE key = 'topics_enabled'`
          );
          if (cfg.topicsApprovalRouting) {
            await client.query(
              `UPDATE bot_settings SET value = $1 WHERE key = 'topics_approval_routing'`,
              [JSON.stringify(cfg.topicsApprovalRouting)]
            );
          }
          if (cfg.topicsFlagRouting) {
            await client.query(
              `UPDATE bot_settings SET value = $1 WHERE key = 'topics_flag_routing'`,
              [JSON.stringify(cfg.topicsFlagRouting)]
            );
          }
          if (cfg.topicsAuditRouting) {
            await client.query(
              `UPDATE bot_settings SET value = $1 WHERE key = 'topics_audit_routing'`,
              [JSON.stringify(cfg.topicsAuditRouting)]
            );
          }

          // Seed standard notification topics (Flags, Approvals, Audit Log)
          const notificationTopics = [
            { name: 'Flags', type: 'flag' },
            { name: 'Approvals', type: 'approval' },
            { name: 'Audit Log', type: 'audit' },
          ];
          for (const nt of notificationTopics) {
            await client.query(
              `INSERT INTO lobby_topics (name, is_admin_only, display_order, notification_type)
               VALUES ($1, TRUE, (SELECT COALESCE(MAX(display_order), -1) + 1 FROM lobby_topics), $2)
               ON CONFLICT (name) DO UPDATE SET notification_type = EXCLUDED.notification_type`,
              [nt.name, nt.type]
            );
          }
        } finally {
          await client.end();
        }
      }
    },
    async rollback() { /* covered by step 2 (database drop) */ },
  },

  // Step 9: Generate ecosystem.config.cjs
  {
    name: 'Generating PM2 configuration',
    async execute(cfg, ctx) {
      const pm2BotName = sanitizePm2Name(cfg.lobbyName);
      const pm2WorkerName = `${pm2BotName}-worker`;

      const ecosystemContent = `module.exports = {
  apps: [
    {
      name: '${pm2BotName}',
      script: 'dist/bot/index.js',
      instances: 1,
      exec_mode: 'fork',
      max_memory_restart: '500M',
      error_file: 'logs/bot-error.log',
      out_file: 'logs/bot-out.log',
      merge_logs: true,
      env: {
        NODE_ENV: 'production',
      },
    },
    {
      name: '${pm2WorkerName}',
      script: 'dist/workers/relayWorker.js',
      instances: 3,
      exec_mode: 'fork',
      max_memory_restart: '500M',
      error_file: 'logs/worker-error.log',
      out_file: 'logs/worker-out.log',
      merge_logs: true,
      env: {
        NODE_ENV: 'production',
      },
    },
  ],
};
`;
      fs.writeFileSync(path.join(ctx.installDir, 'ecosystem.config.cjs'), ecosystemContent);
    },
    async rollback() { /* covered by step 3 */ },
  },

  // Step 10: Start PM2 processes
  {
    name: 'Starting bot processes',
    async execute(cfg, ctx) {
      execSync('pm2 start ecosystem.config.cjs', {
        cwd: ctx.installDir,
        timeout: 30000,
        stdio: 'pipe',
      });
    },
    async rollback(cfg) {
      const pm2Name = sanitizePm2Name(cfg.lobbyName);
      try {
        execFileSync('pm2', ['delete', pm2Name], { timeout: 15000, stdio: 'pipe' });
      } catch { /* ignore */ }
      try {
        execFileSync('pm2', ['delete', `${pm2Name}-worker`], { timeout: 15000, stdio: 'pipe' });
      } catch { /* ignore */ }
    },
  },

  // Step 11: Health check
  {
    name: 'Waiting for health check',
    async execute(cfg) {
      const maxAttempts = 15;
      const delayMs = 2000;

      for (let i = 0; i < maxAttempts; i++) {
        try {
          const response = await fetch(`http://localhost:${cfg.healthCheckPort}/health`, {
            signal: AbortSignal.timeout(3000),
          });
          if (response.ok) return;
        } catch {
          // keep trying
        }
        await new Promise(resolve => setTimeout(resolve, delayMs));
      }
      throw new Error(`Health check failed after ${maxAttempts} attempts on port ${cfg.healthCheckPort}`);
    },
    async rollback() { /* covered by step 9 */ },
  },

  // Step 12: Register in dashboard
  {
    name: 'Registering in dashboard',
    async execute(cfg, ctx) {
      const now = Math.floor(Date.now() / 1000);
      const pm2BotName = sanitizePm2Name(cfg.lobbyName);
      const pm2WorkerName = `${pm2BotName}-worker`;

      const apiKeyToStore = isEncryptionConfigured()
        ? encryptToString(ctx.apiKey)
        : ctx.apiKey;
      const tokenToStore = isEncryptionConfigured()
        ? encryptToString(cfg.botToken)
        : cfg.botToken;

      await BotModel.create({
        _id: ctx.botId,
        name: cfg.lobbyName,
        apiUrl: `http://${config.botApiHost}:${cfg.healthCheckPort}`,
        apiKey: apiKeyToStore,
        apiKeyEncrypted: isEncryptionConfigured(),
        telegramBotUsername: cfg.botUsername,
        lobbyName: cfg.lobbyName,
        status: 'connected',
        managed: true,
        installDir: ctx.installDir,
        pgDatabase: cfg.dbName,
        pgUser: cfg.dbUser,
        botTokenEncrypted: tokenToStore,
        pm2BotName,
        pm2WorkerName,
        healthCheckPort: cfg.healthCheckPort,
        provisionedAt: now,
        createdAt: now,
        updatedAt: now,
      });
    },
    async rollback(_cfg, ctx) {
      if (ctx.botId) {
        await BotModel.deleteOne({ _id: ctx.botId });
      }
    },
  },

  // Step 13: Join federation (optional)
  {
    name: 'Joining federation',
    async execute(cfg, ctx) {
      if (!cfg.federationId || !ctx.botId) return;

      const { addBotToFederation } = await import('./federationService.js');
      await addBotToFederation(cfg.federationId, ctx.botId);
    },
    async rollback(cfg, ctx) {
      if (!cfg.federationId || !ctx.botId) return;
      try {
        const { removeBotFromFederation } = await import('./federationService.js');
        await removeBotFromFederation(cfg.federationId, ctx.botId);
      } catch { /* best effort */ }
    },
  },

  // Step 14: Copy settings from template bot (optional, best-effort)
  {
    name: 'Copying settings from template',
    async execute(cfg, ctx) {
      if (!cfg.templateBotId || !cfg.settingsCategories?.length) return;
      try {
        const { copyBotSettings } = await import('./copyBotSettings.js');
        const targetApiUrl = `http://${config.botApiHost}:${cfg.healthCheckPort}`;
        const result = await copyBotSettings({
          templateBotId: cfg.templateBotId,
          targetApiUrl,
          targetApiKey: ctx.apiKey,
          categories: cfg.settingsCategories,
        });
        console.log(
          `[Provisioning] Copied ${result.copied} settings from template ${cfg.templateBotId}`
        );
      } catch (err: any) {
        // Best-effort: never fail a deploy over an optional settings copy.
        console.warn('[Provisioning] Settings copy failed (continuing):', err?.message || err);
      }
    },
    async rollback() {
      /* no-op: settings copy is best-effort and leaves no provisioning artifacts */
    },
  },
];

// ============================================================================
// Main Provisioning Function
// ============================================================================

export async function provisionBot(
  provisioningConfig: ProvisioningConfig,
  onProgress: ProgressCallback
): Promise<{ botId: string; jobId: string }> {
  const jobId = randomUUID();
  const botId = randomUUID();

  // Validate required config
  if (!config.postgresSuperuserUrl) {
    throw new Error('POSTGRES_SUPERUSER_URL must be configured for bot provisioning');
  }
  if (!config.botCodeSourceDir) {
    throw new Error('BOT_CODE_SOURCE_DIR must be configured for bot provisioning');
  }

  // Validate database identifiers against injection
  validatePgIdentifier(provisioningConfig.dbName, 'database name');
  validatePgIdentifier(provisioningConfig.dbUser, 'database user');

  // Acquire provisioning lock
  if (!acquireProvisioningLock(jobId)) {
    throw new Error('Another provisioning is already in progress');
  }

  // Build context.
  // Admin operations (CREATE DATABASE / CREATE ROLE) must hit Postgres directly via
  // postgresSuperuserUrl — PgBouncer in transaction-pool mode rejects those statements.
  // The bot's runtime DATABASE_URL should go through PgBouncer for connection pooling.
  // POSTGRES_RUNTIME_HOST overrides the host:port for the runtime URL only.
  // If unset, falls back to the superuser host (preserves prior behavior).
  const runtimeHost = config.postgresRuntimeHost || extractHost(config.postgresSuperuserUrl);
  const databaseUrl = `postgresql://${provisioningConfig.dbUser}:${encodeURIComponent(provisioningConfig.dbPassword)}@${runtimeHost}/${provisioningConfig.dbName}`;

  const apiKey = generateSecureToken(32);
  const suggestions = suggestNamesFromLobby(provisioningConfig.lobbyName);

  const context: ProvisioningContext = {
    jobId,
    botId,
    installDir: suggestions.installDir,
    databaseUrl,
    apiKey,
  };

  // Create job record
  await createJob(jobId, provisioningConfig);

  // Run provisioning asynchronously
  runProvisioning(jobId, provisioningConfig, context, onProgress).catch(error => {
    console.error('[Provisioning] Unhandled error:', error);
  });

  return { botId, jobId };
}

async function runProvisioning(
  jobId: string,
  provisioningConfig: ProvisioningConfig,
  context: ProvisioningContext,
  onProgress: ProgressCallback
): Promise<void> {
  const completedSteps: string[] = [];

  try {
    await updateJobStatus(jobId, { status: 'running' });

    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      const stepNum = i + 1;

      onProgress(jobId, stepNum, step.name, steps.length);
      await updateJobStatus(jobId, {
        currentStep: stepNum,
        currentStepName: step.name,
      });

      await step.execute(provisioningConfig, context);
      completedSteps.push(step.name);
      await updateJobStatus(jobId, { completedSteps });

      // Set bot_id + log creation right after the bot is registered in the
      // dashboard. Matched by step NAME (not position) so inserting/reordering
      // steps can't silently fire this on the wrong step.
      if (step.name === 'Registering in dashboard') {
        await updateJobStatus(jobId, { botId: context.botId });

        // Log bot creation to audit log
        await logAuditEvent({
          event: 'bot_created',
          resourceType: 'bot',
          resourceId: context.botId,
          severity: 'info',
          data: {
            lobbyName: provisioningConfig.lobbyName,
            botUsername: provisioningConfig.botUsername,
            installDir: context.installDir,
            healthCheckPort: provisioningConfig.healthCheckPort,
          },
        });
      }
    }

    await updateJobStatus(jobId, {
      status: 'completed',
      completedAt: Math.floor(Date.now() / 1000),
      botId: context.botId,
    });

    onProgress(jobId, steps.length, 'Deployment complete', steps.length);
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    console.error(`[Provisioning] Failed at step ${completedSteps.length + 1}:`, errorMessage);

    await updateJobStatus(jobId, {
      status: 'rolling_back',
      errorMessage,
    });

    onProgress(jobId, -1, `Rolling back: ${errorMessage}`, steps.length);

    // Rollback in reverse order
    for (let j = completedSteps.length - 1; j >= 0; j--) {
      const stepToRollback = steps.find(s => s.name === completedSteps[j]);
      if (stepToRollback) {
        try {
          await stepToRollback.rollback(provisioningConfig, context);
        } catch (rollbackError) {
          console.error(`[Provisioning] Rollback failed for "${completedSteps[j]}":`, rollbackError);
        }
      }
    }

    await updateJobStatus(jobId, {
      status: 'failed',
      errorMessage,
      completedAt: Math.floor(Date.now() / 1000),
    });
  } finally {
    releaseProvisioningLock(jobId);
  }
}

// ============================================================================
// Helpers
// ============================================================================

function sanitizePm2Name(lobbyName: string): string {
  const sanitized = lobbyName
    .replace(/[^a-zA-Z0-9-]/g, '')
    .substring(0, 30);
  if (!sanitized) throw new Error('Lobby name must contain at least one alphanumeric character');
  return sanitized;
}

/**
 * Validate a PostgreSQL identifier (database name, user name).
 * Only allows alphanumeric characters and underscores, starting with a letter or underscore.
 */
export function validatePgIdentifier(name: string, label: string): void {
  if (!/^[a-zA-Z_][a-zA-Z0-9_]{0,62}$/.test(name)) {
    throw new Error(`Invalid ${label}: must start with a letter or underscore and contain only alphanumeric characters and underscores (max 63 chars)`);
  }
}

function extractHost(connectionString: string): string {
  try {
    const url = new URL(connectionString);
    return url.host; // includes port
  } catch {
    return 'localhost:5432';
  }
}

function generateEnvFile(cfg: ProvisioningConfig, ctx: ProvisioningContext): string {
  const lines: string[] = [
    '# Auto-generated by Dashboard Bot Provisioning',
    `# Generated at: ${new Date().toISOString()}`,
    '',
    '# Telegram Bot Configuration',
    `BOT_TOKEN=${cfg.botToken}`,
    '',
    '# Database Configuration',
    `DATABASE_URL=${ctx.databaseUrl}`,
    '',
    '# Chat IDs',
  ];

  if (cfg.adminGroupChatId) {
    lines.push(`ADMIN_GROUP_CHAT_ID=${cfg.adminGroupChatId}`);
  }
  if (cfg.backupGroupChatId) {
    lines.push(`BACKUP_GROUP_CHAT_ID=${cfg.backupGroupChatId}`);
  }

  lines.push('');
  lines.push('# Forum Topic IDs');
  if (cfg.approvalTopicId) lines.push(`APPROVAL_TOPIC_ID=${cfg.approvalTopicId}`);
  if (cfg.auditLogTopicId) lines.push(`AUDIT_LOG_TOPIC_ID=${cfg.auditLogTopicId}`);
  if (cfg.botLogTopicId) lines.push(`BOT_LOG_TOPIC_ID=${cfg.botLogTopicId}`);
  if (cfg.flagTopicId) lines.push(`FLAG_TOPIC_ID=${cfg.flagTopicId}`);

  lines.push('');
  lines.push('# Lobby Configuration');
  lines.push(`LOBBY_NAME=${cfg.lobbyName}`);
  lines.push('NODE_ENV=production');

  lines.push('');
  lines.push('# Quota Settings');
  if (cfg.weeklyMediaRequirement !== undefined) lines.push(`WEEKLY_MEDIA_REQUIREMENT=${cfg.weeklyMediaRequirement}`);
  if (cfg.initialMediaRequirement !== undefined) lines.push(`INITIAL_MEDIA_REQUIREMENT=${cfg.initialMediaRequirement}`);
  if (cfg.initialMediaWindowMinutes !== undefined) lines.push(`INITIAL_MEDIA_WINDOW_MINUTES=${cfg.initialMediaWindowMinutes}`);

  if (cfg.initialAdminTelegramId) {
    lines.push('');
    lines.push(`INITIAL_ADMIN_TELEGRAM_ID=${cfg.initialAdminTelegramId}`);
  }

  lines.push('');
  lines.push('# Redis Configuration');
  lines.push(`REDIS_HOST=${cfg.redisHost}`);
  lines.push(`REDIS_PORT=${cfg.redisPort}`);
  if (cfg.redisPassword) lines.push(`REDIS_PASSWORD=${cfg.redisPassword}`);
  lines.push(`REDIS_DB=${cfg.redisDb}`);
  lines.push(`QUEUE_PREFIX=${cfg.queuePrefix}`);
  lines.push('QUEUE_ENABLED=true');

  lines.push('');
  lines.push('# Health Check');
  lines.push(`HEALTH_CHECK_PORT=${cfg.healthCheckPort}`);

  lines.push('');
  lines.push('# Dashboard Integration');
  lines.push(`DASHBOARD_ENABLED=true`);
  lines.push(`DASHBOARD_API_KEY=${ctx.apiKey}`);

  if (cfg.maintenanceMode) {
    lines.push('');
    lines.push('MAINTENANCE_MODE=true');
  }

  lines.push('');
  return lines.join('\n');
}
