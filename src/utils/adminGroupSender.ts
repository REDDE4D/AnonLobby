// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Admin Group Send Guards
 *
 * Utility functions that null-check config.adminGroupChatId
 * before sending messages. Used across the codebase to support topics-only mode
 * where admin group chat ID is optional.
 */

import { Api } from "grammy";
import type { Message } from "grammy/types";
import * as dynamicSettings from './dynamicSettings';
import { getCachedFederationInfo } from "../bot/services/federationService";

/**
 * Send a message to the admin group, if configured.
 * Returns the sent message, or null if no admin group is configured.
 */
export async function sendToAdminGroup(
  api: Api,
  message: string,
  options?: Record<string, any>
): Promise<Message.TextMessage | null> {
  // Use federation's shared admin group if the bot doesn't have its own
  const federation = getCachedFederationInfo();
  const chatId = dynamicSettings.getAdminGroupChatId()
    || (federation?.settings.sharedAdminGroup ? federation.adminGroupChatId : null);

  if (!chatId) return null;

  // Prefix with lobby name when in a federation with shared admin group
  const prefixedMessage = federation?.settings.sharedAdminGroup
    ? `[${dynamicSettings.getLobbyName()}] ${message}`
    : message;

  return api.sendMessage(chatId, prefixedMessage, options);
}

/**
 * Delete a message from the admin group, if configured.
 * Returns true if deleted, false if admin group is not configured.
 */
export async function deleteFromAdminGroup(
  api: Api,
  messageId: number
): Promise<boolean> {
  const chatId = getAdminGroupChatId();
  if (!chatId) return false;
  await api.deleteMessage(chatId, messageId);
  return true;
}

/**
 * Check if admin group is configured (own or federation shared).
 */
export function isAdminGroupConfigured(): boolean {
  return !!getAdminGroupChatId();
}

/**
 * Get admin group chat ID as a number, or null if not configured.
 */
export function getAdminGroupChatIdNum(): number | null {
  const chatId = getAdminGroupChatId();
  if (!chatId) return null;
  return parseInt(chatId, 10);
}

/**
 * Get the effective admin group chat ID — own config or federation shared.
 */
function getAdminGroupChatId(): string | null {
  const adminGroupChatId = dynamicSettings.getAdminGroupChatId();
  if (adminGroupChatId) return adminGroupChatId;
  const federation = getCachedFederationInfo();
  if (federation?.settings.sharedAdminGroup && federation.adminGroupChatId) {
    return federation.adminGroupChatId;
  }
  return null;
}

