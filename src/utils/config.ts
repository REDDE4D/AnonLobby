import dotenv from "dotenv";

dotenv.config();

interface Config {
  botToken: string;
  databaseUrl: string;
  adminGroupChatId: string;
  modGroupChatId: string;
  backupGroupChatId?: string;
  backupGroupReputationThreshold: number;
  lobbyName: string;
  nodeEnv: string;
  initialAdminTelegramId?: string;
  // Database connection pool settings
  dbPoolMaxConnections: number;
  // Database retry configuration
  dbRetryMaxRetries: number;
  dbRetryInitialDelayMs: number;
  dbRetryMaxDelayMs: number;
  dbRetryBackoffMultiplier: number;
  // Topic IDs for forum groups (optional)
  approvalTopicId?: number;
  auditLogTopicId?: number;
  botLogTopicId?: number;
  flagTopicId?: number;
  purchaseTopicId?: number;
  // Telegram API configuration
  telegramApiRoot: string;
  // Cache configuration
  cacheDefaultMaxSize: number;
  cacheSmallMaxSize: number;
  // Database transaction timeout
  dbTransactionTimeoutMs: number;
  // Media group size limit to prevent queue flooding
  maxMediaGroupSize: number;
  // Health check HTTP server port
  healthCheckPort: number;
  // Skip pending updates on restart
  skipPendingUpdatesOnRestart: boolean;
  // Clear queues on restart
  clearQueuesOnRestart: boolean;
  // Maintenance mode - blocks media processing, only accepts text
  maintenanceMode: boolean;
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
  queueWorkerConcurrency: number;
  queueMaxJobsPerSecond: number;
  queueJobTimeout: number;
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
  // Queue feature flag (for gradual rollout)
  queueEnabled: boolean;
  // Archive payments feature flag (Telegram Stars)
  archivePaymentsEnabled: boolean;
  // Message mapping retention period (in days)
  // Determines how long relayed_messages records are kept before cleanup
  // Longer retention = reactions work on older messages but larger DB
  messageMappingRetentionDays: number;
  // Auto-scaler configuration
  autoscalerEnabled: boolean;
  autoscalerMonitorIntervalMs: number;
  autoscalerMinWorkers: number;
  autoscalerMaxWorkers: number;
  autoscalerBaselineWorkers: number;
  autoscalerScaleUpWaitingJobs: number;
  autoscalerScaleUpMaxWaitSeconds: number;
  autoscalerScaleUpUtilization: number;
  autoscalerScaleDownWaitingJobs: number;
  autoscalerScaleDownUtilization: number;
  autoscalerScaleDownIdleSeconds: number;
  autoscalerScaleUpBy: number;
  autoscalerScaleDownBy: number;
  autoscalerScaleUpCooldownSeconds: number;
  autoscalerScaleDownCooldownSeconds: number;
  // User account check configuration
  userCheckEnabled: boolean;
  userCheckBatchSize: number;
  userCheckDelayMs: number;
}

/**
 * Parse and validate environment variables
 * Throws an error if critical variables are missing
 */
