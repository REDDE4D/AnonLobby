// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Dashboard Server Configuration
 * Standalone configuration for the multi-bot dashboard server
 */

import dotenv from 'dotenv';
import crypto from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';

// ES module equivalent of __dirname
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load .env from dashboard directory if present, otherwise from project root
dotenv.config({ path: path.join(__dirname, '../.env') });
dotenv.config({ path: path.join(__dirname, '../../.env') });

export interface DashboardConfig {
  port: number;
  jwtSecret: string;
  cookieSecret: string;
  superAdminId: number | null;
  /** @deprecated Use DashboardAdminModel in MongoDB instead. Kept for backward compat migration. */
  adminIds: number[];
  secureCookies: boolean;
  nodeEnv: string;
  mongoUri: string;
  healthCheckIntervalMs: number;
  encryptionKey: string;
  rateLimitAuth: number;
  rateLimitApi: number;
  maxSessionsPerUser: number;
  // Bot provisioning
  postgresSuperuserUrl: string;
  // Optional host:port override used in the runtime DATABASE_URL of newly provisioned
  // bots. Lets the dashboard provision admin operations against direct Postgres while
  // pointing bots at PgBouncer. When unset, the runtime URL reuses the superuser host.
  postgresRuntimeHost: string;
  botCodeSourceDir: string;
  botsBaseDir: string;
  redisHost: string;
  redisPort: number;
  redisPassword: string;
  redisDb: number;
  // Host/IP used for bot API URLs (what the browser connects to)
  botApiHost: string;
  // CORS allowed origins for production
  corsOrigins: string[];
  // WebAuthn / Passkey configuration
  webauthnRpId: string;
  webauthnRpName: string;
  webauthnOrigin: string;
  // Telethon bridge (Python venv used to drive @BotFather)
  tdataVenvPython: string;
  tdataScriptsDir: string;
  tdataUploadDir: string;
  botProfilePicturesDir: string;
}

function parseAdminIds(value: string | undefined): number[] {
  if (!value) return [];
  return value
    .split(',')
    .map(id => parseInt(id.trim(), 10))
    .filter(id => !isNaN(id));
}

