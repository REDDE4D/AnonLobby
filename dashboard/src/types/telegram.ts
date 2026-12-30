// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Telegram API Type Definitions
 * Types for bot validation and forum topic management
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

export interface CreateTopicsRequest {
  botId: string;
  chatId: string;
  topicsToCreate: string[];
}

export interface CreateTopicsResponse {
  success: boolean;
  topicIds: Record<string, number>;
  error?: string;
}
