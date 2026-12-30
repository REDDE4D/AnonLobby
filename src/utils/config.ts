// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import dotenv from "dotenv";

dotenv.config();

interface Config {
  botToken: string;
  databaseUrl: string;
  nodeEnv: string;
  initialAdminTelegramId?: string;
  // Database connection pool settings
  dbPoolMaxConnections: number;
  // Database retry configuration
  dbRetryMaxRetries: number;
  dbRetryInitialDelayMs: number;
  dbRetryMaxDelayMs: number;
  dbRetryBackoffMultiplier: number;
  // Database transaction timeout
  dbTransactionTimeoutMs: number;
  // Media group size limit to prevent queue flooding
  maxMediaGroupSize: number;
  // Health check HTTP server port
  healthCheckPort: number;
  // Message relay timeout (in milliseconds)
  // Self-hosted Bot API needs longer timeout due to media file downloads
  messageRelayTimeoutMs: number;
  // Maximum file size in bytes (default: 2GB, Telegram's Bot API limit)
  maxFileSize: number;
  // Redis configuration (for BullMQ job queues)
  redisHost: string;
  redisPort: number;
  redisPassword?: string;
  redisDb: number;
  queuePrefix: string;
  // Queue worker configuration
  queueMaxJobsPerSecond: number;
  // Bull Board dashboard (legacy - per-instance)
  bullBoardEnabled: boolean;
  bullBoardPort: number;
  // Standalone Bull Board dashboard
  bullBoardStandaloneEnabled: boolean;
  bullBoardStandalonePort: number;
  bullBoardQueuePattern: string;
  bullBoardRefreshInterval: number;
  bullBoardUsername?: string;
  bullBoardPassword?: string;
  // Archive payments feature flag (Telegram Stars)
  archivePaymentsEnabled: boolean;
  // User account check configuration
  userCheckEnabled: boolean;
  userCheckBatchSize: number;
  userCheckDelayMs: number;
  // Dashboard configuration
  dashboardJwtSecret: string;
  dashboardSecureCookies: boolean;
  // Dashboard API key for multi-bot dashboard authentication
  dashboardApiKey?: string;
  // WebSocket configuration for real-time dashboard updates
  websocketEnabled: boolean;
  // CORS allowlist for production (comma-separated origins). When unset in production,
  // CORS falls back to same-origin only.
  allowedOrigins: string[];
  // Message mapping Redis cache configuration
  mappingCacheTtlHours: number;
}

/**
 * Parse and validate environment variables
 * Throws an error if critical variables are missing
 */
