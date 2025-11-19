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

  return {
    botToken: process.env.BOT_TOKEN!,
    databaseUrl: process.env.DATABASE_URL!,
    adminGroupChatId: process.env.ADMIN_GROUP_CHAT_ID!,
    modGroupChatId: process.env.MOD_GROUP_CHAT_ID!,
    lobbyName: process.env.LOBBY_NAME!,
    nodeEnv: process.env.NODE_ENV || "development",
    weeklyMediaRequirement: parseInt(
      process.env.WEEKLY_MEDIA_REQUIREMENT || "25",
      10
    ),
    initialMediaRequirement: parseInt(
      process.env.INITIAL_MEDIA_REQUIREMENT || "5",
      10
    ),
    initialMediaWindowMinutes: parseInt(
      process.env.INITIAL_MEDIA_WINDOW_MINUTES || "30",
      10
    ),
    initialAdminTelegramId: process.env.INITIAL_ADMIN_TELEGRAM_ID,
    userRateLimitPerMinute: parseInt(
      process.env.USER_RATE_LIMIT_PER_MINUTE || "50",
      10
    ),
    // Parse optional topic IDs for forum groups
    approvalTopicId: process.env.APPROVAL_TOPIC_ID
      ? parseInt(process.env.APPROVAL_TOPIC_ID, 10)
      : undefined,
    auditLogTopicId: process.env.AUDIT_LOG_TOPIC_ID
      ? parseInt(process.env.AUDIT_LOG_TOPIC_ID, 10)
      : undefined,
    botLogTopicId: process.env.BOT_LOG_TOPIC_ID
      ? parseInt(process.env.BOT_LOG_TOPIC_ID, 10)
      : undefined,
    flagTopicId: process.env.FLAG_TOPIC_ID
      ? parseInt(process.env.FLAG_TOPIC_ID, 10)
      : undefined,
  };
}

export const config = parseConfig();
