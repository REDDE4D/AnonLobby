// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Telegram Validation Service
 * Validates bot tokens and chat IDs via the Telegram Bot API
 */

export interface TelegramBotInfo {
  id: number;
  is_bot: boolean;
  first_name: string;
  username: string;
  can_join_groups: boolean;
  can_read_all_group_messages: boolean;
  supports_inline_queries: boolean;
}

export interface TokenValidationResult {
  valid: boolean;
  botInfo?: TelegramBotInfo;
  error?: string;
}

export interface ChatValidationResult {
  valid: boolean;
  chatTitle?: string;
  chatType?: string;
  error?: string;
}

export interface BotPermissions {
  isAdmin: boolean;
  canDeleteMessages: boolean;
  canManageTopics: boolean;
  status: string; // 'administrator', 'creator', 'member', etc.
}

export interface TopicDetectionResult {
  found: boolean;
  topicId?: number;
  topicName?: string;
}

export interface AdminGroupValidationResult {
  valid: boolean;
  chatTitle?: string;
  chatType?: string;
  isForum?: boolean;
  botPermissions?: BotPermissions;
  /** Raw list of topic IDs that were detected in the forum group */
  detectedTopicIds?: number[];
  existingTopics?: {
    approval?: TopicDetectionResult;
    auditLog?: TopicDetectionResult;
    botLog?: TopicDetectionResult;
    flag?: TopicDetectionResult;
    purchase?: TopicDetectionResult;
  };
  error?: string;
}

interface TelegramApiResponse {
  ok: boolean;
  description?: string;
  result?: any;
}

/**
 * Validate a bot token by calling Telegram's getMe API
 */