export function loadConfig(): DashboardConfig {
  const nodeEnv = process.env.NODE_ENV || 'development';
  const isProduction = nodeEnv === 'production';

  // JWT Secret validation
  const jwtSecret = process.env.DASHBOARD_JWT_SECRET;
  if (!jwtSecret || jwtSecret === 'change-this-secret-in-production') {
    if (isProduction) {
      throw new Error('[Dashboard] FATAL: DASHBOARD_JWT_SECRET must be set in production');
    }
    console.warn('[Dashboard] WARNING: DASHBOARD_JWT_SECRET not set or using default. Set a secure secret for production.');
  }
  if (isProduction && jwtSecret && jwtSecret.length < 32) {
    throw new Error('[Dashboard] FATAL: DASHBOARD_JWT_SECRET must be at least 32 characters in production');
  }

  // Encryption key validation
  const encryptionKey = process.env.DASHBOARD_ENCRYPTION_KEY;
  if (isProduction && (!encryptionKey || encryptionKey.length < 32)) {
    throw new Error('[Dashboard] FATAL: DASHBOARD_ENCRYPTION_KEY must be set and at least 32 characters in production');
  }
  if (!encryptionKey) {
    console.warn('[Dashboard] WARNING: DASHBOARD_ENCRYPTION_KEY not set. API keys will not be encrypted.');
  }

  const adminIds = parseAdminIds(process.env.DASHBOARD_ADMIN_IDS);
  if (adminIds.length > 0) {
    console.warn('[Dashboard] DEPRECATED: DASHBOARD_ADMIN_IDS is deprecated. Admins are now managed via DashboardAdminModel in MongoDB. These IDs will be ignored.');
  }

  const superAdminId = process.env.DASHBOARD_SUPER_ADMIN_ID
    ? parseInt(process.env.DASHBOARD_SUPER_ADMIN_ID, 10)
    : null;
  if (superAdminId && isNaN(superAdminId)) {
    throw new Error('[Dashboard] FATAL: DASHBOARD_SUPER_ADMIN_ID must be a valid number');
  }

  // Secure cookies default to true in production, but can be overridden
  const secureCookies = process.env.DASHBOARD_SECURE_COOKIES !== undefined
    ? process.env.DASHBOARD_SECURE_COOKIES === 'true'
    : isProduction;

  // Derive cookie signing secret separately from JWT secret
  const resolvedJwtSecret = jwtSecret || 'dashboard-default-secret-change-me';
  const cookieSecret = process.env.DASHBOARD_COOKIE_SECRET
    || crypto.createHmac('sha256', resolvedJwtSecret).update('cookie-signing').digest('hex');

  return {
    port: parseInt(process.env.DASHBOARD_PORT || '5001', 10),
    jwtSecret: resolvedJwtSecret,
    cookieSecret,
    superAdminId,
    adminIds,
    secureCookies,
    nodeEnv,
    mongoUri: process.env.DASHBOARD_MONGO_URI || 'mongodb://localhost:27017/anonlobby-dashboard',
    healthCheckIntervalMs: parseInt(process.env.DASHBOARD_HEALTH_CHECK_INTERVAL || '30000', 10),
    encryptionKey: encryptionKey || 'dev-encryption-key-not-for-production',
    rateLimitAuth: parseInt(process.env.DASHBOARD_RATE_LIMIT_AUTH || '5', 10),
    rateLimitApi: parseInt(process.env.DASHBOARD_RATE_LIMIT_API || '100', 10),
    maxSessionsPerUser: parseInt(process.env.DASHBOARD_SESSION_MAX_PER_USER || '5', 10),
    // Bot provisioning (validated at provisioning time, not startup)
    postgresSuperuserUrl: process.env.POSTGRES_SUPERUSER_URL || '',
    postgresRuntimeHost: process.env.POSTGRES_RUNTIME_HOST || '',
    botCodeSourceDir: process.env.BOT_CODE_SOURCE_DIR || '',
    botsBaseDir: process.env.BOTS_BASE_DIR || path.join(__dirname, '../../../'),
    redisHost: process.env.REDIS_HOST || 'localhost',
    redisPort: parseInt(process.env.REDIS_PORT || '6379', 10),
    redisPassword: process.env.REDIS_PASSWORD || '',
    redisDb: parseInt(process.env.REDIS_DB || '0', 10),
    botApiHost: process.env.BOT_API_HOST || 'localhost',
    corsOrigins: process.env.DASHBOARD_CORS_ORIGINS
      ? process.env.DASHBOARD_CORS_ORIGINS.split(',').map(o => o.trim()).filter(Boolean)
      : [],
    // WebAuthn / Passkey configuration
    webauthnRpId: process.env.WEBAUTHN_RP_ID || (isProduction ? '' : 'localhost'),
    webauthnRpName: process.env.WEBAUTHN_RP_NAME || 'Panel',
    webauthnOrigin: process.env.WEBAUTHN_ORIGIN || (isProduction ? '' : 'http://localhost:5173'),
    tdataVenvPython: process.env.TDATA_VENV_PYTHON
      || path.join(process.cwd(), 'tdata-venv', 'bin', 'python'),
    tdataScriptsDir: process.env.TDATA_SCRIPTS_DIR
      || path.join(__dirname, 'scripts', 'tg'),
    tdataUploadDir: process.env.TDATA_UPLOAD_DIR
      || path.join(process.cwd(), 'data', 'tdata-uploads'),
    botProfilePicturesDir: process.env.BOT_PROFILE_PICTURES_DIR
      || path.join(process.cwd(), 'data', 'bot-profile-pictures'),
  };
}

export const config = loadConfig();
