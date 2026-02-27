/**
 * Environment Management Service
 * Handles environment variable schema, validation, and updates for managed bots
 */

import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';
import { getManagedBotInfo } from './lifecycleService.js';
import { EnvChangeModel } from '../db/models.js';
import { restartBot } from './lifecycleService.js';
import { logAuditEvent } from './auditLogService.js';

export interface EnvVarMetadata {
  key: string;
  type: 'string' | 'number' | 'boolean' | 'url' | 'password' | 'port';
  category: string;
  required: boolean;
  description: string;
  default?: string;
  min?: number;
  max?: number;
  pattern?: string;
  sensitive?: boolean;
  hotReloadable?: boolean;
}

export interface EnvValidationError {
  key: string;
  error: string;
}

export interface EnvUpdateResult {
  success: boolean;
  hotReloadable: string[];
  requiresRestart: string[];
  restarted: boolean;
  errors?: EnvValidationError[];
}

// Variables that can be hot-reloaded without restart
const HOT_RELOAD_VARS = new Set([
  // Database retry/timeout configs
  'DB_RETRY_MAX_RETRIES',
  'DB_RETRY_INITIAL_DELAY_MS',
  'DB_RETRY_MAX_DELAY_MS',
  'DB_RETRY_BACKOFF_MULTIPLIER',
  'DB_TRANSACTION_TIMEOUT_MS',
  // Queue worker configs
  'QUEUE_WORKER_CONCURRENCY',
  'QUEUE_MAX_JOBS_PER_SECOND',
  'QUEUE_JOB_TIMEOUT',
  // User check configs
  'USER_CHECK_BATCH_SIZE',
  'USER_CHECK_DELAY_MS',
  // Retention/cache configs
  'MESSAGE_MAPPING_RETENTION_DAYS',
  'MAPPING_CACHE_TTL_HOURS',
  // Bull Board refresh
  'BULL_BOARD_REFRESH_INTERVAL',
  // Relay timeout and file size
  'MESSAGE_RELAY_TIMEOUT_MS',
  'MAX_FILE_SIZE',
]);

/**
 * Get full environment variable schema for all 89 variables
 * Organized into 9 categories with metadata
 */