function parseConfig(): Config {
  const requiredVars = [
    "BOT_TOKEN",
    "DATABASE_URL",
  ];

  const missing = requiredVars.filter((varName) => !process.env[varName]);

  if (missing.length > 0) {
    throw new Error(
      `Missing required environment variables: ${missing.join(", ")}\n` +
        "Please check your .env file against .env.example"
    );
  }

  // Helper function to parse and validate integer environment variables
  const parseIntWithValidation = (
    value: string | undefined,
    defaultValue: string,
    varName: string,
    allowNegative: boolean = false
  ): number => {
    const parsed = parseInt(value || defaultValue, 10);
    if (isNaN(parsed)) {
      throw new Error(
        `Invalid ${varName}: must be a valid integer, got "${value}"`
      );
    }
    if (!allowNegative && parsed < 0) {
      throw new Error(
        `Invalid ${varName}: must be a non-negative integer, got ${parsed}`
      );
    }
    return parsed;
  };

  // Helper function to parse optional integer environment variables
  const parseOptionalInt = (
    value: string | undefined,
    varName: string
  ): number | undefined => {
    if (!value) return undefined;
    const parsed = parseInt(value, 10);
    if (isNaN(parsed)) {
      throw new Error(
        `Invalid ${varName}: must be a valid integer, got "${value}"`
      );
    }
    return parsed;
  };

  // Detect if using PgBouncer by checking connection string
  const databaseUrl = process.env.DATABASE_URL!;
  const isPgBouncer =
    databaseUrl.includes(":6432") || // PgBouncer default port
    databaseUrl.includes("pgbouncer") || // PgBouncer in hostname
    databaseUrl.includes("bouncer"); // Generic bouncer in hostname

  // Smart default for max connections:
  // - 50 if using PgBouncer (increased for better burst handling)
  // - 20 if direct PostgreSQL connection (safer for default max_connections=100)
  const defaultMaxConnections = isPgBouncer ? "50" : "20";

  const maxConnections = parseIntWithValidation(
    process.env.DB_POOL_MAX_CONNECTIONS,
    defaultMaxConnections,
    "DB_POOL_MAX_CONNECTIONS"
  );

  // Validate reasonable range (1-100)
  if (maxConnections < 1 || maxConnections > 100) {
    throw new Error(
      `DB_POOL_MAX_CONNECTIONS must be between 1 and 100, got ${maxConnections}`
    );
  }

  // Warn if using high connection count without PgBouncer
  if (maxConnections > 30 && !isPgBouncer) {
    // Use console.warn to avoid circular dependency (logger imports config)
    console.warn(
      `[CONFIG] WARNING: DB_POOL_MAX_CONNECTIONS is set to ${maxConnections} but PgBouncer not detected in DATABASE_URL. ` +
        `This may exceed PostgreSQL's max_connections limit. Consider using PgBouncer or reducing the pool size.`
    );
  }

  const configObj: Config = {
    botToken: process.env.BOT_TOKEN!,
    databaseUrl,
    nodeEnv: process.env.NODE_ENV || "development",
    initialAdminTelegramId: process.env.INITIAL_ADMIN_TELEGRAM_ID,
    // Database connection pool configuration
    dbPoolMaxConnections: maxConnections,
    // Database retry configuration (with sensible defaults)
    dbRetryMaxRetries: parseIntWithValidation(
      process.env.DB_RETRY_MAX_RETRIES,
      "3",
      "DB_RETRY_MAX_RETRIES"
    ),
    dbRetryInitialDelayMs: parseIntWithValidation(
      process.env.DB_RETRY_INITIAL_DELAY_MS,
      "100",
      "DB_RETRY_INITIAL_DELAY_MS"
    ),
    dbRetryMaxDelayMs: parseIntWithValidation(
      process.env.DB_RETRY_MAX_DELAY_MS,
      "5000",
      "DB_RETRY_MAX_DELAY_MS"
    ),
    dbRetryBackoffMultiplier: parseIntWithValidation(
      process.env.DB_RETRY_BACKOFF_MULTIPLIER,
      "2",
      "DB_RETRY_BACKOFF_MULTIPLIER"
    ),
    // Database transaction timeout - configurable for different operations
    dbTransactionTimeoutMs: parseIntWithValidation(
      process.env.DB_TRANSACTION_TIMEOUT_MS,
      "30000",
      "DB_TRANSACTION_TIMEOUT_MS"
    ),
    // Media group size limit - prevents queue flooding from large albums
    maxMediaGroupSize: parseIntWithValidation(
      process.env.MAX_MEDIA_GROUP_SIZE,
      "10",
      "MAX_MEDIA_GROUP_SIZE"
    ),
    // Health check HTTP server port - for monitoring and load balancer health checks
    healthCheckPort: parseIntWithValidation(
      process.env.HEALTH_CHECK_PORT,
      "3000",
      "HEALTH_CHECK_PORT"
    ),
    // Message relay timeout - longer for self-hosted Bot API
    // Self-hosted: 7 minutes (needs to download/upload media files)
    // Official API: 3.5 minutes (uses file_id references, faster)
    messageRelayTimeoutMs: parseIntWithValidation(
      process.env.MESSAGE_RELAY_TIMEOUT_MS,
      process.env.TELEGRAM_API_ROOT &&
        process.env.TELEGRAM_API_ROOT !== "https://api.telegram.org"
        ? "420000" // 7 minutes for self-hosted
        : "210000", // 3.5 minutes for official API
      "MESSAGE_RELAY_TIMEOUT_MS"
    ),
    // Maximum file size in bytes - Telegram's Bot API limit is 2GB (2147483648 bytes)
    // This applies to all media types: photos, videos, documents, audio, etc.
    maxFileSize: parseIntWithValidation(
      process.env.MAX_FILE_SIZE,
      "2147483648", // 2GB in bytes (2 * 1024 * 1024 * 1024)
      "MAX_FILE_SIZE"
    ),
    // Redis configuration (for BullMQ job queues)
    redisHost: process.env.REDIS_HOST || "localhost",
    redisPort: parseIntWithValidation(
      process.env.REDIS_PORT,
      "6379",
      "REDIS_PORT"
    ),
    redisPassword: process.env.REDIS_PASSWORD || undefined,
    redisDb: parseIntWithValidation(process.env.REDIS_DB, "0", "REDIS_DB"),
    queuePrefix: process.env.QUEUE_PREFIX || "",
    // Queue worker configuration
    queueMaxJobsPerSecond: parseIntWithValidation(
      process.env.QUEUE_MAX_JOBS_PER_SECOND,
      "5", // Reduced from 10 to stay under Telegram rate limits
      "QUEUE_MAX_JOBS_PER_SECOND"
    ),
    // Bull Board dashboard (legacy - per-instance)
    bullBoardEnabled: process.env.BULL_BOARD_ENABLED === "true",
    bullBoardPort: parseIntWithValidation(
      process.env.BULL_BOARD_PORT,
      "3001",
      "BULL_BOARD_PORT"
    ),
    // Standalone Bull Board dashboard
    bullBoardStandaloneEnabled: process.env.BULL_BOARD_STANDALONE_ENABLED === "true",
    bullBoardStandalonePort: parseIntWithValidation(
      process.env.BULL_BOARD_STANDALONE_PORT,
      "3005",
      "BULL_BOARD_STANDALONE_PORT"
    ),
    bullBoardQueuePattern: process.env.BULL_BOARD_QUEUE_PATTERN || "*",
    bullBoardRefreshInterval: parseIntWithValidation(
      process.env.BULL_BOARD_REFRESH_INTERVAL,
      "60000", // 1 minute
      "BULL_BOARD_REFRESH_INTERVAL"
    ),
    bullBoardUsername: process.env.BULL_BOARD_USERNAME,
    bullBoardPassword: process.env.BULL_BOARD_PASSWORD,
    // Archive payments feature flag (defaults to true for backward compatibility)
    archivePaymentsEnabled: process.env.ARCHIVE_PAYMENTS_ENABLED !== "false",
    // User account check configuration
    userCheckEnabled: process.env.USER_CHECK_ENABLED === "true",
    userCheckBatchSize: parseIntWithValidation(
      process.env.USER_CHECK_BATCH_SIZE,
      "20",
      "USER_CHECK_BATCH_SIZE"
    ),
    userCheckDelayMs: parseIntWithValidation(
      process.env.USER_CHECK_DELAY_MS,
      "1000",
      "USER_CHECK_DELAY_MS"
    ),
    // Dashboard configuration
    dashboardJwtSecret: process.env.DASHBOARD_JWT_SECRET || "",
    dashboardSecureCookies: process.env.DASHBOARD_SECURE_COOKIES === "true", // Set to true for HTTPS
    // Dashboard API key for multi-bot dashboard authentication
    dashboardApiKey: process.env.DASHBOARD_API_KEY || undefined,
    // WebSocket configuration - enabled by default when dashboard is enabled
    websocketEnabled: process.env.WEBSOCKET_ENABLED !== "false",
    // Comma-separated list of origins allowed to call the API / open WebSocket
    // connections in production. Empty list = same-origin only.
    allowedOrigins: (process.env.ALLOWED_ORIGINS || "")
      .split(",")
      .map((s) => s.trim())
      .filter((s) => s.length > 0),
    // Message mapping Redis cache TTL (default: 4 hours)
    // Controls how long mappings stay in Redis before expiring
    // Longer TTL = more cache hits but more memory usage
    mappingCacheTtlHours: parseIntWithValidation(
      process.env.MAPPING_CACHE_TTL_HOURS,
      "4",
      "MAPPING_CACHE_TTL_HOURS"
    ),
  };

  // Validate dashboard configuration
  // If dashboard is enabled, JWT secret MUST be configured for security
  const dashboardEnabledInEnv = process.env.DASHBOARD_ENABLED === "true";
  if (dashboardEnabledInEnv && !configObj.dashboardJwtSecret) {
    throw new Error(
      "DASHBOARD_JWT_SECRET is required when DASHBOARD_ENABLED=true. " +
        "Please set a secure, randomly generated secret in your .env file."
    );
  }

  // Warn if JWT secret looks insecure (too short or contains placeholder text)
  if (
    dashboardEnabledInEnv &&
    configObj.dashboardJwtSecret &&
    (configObj.dashboardJwtSecret.length < 32 ||
      configObj.dashboardJwtSecret.includes("change") ||
      configObj.dashboardJwtSecret.includes("secret") ||
      configObj.dashboardJwtSecret.includes("placeholder"))
  ) {
    // The logger imports config and is unavailable until parsing finishes.
    console.warn(
      "[CONFIG] WARNING: DASHBOARD_JWT_SECRET appears insecure. " +
        "Use a randomly generated string of at least 32 characters."
    );
  }

  return configObj;
}

export const config = parseConfig();