function parseConfig(): Config {
  const requiredVars = [
    "BOT_TOKEN",
    "DATABASE_URL",
    "ADMIN_GROUP_CHAT_ID",
    "MOD_GROUP_CHAT_ID",
    "LOBBY_NAME",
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
    // Lazy load logger to avoid circular dependency (logger imports config)
    const { logger } = require("./logger");
    logger.warn(
      `[CONFIG] WARNING: DB_POOL_MAX_CONNECTIONS is set to ${maxConnections} but PgBouncer not detected in DATABASE_URL. ` +
        `This may exceed PostgreSQL's max_connections limit. Consider using PgBouncer or reducing the pool size.`
    );
  }

  return {
    botToken: process.env.BOT_TOKEN!,
    databaseUrl,
    adminGroupChatId: process.env.ADMIN_GROUP_CHAT_ID!,
    modGroupChatId: process.env.MOD_GROUP_CHAT_ID!,
    backupGroupChatId: process.env.BACKUP_GROUP_CHAT_ID,
    backupGroupReputationThreshold: parseIntWithValidation(
      process.env.BACKUP_GROUP_REPUTATION_THRESHOLD,
      "250",
      "BACKUP_GROUP_REPUTATION_THRESHOLD"
    ),
    lobbyName: process.env.LOBBY_NAME!,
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
    // Parse optional topic IDs for forum groups
    approvalTopicId: parseOptionalInt(
      process.env.APPROVAL_TOPIC_ID,
      "APPROVAL_TOPIC_ID"
    ),
    auditLogTopicId: parseOptionalInt(
      process.env.AUDIT_LOG_TOPIC_ID,
      "AUDIT_LOG_TOPIC_ID"
    ),
    botLogTopicId: parseOptionalInt(
      process.env.BOT_LOG_TOPIC_ID,
      "BOT_LOG_TOPIC_ID"
    ),
    flagTopicId: parseOptionalInt(process.env.FLAG_TOPIC_ID, "FLAG_TOPIC_ID"),
    purchaseTopicId: parseOptionalInt(
      process.env.PURCHASE_TOPIC_ID,
      "PURCHASE_TOPIC_ID"
    ),
    // Telegram API root - defaults to official API, can override with self-hosted
    telegramApiRoot:
      process.env.TELEGRAM_API_ROOT || "https://api.telegram.org",
    // Cache configuration - configurable for different deployment sizes
    cacheDefaultMaxSize: parseIntWithValidation(
      process.env.CACHE_DEFAULT_MAX_SIZE,
      "50000",
      "CACHE_DEFAULT_MAX_SIZE"
    ),
    cacheSmallMaxSize: parseIntWithValidation(
      process.env.CACHE_SMALL_MAX_SIZE,
      "10000",
      "CACHE_SMALL_MAX_SIZE"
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
    // Skip pending updates on restart - prevents processing old messages
    skipPendingUpdatesOnRestart:
      process.env.SKIP_PENDING_UPDATES_ON_RESTART === "true",
    // Clear queues on restart - resets bot state for recovery
    clearQueuesOnRestart: process.env.CLEAR_QUEUES_ON_RESTART === "true",
    // Maintenance mode - blocks media processing, only accepts text
    maintenanceMode: process.env.MAINTENANCE_MODE === "true",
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
    queueWorkerConcurrency: parseIntWithValidation(
      process.env.QUEUE_WORKER_CONCURRENCY,
      "3", // Reduced from 5 to prevent job pile-up and reduce rate limiting
      "QUEUE_WORKER_CONCURRENCY"
    ),
    queueMaxJobsPerSecond: parseIntWithValidation(
      process.env.QUEUE_MAX_JOBS_PER_SECOND,
      "5", // Reduced from 10 to stay under Telegram rate limits
      "QUEUE_MAX_JOBS_PER_SECOND"
    ),
    queueJobTimeout: parseIntWithValidation(
      process.env.QUEUE_JOB_TIMEOUT,
      "900000", // 15 minutes (increased from 5 min for large-scale relay with 1000+ users)
      "QUEUE_JOB_TIMEOUT"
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
    // Queue feature flag (for gradual rollout)
    queueEnabled: process.env.QUEUE_ENABLED === "true",
    // Archive payments feature flag (defaults to true for backward compatibility)
    archivePaymentsEnabled: process.env.ARCHIVE_PAYMENTS_ENABLED !== "false",
    // Message mapping retention period in days
    // Default: 30 days (balances DB size with reaction functionality)
    // Note: Longer periods allow reactions on older messages but increase DB size
    messageMappingRetentionDays: parseIntWithValidation(
      process.env.MESSAGE_MAPPING_RETENTION_DAYS,
      "30",
      "MESSAGE_MAPPING_RETENTION_DAYS"
    ),
    // Auto-scaler configuration
    autoscalerEnabled: process.env.AUTOSCALER_ENABLED === "true",
    autoscalerMonitorIntervalMs: parseIntWithValidation(
      process.env.AUTOSCALER_MONITOR_INTERVAL_MS,
      "10000",
      "AUTOSCALER_MONITOR_INTERVAL_MS"
    ),
    autoscalerMinWorkers: parseIntWithValidation(
      process.env.AUTOSCALER_MIN_WORKERS,
      "1",
      "AUTOSCALER_MIN_WORKERS"
    ),
    autoscalerMaxWorkers: parseIntWithValidation(
      process.env.AUTOSCALER_MAX_WORKERS,
      "5",
      "AUTOSCALER_MAX_WORKERS"
    ),
    autoscalerBaselineWorkers: parseIntWithValidation(
      process.env.AUTOSCALER_BASELINE_WORKERS,
      "3",
      "AUTOSCALER_BASELINE_WORKERS"
    ),
    autoscalerScaleUpWaitingJobs: parseIntWithValidation(
      process.env.AUTOSCALER_SCALE_UP_WAITING_JOBS,
      "50",
      "AUTOSCALER_SCALE_UP_WAITING_JOBS"
    ),
    autoscalerScaleUpMaxWaitSeconds: parseIntWithValidation(
      process.env.AUTOSCALER_SCALE_UP_MAX_WAIT_SECONDS,
      "30",
      "AUTOSCALER_SCALE_UP_MAX_WAIT_SECONDS"
    ),
    autoscalerScaleUpUtilization: parseFloat(
      process.env.AUTOSCALER_SCALE_UP_UTILIZATION || "0.8"
    ),
    autoscalerScaleDownWaitingJobs: parseIntWithValidation(
      process.env.AUTOSCALER_SCALE_DOWN_WAITING_JOBS,
      "5",
      "AUTOSCALER_SCALE_DOWN_WAITING_JOBS"
    ),
    autoscalerScaleDownUtilization: parseFloat(
      process.env.AUTOSCALER_SCALE_DOWN_UTILIZATION || "0.3"
    ),
    autoscalerScaleDownIdleSeconds: parseIntWithValidation(
      process.env.AUTOSCALER_SCALE_DOWN_IDLE_SECONDS,
      "120",
      "AUTOSCALER_SCALE_DOWN_IDLE_SECONDS"
    ),
    autoscalerScaleUpBy: parseIntWithValidation(
      process.env.AUTOSCALER_SCALE_UP_BY,
      "2",
      "AUTOSCALER_SCALE_UP_BY"
    ),
    autoscalerScaleDownBy: parseIntWithValidation(
      process.env.AUTOSCALER_SCALE_DOWN_BY,
      "1",
      "AUTOSCALER_SCALE_DOWN_BY"
    ),
    autoscalerScaleUpCooldownSeconds: parseIntWithValidation(
      process.env.AUTOSCALER_SCALE_UP_COOLDOWN_SECONDS,
      "30",
      "AUTOSCALER_SCALE_UP_COOLDOWN_SECONDS"
    ),
    autoscalerScaleDownCooldownSeconds: parseIntWithValidation(
      process.env.AUTOSCALER_SCALE_DOWN_COOLDOWN_SECONDS,
      "180",
      "AUTOSCALER_SCALE_DOWN_COOLDOWN_SECONDS"
    ),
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
  };
}

export const config = parseConfig();