export function getEnvSchema(): EnvVarMetadata[] {
  return [
    // ========== Required (5 vars) ==========
    {
      key: 'BOT_TOKEN',
      type: 'password',
      category: 'Required',
      required: true,
      description: 'Telegram bot token from @BotFather',
      sensitive: true,
    },
    {
      key: 'DATABASE_URL',
      type: 'url',
      category: 'Required',
      required: true,
      description: 'PostgreSQL connection string',
      sensitive: true,
      pattern: '^postgresql://.*',
    },
    {
      key: 'ADMIN_GROUP_CHAT_ID',
      type: 'string',
      category: 'Chat IDs',
      required: false,
      description: 'Chat ID for admin notifications (optional if topics mode enabled)',
      pattern: '^-?[0-9]+$',
    },
    {
      key: 'MOD_GROUP_CHAT_ID',
      type: 'string',
      category: 'Chat IDs',
      required: false,
      description: 'Chat ID for moderator notifications (optional if topics mode enabled)',
      pattern: '^-?[0-9]+$',
    },
    {
      key: 'LOBBY_NAME',
      type: 'string',
      category: 'Required',
      required: true,
      description: 'Display name for the lobby',
    },

    // ========== Database (7 vars) ==========
    {
      key: 'DB_POOL_MAX_CONNECTIONS',
      type: 'number',
      category: 'Database',
      required: false,
      description: 'Maximum database connections (default: 50 for PgBouncer, 20 for direct)',
      min: 1,
      max: 100,
      default: '20',
    },
    {
      key: 'DB_RETRY_MAX_RETRIES',
      type: 'number',
      category: 'Database',
      required: false,
      description: 'Maximum retry attempts for database operations',
      min: 0,
      max: 10,
      default: '3',
      hotReloadable: true,
    },
    {
      key: 'DB_RETRY_INITIAL_DELAY_MS',
      type: 'number',
      category: 'Database',
      required: false,
      description: 'Initial delay between retries (milliseconds)',
      min: 10,
      max: 5000,
      default: '100',
      hotReloadable: true,
    },
    {
      key: 'DB_RETRY_MAX_DELAY_MS',
      type: 'number',
      category: 'Database',
      required: false,
      description: 'Maximum delay between retries (milliseconds)',
      min: 100,
      max: 30000,
      default: '5000',
      hotReloadable: true,
    },
    {
      key: 'DB_RETRY_BACKOFF_MULTIPLIER',
      type: 'number',
      category: 'Database',
      required: false,
      description: 'Backoff multiplier for retry delays',
      min: 1,
      max: 5,
      default: '2',
      hotReloadable: true,
    },
    {
      key: 'DB_TRANSACTION_TIMEOUT_MS',
      type: 'number',
      category: 'Database',
      required: false,
      description: 'Database transaction timeout (milliseconds)',
      min: 1000,
      max: 120000,
      default: '30000',
      hotReloadable: true,
    },
    {
      key: 'MAX_MEDIA_GROUP_SIZE',
      type: 'number',
      category: 'Database',
      required: false,
      description: 'Maximum media items in an album',
      min: 1,
      max: 10,
      default: '10',
    },

    // ========== Telegram (4 vars) ==========
    {
      key: 'TELEGRAM_API_ROOT',
      type: 'url',
      category: 'Telegram',
      required: false,
      description: 'Telegram Bot API URL (default: official API)',
      default: 'https://api.telegram.org',
      pattern: '^https?://.*',
    },
    {
      key: 'TELEGRAM_FILES_ROOT',
      type: 'url',
      category: 'Telegram',
      required: false,
      description: 'Telegram files server URL for self-hosted Bot API',
      pattern: '^https?://.*',
    },
    {
      key: 'MESSAGE_RELAY_TIMEOUT_MS',
      type: 'number',
      category: 'Telegram',
      required: false,
      description: 'Message relay timeout (7min self-hosted, 3.5min official)',
      min: 30000,
      max: 600000,
      default: '210000',
      hotReloadable: true,
    },
    {
      key: 'MAX_FILE_SIZE',
      type: 'number',
      category: 'Telegram',
      required: false,
      description: 'Maximum file size in bytes (Telegram limit: 2GB)',
      min: 1048576,
      max: 2147483648,
      default: '2147483648',
      hotReloadable: true,
    },

    // ========== Queue/Redis (15 vars) ==========
    {
      key: 'REDIS_HOST',
      type: 'string',
      category: 'Queue/Redis',
      required: false,
      description: 'Redis server hostname',
      default: 'localhost',
    },
    {
      key: 'REDIS_PORT',
      type: 'port',
      category: 'Queue/Redis',
      required: false,
      description: 'Redis server port',
      min: 1,
      max: 65535,
      default: '6379',
    },
    {
      key: 'REDIS_PASSWORD',
      type: 'password',
      category: 'Queue/Redis',
      required: false,
      description: 'Redis server password',
      sensitive: true,
    },
    {
      key: 'REDIS_DB',
      type: 'number',
      category: 'Queue/Redis',
      required: false,
      description: 'Redis database number',
      min: 0,
      max: 15,
      default: '0',
    },
    {
      key: 'QUEUE_PREFIX',
      type: 'string',
      category: 'Queue/Redis',
      required: false,
      description: 'Queue name prefix (must differ per bot instance)',
      default: '',
    },
    {
      key: 'QUEUE_WORKER_CONCURRENCY',
      type: 'number',
      category: 'Queue/Redis',
      required: false,
      description: 'Jobs processed concurrently per worker',
      min: 1,
      max: 10,
      default: '3',
      hotReloadable: true,
    },
    {
      key: 'QUEUE_MAX_JOBS_PER_SECOND',
      type: 'number',
      category: 'Queue/Redis',
      required: false,
      description: 'Maximum jobs processed per second',
      min: 1,
      max: 20,
      default: '5',
      hotReloadable: true,
    },
    {
      key: 'QUEUE_JOB_TIMEOUT',
      type: 'number',
      category: 'Queue/Redis',
      required: false,
      description: 'Job timeout in milliseconds',
      min: 60000,
      max: 900000,
      default: '900000',
      hotReloadable: true,
    },
    {
      key: 'BULL_BOARD_ENABLED',
      type: 'boolean',
      category: 'Queue/Redis',
      required: false,
      description: 'Enable per-instance Bull Board dashboard (deprecated)',
      default: 'false',
    },
    {
      key: 'BULL_BOARD_PORT',
      type: 'port',
      category: 'Queue/Redis',
      required: false,
      description: 'Bull Board dashboard port',
      min: 1,
      max: 65535,
      default: '3001',
    },
    {
      key: 'BULL_BOARD_STANDALONE_ENABLED',
      type: 'boolean',
      category: 'Queue/Redis',
      required: false,
      description: 'Enable standalone Bull Board dashboard',
      default: 'true',
    },
    {
      key: 'BULL_BOARD_STANDALONE_PORT',
      type: 'port',
      category: 'Queue/Redis',
      required: false,
      description: 'Standalone Bull Board port',
      min: 1,
      max: 65535,
      default: '3005',
    },
    {
      key: 'BULL_BOARD_QUEUE_PATTERN',
      type: 'string',
      category: 'Queue/Redis',
      required: false,
      description: 'Queue discovery pattern (wildcards supported)',
      default: '*',
    },
    {
      key: 'BULL_BOARD_REFRESH_INTERVAL',
      type: 'number',
      category: 'Queue/Redis',
      required: false,
      description: 'Queue discovery refresh interval (milliseconds)',
      min: 0,
      max: 3600000,
      default: '60000',
      hotReloadable: true,
    },
    {
      key: 'BULL_BOARD_USERNAME',
      type: 'string',
      category: 'Queue/Redis',
      required: false,
      description: 'Bull Board authentication username',
      default: 'admin',
    },
    {
      key: 'BULL_BOARD_PASSWORD',
      type: 'password',
      category: 'Queue/Redis',
      required: false,
      description: 'Bull Board authentication password',
      default: 'change-this-secure-password',
      sensitive: true,
    },
    {
      key: 'QUEUE_ENABLED',
      type: 'boolean',
      category: 'Queue/Redis',
      required: false,
      description: 'Enable queue-based message relay',
      default: 'true',
    },

    // ========== Group Chat IDs (7 vars) ==========
    {
      key: 'BACKUP_GROUP_CHAT_ID',
      type: 'string',
      category: 'Group Chat IDs',
      required: false,
      description: 'Backup group chat ID for high-reputation users',
      pattern: '^-?[0-9]+$',
    },
    {
      key: 'BACKUP_GROUP_REPUTATION_THRESHOLD',
      type: 'number',
      category: 'Group Chat IDs',
      required: false,
      description: 'Reputation threshold for backup group invite',
      min: 0,
      max: 10000,
      default: '250',
    },
    {
      key: 'APPROVAL_TOPIC_ID',
      type: 'number',
      category: 'Group Chat IDs',
      required: false,
      description: 'Forum topic ID for approval notifications',
      min: 0,
    },
    {
      key: 'AUDIT_LOG_TOPIC_ID',
      type: 'number',
      category: 'Group Chat IDs',
      required: false,
      description: 'Forum topic ID for audit log',
      min: 0,
    },
    {
      key: 'BOT_LOG_TOPIC_ID',
      type: 'number',
      category: 'Group Chat IDs',
      required: false,
      description: 'Forum topic ID for bot logs',
      min: 0,
    },
    {
      key: 'FLAG_TOPIC_ID',
      type: 'number',
      category: 'Group Chat IDs',
      required: false,
      description: 'Forum topic ID for content flags',
      min: 0,
    },
    {
      key: 'PURCHASE_TOPIC_ID',
      type: 'number',
      category: 'Group Chat IDs',
      required: false,
      description: 'Forum topic ID for purchase notifications',
      min: 0,
    },

    // ========== Operational (8 vars) ==========
    {
      key: 'NODE_ENV',
      type: 'string',
      category: 'Operational',
      required: false,
      description: 'Node environment (development/production)',
      default: 'development',
      pattern: '^(development|production)$',
    },
    {
      key: 'INITIAL_ADMIN_TELEGRAM_ID',
      type: 'string',
      category: 'Operational',
      required: false,
      description: 'Auto-promote first user with this Telegram ID',
      pattern: '^[0-9]+$',
    },
    {
      key: 'HEALTH_CHECK_PORT',
      type: 'port',
      category: 'Operational',
      required: false,
      description: 'HTTP health check server port',
      min: 1,
      max: 65535,
      default: '3000',
    },
    {
      key: 'SKIP_PENDING_UPDATES_ON_RESTART',
      type: 'boolean',
      category: 'Operational',
      required: false,
      description: 'Skip pending Telegram updates on restart',
      default: 'false',
    },
    {
      key: 'CLEAR_QUEUES_ON_RESTART',
      type: 'boolean',
      category: 'Operational',
      required: false,
      description: 'Clear all queues on restart',
      default: 'false',
    },
    {
      key: 'MESSAGE_MAPPING_RETENTION_DAYS',
      type: 'number',
      category: 'Operational',
      required: false,
      description: 'Days to keep message mappings before cleanup',
      min: 1,
      max: 365,
      default: '30',
      hotReloadable: true,
    },
    {
      key: 'MAPPING_CACHE_TTL_HOURS',
      type: 'number',
      category: 'Operational',
      required: false,
      description: 'Redis cache TTL for message mappings (hours)',
      min: 1,
      max: 168,
      default: '4',
      hotReloadable: true,
    },

    // ========== Dashboard (5 vars) ==========
    {
      key: 'DASHBOARD_ENABLED',
      type: 'boolean',
      category: 'Dashboard',
      required: false,
      description: 'Enable dashboard server',
      default: 'false',
    },
    {
      key: 'DASHBOARD_JWT_SECRET',
      type: 'password',
      category: 'Dashboard',
      required: false,
      description: 'JWT signing secret (min 32 characters)',
      sensitive: true,
    },
    {
      key: 'DASHBOARD_SECURE_COOKIES',
      type: 'boolean',
      category: 'Dashboard',
      required: false,
      description: 'Use secure cookies (HTTPS only)',
      default: 'false',
    },
    {
      key: 'DASHBOARD_API_KEY',
      type: 'password',
      category: 'Dashboard',
      required: false,
      description: 'Multi-bot dashboard API key',
      sensitive: true,
    },
    {
      key: 'WEBSOCKET_ENABLED',
      type: 'boolean',
      category: 'Dashboard',
      required: false,
      description: 'Enable WebSocket for real-time updates',
      default: 'true',
    },

    // ========== Optional Features (11 vars) ==========
    {
      key: 'USER_CHECK_ENABLED',
      type: 'boolean',
      category: 'Optional Features',
      required: false,
      description: 'Enable daily user account checks',
      default: 'false',
    },
    {
      key: 'USER_CHECK_BATCH_SIZE',
      type: 'number',
      category: 'Optional Features',
      required: false,
      description: 'Users checked per batch',
      min: 1,
      max: 100,
      default: '20',
      hotReloadable: true,
    },
    {
      key: 'USER_CHECK_DELAY_MS',
      type: 'number',
      category: 'Optional Features',
      required: false,
      description: 'Delay between user check batches (milliseconds)',
      min: 100,
      max: 10000,
      default: '1000',
      hotReloadable: true,
    },
    {
      key: 'ARCHIVE_PAYMENTS_ENABLED',
      type: 'boolean',
      category: 'Optional Features',
      required: false,
      description: 'Enable Telegram Stars payment for archive access',
      default: 'false',
    },
  ];
}