export async function validateBotToken(token: string): Promise<TokenValidationResult> {
  try {
    if (!token || !token.includes(':')) {
      return { valid: false, error: 'Invalid token format. Expected format: 123456:ABC-DEF...' };
    }

    const response = await fetch(`https://api.telegram.org/bot${token}/getMe`, {
      signal: AbortSignal.timeout(10000),
    });

    const data = (await response.json()) as TelegramApiResponse;

    if (!data.ok) {
      return { valid: false, error: data.description || 'Invalid bot token' };
    }

    return {
      valid: true,
      botInfo: data.result as TelegramBotInfo,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    return { valid: false, error: `Failed to validate token: ${message}` };
  }
}

/**
 * Validate a chat ID by calling Telegram's getChat API
 */
export async function validateChatId(token: string, chatId: string): Promise<ChatValidationResult> {
  try {
    if (!chatId) {
      return { valid: false, error: 'Chat ID is required' };
    }

    const response = await fetch(`https://api.telegram.org/bot${token}/getChat?chat_id=${encodeURIComponent(chatId)}`, {
      signal: AbortSignal.timeout(10000),
    });

    const data = (await response.json()) as TelegramApiResponse;

    if (!data.ok) {
      return { valid: false, error: data.description || 'Invalid chat ID' };
    }

    return {
      valid: true,
      chatTitle: data.result?.title || data.result?.first_name || 'Unknown',
      chatType: data.result?.type,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    return { valid: false, error: `Failed to validate chat: ${message}` };
  }
}

/**
 * Validate admin group access - checks if bot is admin with required permissions
 * and detects existing forum topics
 */
export async function validateAdminGroupAccess(
  token: string,
  chatId: string
): Promise<AdminGroupValidationResult> {
  try {
    if (!chatId) {
      return { valid: false, error: 'Chat ID is required' };
    }

    // Get bot info to retrieve bot user ID
    const botInfoResponse = await fetch(`https://api.telegram.org/bot${token}/getMe`, {
      signal: AbortSignal.timeout(10000),
    });
    const botInfoData = (await botInfoResponse.json()) as TelegramApiResponse;

    if (!botInfoData.ok) {
      const desc = botInfoData.description || 'unknown error';
      const status = botInfoResponse.status;
      console.error('[telegramValidation] getMe failed', { status, description: desc });
      const hint = status === 401
        ? ' — the stored bot token is invalid or revoked. Rotate the token from the dashboard.'
        : '';
      return { valid: false, error: `Failed to get bot information: ${desc} (HTTP ${status})${hint}` };
    }

    const botUserId = botInfoData.result.id;

    // Get chat information
    const chatResponse = await fetch(
      `https://api.telegram.org/bot${token}/getChat?chat_id=${encodeURIComponent(chatId)}`,
      { signal: AbortSignal.timeout(10000) }
    );
    const chatData = (await chatResponse.json()) as TelegramApiResponse;

    if (!chatData.ok) {
      return { valid: false, error: chatData.description || 'Invalid chat ID' };
    }

    const chat = chatData.result;
    const isForum = chat.is_forum === true;

    // Get bot's member status in the group
    const memberResponse = await fetch(
      `https://api.telegram.org/bot${token}/getChatMember?chat_id=${encodeURIComponent(chatId)}&user_id=${botUserId}`,
      { signal: AbortSignal.timeout(10000) }
    );
    const memberData = (await memberResponse.json()) as TelegramApiResponse;

    if (!memberData.ok) {
      return {
        valid: false,
        chatTitle: chat.title,
        chatType: chat.type,
        error: 'Bot is not a member of this group',
      };
    }

    const member = memberData.result;
    const status = member.status;
    const isAdmin = status === 'administrator' || status === 'creator';
    const canDeleteMessages = member.can_delete_messages === true || status === 'creator';
    const canManageTopics = member.can_manage_topics === true || status === 'creator';

    const botPermissions: BotPermissions = {
      isAdmin,
      canDeleteMessages,
      canManageTopics,
      status,
    };

    // Validate required permissions
    if (!isAdmin) {
      return {
        valid: false,
        chatTitle: chat.title,
        chatType: chat.type,
        isForum,
        botPermissions,
        error: 'Bot must be promoted to administrator',
      };
    }

    if (!canDeleteMessages) {
      return {
        valid: false,
        chatTitle: chat.title,
        chatType: chat.type,
        isForum,
        botPermissions,
        error: 'Bot is missing required permission: can_delete_messages',
      };
    }

    if (isForum && !canManageTopics) {
      return {
        valid: false,
        chatTitle: chat.title,
        chatType: chat.type,
        isForum,
        botPermissions,
        error: 'Bot is missing required permission: can_manage_topics (required for forum groups)',
      };
    }

    // If forum, detect existing topics
    let existingTopics = {};
    let detectedTopicIds: number[] = [];
    if (isForum) {
      const detection = await detectExistingTopics(token, chatId);
      existingTopics = detection.topicMappings;
      detectedTopicIds = detection.detectedTopicIds;
    }

    return {
      valid: true,
      chatTitle: chat.title,
      chatType: chat.type,
      isForum,
      botPermissions,
      detectedTopicIds,
      existingTopics,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Unknown error';
    return { valid: false, error: `Failed to validate admin group: ${message}` };
  }
}

/**
 * Detect existing forum topics by scanning topic IDs 1-50.
 * Telegram Bot API has no "list topics" endpoint, so we probe by
 * sending (and immediately deleting) a test message to each ID.
 *
 * Returns the raw list of detected topic IDs plus suggested mappings
 * based on any currently-configured topic env vars.
 */
export async function detectExistingTopics(
  token: string,
  chatId: string
): Promise<{
  detectedTopicIds: number[];
  topicMappings: Record<string, TopicDetectionResult>;
}> {
  const detectedTopicIds: number[] = [];

  // Probe topic IDs 1-50 by sending a test message
  for (let topicId = 1; topicId <= 50; topicId++) {
    try {
      const response = await fetch(
        `https://api.telegram.org/bot${token}/sendMessage`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: chatId,
            message_thread_id: topicId,
            text: '🔍 Topic detection',
            disable_notification: true,
          }),
          signal: AbortSignal.timeout(5000),
        }
      );

      const data = (await response.json()) as TelegramApiResponse;

      if (data.ok) {
        detectedTopicIds.push(topicId);

        // Immediately delete the test message
        const messageId = data.result?.message_id;
        if (messageId) {
          await fetch(
            `https://api.telegram.org/bot${token}/deleteMessage?chat_id=${encodeURIComponent(chatId)}&message_id=${messageId}`,
            { signal: AbortSignal.timeout(5000) }
          ).catch(() => { /* Ignore delete failures */ });
        }
      }

      // Delay to avoid rate limiting
      await new Promise((resolve) => setTimeout(resolve, 100));
    } catch (error) {
      // Topic doesn't exist or network error, continue
    }
  }

  // Build suggested mappings — all start as not found
  const topicKeys = ['approval', 'auditLog', 'botLog', 'flag', 'purchase'];
  const topicMappings: Record<string, TopicDetectionResult> = {};
  for (const key of topicKeys) {
    topicMappings[key] = { found: false };
  }

  return { detectedTopicIds, topicMappings };
}

/**
 * Create missing forum topics
 */
export async function createMissingTopics(
  token: string,
  chatId: string,
  topicsToCreate: string[]
): Promise<Record<string, number>> {
  const topicConfig: Record<
    string,
    { name: string; color: number }
  > = {
    approval: { name: 'Approvals', color: 0x3498db }, // Blue
    auditLog: { name: 'Audit Log', color: 0x95a5a6 }, // Gray
    botLog: { name: 'Bot Log', color: 0x2ecc71 }, // Green
    flag: { name: 'Flags', color: 0xe74c3c }, // Red
    purchase: { name: 'Purchase Log', color: 0xf39c12 }, // Yellow
  };

  const createdTopics: Record<string, number> = {};

  for (const topicKey of topicsToCreate) {
    const config = topicConfig[topicKey];
    if (!config) continue;

    try {
      const response = await fetch(
        `https://api.telegram.org/bot${token}/createForumTopic`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: chatId,
            name: config.name,
            icon_color: config.color,
          }),
          signal: AbortSignal.timeout(10000),
        }
      );

      const data = (await response.json()) as TelegramApiResponse;

      if (data.ok) {
        const topicId = data.result.message_thread_id;
        createdTopics[topicKey] = topicId;
      }

      // Add delay to avoid rate limiting
      await new Promise((resolve) => setTimeout(resolve, 100));
    } catch (error) {
      // Topic creation failed, continue with others
      console.error(`Failed to create topic ${config.name}:`, error);
    }
  }

  return createdTopics;
}
