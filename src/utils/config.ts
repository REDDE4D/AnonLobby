import dotenv from "dotenv";

dotenv.config();

interface Config {
  botToken: string;
  databaseUrl: string;
  adminGroupChatId: string;
  modGroupChatId: string;
  lobbyName: string;
  nodeEnv: string;
  weeklyMediaRequirement: number;
  initialMediaRequirement: number;
  initialMediaWindowMinutes: number;
  initialAdminTelegramId?: string;
  userRateLimitPerMinute: number;
  // Topic IDs for forum groups (optional)
  approvalTopicId?: number;
  auditLogTopicId?: number;
  botLogTopicId?: number;
  flagTopicId?: number;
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

  return {
    botToken: process.env.BOT_TOKEN!,
    databaseUrl: process.env.DATABASE_URL!,
    adminGroupChatId: process.env.ADMIN_GROUP_CHAT_ID!,
    modGroupChatId: process.env.MOD_GROUP_CHAT_ID!,
    lobbyName: process.env.LOBBY_NAME!,
    nodeEnv: process.env.NODE_ENV || "development",
    weeklyMediaRequirement: parseIntWithValidation(
      process.env.WEEKLY_MEDIA_REQUIREMENT,
      "25",
      "WEEKLY_MEDIA_REQUIREMENT"
    ),
    initialMediaRequirement: parseIntWithValidation(
      process.env.INITIAL_MEDIA_REQUIREMENT,
      "5",
      "INITIAL_MEDIA_REQUIREMENT"
    ),
    initialMediaWindowMinutes: parseIntWithValidation(
      process.env.INITIAL_MEDIA_WINDOW_MINUTES,
      "30",
      "INITIAL_MEDIA_WINDOW_MINUTES"
    ),
    initialAdminTelegramId: process.env.INITIAL_ADMIN_TELEGRAM_ID,
    userRateLimitPerMinute: parseIntWithValidation(
      process.env.USER_RATE_LIMIT_PER_MINUTE,
      "50",
      "USER_RATE_LIMIT_PER_MINUTE"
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
  };
}

export const config = parseConfig();