/**
 * Get environment variable values for a managed bot
 * Sensitive values are masked with ***
 */
export async function getEnvValues(botId: string): Promise<Record<string, string>> {
  const bot = await getManagedBotInfo(botId);
  if (!bot) throw new Error('Managed bot not found');

  const envPath = path.join(bot.installDir, '.env');
  if (!fs.existsSync(envPath)) {
    return {};
  }

  const content = fs.readFileSync(envPath, 'utf-8');
  const values: Record<string, string> = {};

  for (const line of content.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    const eqIndex = trimmed.indexOf('=');
    if (eqIndex === -1) continue;

    const key = trimmed.substring(0, eqIndex).trim();
    let value = trimmed.substring(eqIndex + 1).trim();

    // Remove quotes if present
    if ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }

    // Mask sensitive values
    const schema = getEnvSchema().find(s => s.key === key);
    if (schema?.sensitive) {
      values[key] = value ? '***' : '';
    } else {
      values[key] = value;
    }
  }

  return values;
}

/**
 * Validate environment variable changes
 */
export function validateEnvChanges(
  updates: Record<string, string>
): { valid: boolean; errors: EnvValidationError[] } {
  const errors: EnvValidationError[] = [];
  const schema = getEnvSchema();

  for (const [key, value] of Object.entries(updates)) {
    const meta = schema.find(s => s.key === key);
    if (!meta) {
      errors.push({ key, error: 'Unknown environment variable' });
      continue;
    }

    // Check required
    if (meta.required && !value) {
      errors.push({ key, error: 'Required field cannot be empty' });
      continue;
    }

    // Skip validation for empty optional fields
    if (!meta.required && !value) continue;

    // Type validation
    if (meta.type === 'number' || meta.type === 'port') {
      const num = parseInt(value, 10);
      if (isNaN(num)) {
        errors.push({ key, error: 'Must be a valid number' });
        continue;
      }
      if (meta.min !== undefined && num < meta.min) {
        errors.push({ key, error: `Must be at least ${meta.min}` });
        continue;
      }
      if (meta.max !== undefined && num > meta.max) {
        errors.push({ key, error: `Must be at most ${meta.max}` });
        continue;
      }
    }

    if (meta.type === 'boolean') {
      if (value !== 'true' && value !== 'false') {
        errors.push({ key, error: 'Must be "true" or "false"' });
        continue;
      }
    }

    if (meta.type === 'url' && value) {
      try {
        new URL(value);
      } catch {
        errors.push({ key, error: 'Must be a valid URL' });
        continue;
      }
    }

    // Pattern validation
    if (meta.pattern && value) {
      const regex = new RegExp(meta.pattern);
      if (!regex.test(value)) {
        errors.push({ key, error: 'Invalid format' });
        continue;
      }
    }
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

/**
 * Detect which changes require restart
 */
export function detectHotReload(updates: Record<string, string>): {
  hotReloadable: string[];
  requiresRestart: string[];
} {
  const hotReloadable: string[] = [];
  const requiresRestart: string[] = [];

  for (const key of Object.keys(updates)) {
    if (HOT_RELOAD_VARS.has(key)) {
      hotReloadable.push(key);
    } else {
      requiresRestart.push(key);
    }
  }

  return { hotReloadable, requiresRestart };
}

/**
 * Update environment variables atomically
 */
export async function updateEnvValues(
  botId: string,
  updates: Record<string, string>,
  performRestart: boolean = false,
  changedBy: number
): Promise<EnvUpdateResult> {
  const bot = await getManagedBotInfo(botId);
  if (!bot) throw new Error('Managed bot not found');

  // Validate first
  const validation = validateEnvChanges(updates);
  if (!validation.valid) {
    return {
      success: false,
      hotReloadable: [],
      requiresRestart: [],
      restarted: false,
      errors: validation.errors,
    };
  }

  const envPath = path.join(bot.installDir, '.env');
  if (!fs.existsSync(envPath)) {
    throw new Error('.env file not found');
  }

  // Backup .env before changes
  const backupPath = `${envPath}.backup.${Date.now()}`;
  fs.copyFileSync(envPath, backupPath);

  try {
    // Read current .env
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

    // Write atomically (write to temp file, then rename)
    const tempPath = `${envPath}.tmp`;
    fs.writeFileSync(tempPath, newLines.join('\n'), 'utf-8');
    fs.renameSync(tempPath, envPath);

    // Detect hot reload vs restart
    const { hotReloadable, requiresRestart } = detectHotReload(updates);

    // Perform restart if requested and required
    let restarted = false;
    if (performRestart && requiresRestart.length > 0) {
      try {
        await restartBot(botId);
        restarted = true;
      } catch (error) {
        // Rollback on restart failure
        fs.copyFileSync(backupPath, envPath);
        throw error;
      }
    }

    // Log to audit table
    await logEnvChanges(botId, updates, changedBy, hotReloadable.length, requiresRestart.length, restarted);

    // Cleanup backup after successful update
    fs.unlinkSync(backupPath);

    return {
      success: true,
      hotReloadable,
      requiresRestart,
      restarted,
    };

  } catch (error) {
    // Restore backup on any error
    if (fs.existsSync(backupPath)) {
      fs.copyFileSync(backupPath, envPath);
      fs.unlinkSync(backupPath);
    }
    throw error;
  }
}

/**
 * Log environment changes to audit table
 */
async function logEnvChanges(
  botId: string,
  changes: Record<string, string>,
  changedBy: number,
  hotReloadableCount: number,
  restartRequiredCount: number,
  restartPerformed: boolean
): Promise<void> {
  // Get old values for diff
  const oldValues = await getEnvValues(botId);
  const changeDiff: Record<string, { old: string; new: string }> = {};

  for (const [key, newValue] of Object.entries(changes)) {
    changeDiff[key] = {
      old: oldValues[key] || '',
      new: newValue,
    };
  }

  const now = Math.floor(Date.now() / 1000);

  await EnvChangeModel.create({
    _id: randomUUID(),
    botId,
    changedByTelegramId: changedBy,
    changes: changeDiff,
    hotReloadableCount,
    restartRequiredCount,
    restartPerformed,
    createdAt: now,
  });

  // Log to audit log
  await logAuditEvent({
    event: 'env_variables_updated',
    userTelegramId: changedBy,
    resourceType: 'bot',
    resourceId: botId,
    severity: restartPerformed ? 'warning' : 'info',
    data: {
      changedKeys: Object.keys(changes),
      hotReloadableCount,
      restartRequiredCount,
      restartPerformed,
    },
  });
}

/**
 * Get environment change history for a bot
 */
export async function getEnvChangesHistory(botId: string, limit: number = 50): Promise<any[]> {
  const docs = await EnvChangeModel.find({ botId })
    .sort({ createdAt: -1 })
    .limit(limit)
    .lean();

  return docs.map(doc => ({
    id: doc._id,
    changed_by_telegram_id: doc.changedByTelegramId,
    changes: doc.changes,
    hot_reloadable_count: doc.hotReloadableCount,
    restart_required_count: doc.restartRequiredCount,
    restart_performed: doc.restartPerformed,
    created_at: doc.createdAt,
  }));
}
