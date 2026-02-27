/**
 * Admin/Mod Group Send Guards
 *
 * Utility functions that null-check config.adminGroupChatId / config.modGroupChatId
 * before sending messages. Used across the codebase to support topics-only mode
 * where admin/mod group chat IDs are optional.
 */

import { Api } from "grammy";
import type { Message } from "grammy/types";
import { config } from "./config";

/**
 * Send a message to the admin group, if configured.
 * Returns the sent message, or null if no admin group is configured.
 */
export async function sendToAdminGroup(
  api: Api,
  message: string,
  options?: Record<string, any>
): Promise<Message.TextMessage | null> {
  if (!config.adminGroupChatId) return null;
  return api.sendMessage(config.adminGroupChatId, message, options);
}

/**
 * Send a message to the mod group, if configured.
 * Returns the sent message, or null if no mod group is configured.
 */
export async function sendToModGroup(
  api: Api,
  message: string,
  options?: Record<string, any>
): Promise<Message.TextMessage | null> {
  if (!config.modGroupChatId) return null;
  return api.sendMessage(config.modGroupChatId, message, options);
}

/**
 * Delete a message from the admin group, if configured.
 * Returns true if deleted, false if admin group is not configured.
 */
export async function deleteFromAdminGroup(
  api: Api,
  messageId: number
): Promise<boolean> {
  if (!config.adminGroupChatId) return false;
  await api.deleteMessage(config.adminGroupChatId, messageId);
  return true;
}

/**
 * Delete a message from the mod group, if configured.
 * Returns true if deleted, false if mod group is not configured.
 */
export async function deleteFromModGroup(
  api: Api,
  messageId: number
): Promise<boolean> {
  if (!config.modGroupChatId) return false;
  await api.deleteMessage(config.modGroupChatId, messageId);
  return true;
}

/**
 * Check if admin group is configured.
 */
export function isAdminGroupConfigured(): boolean {
  return !!config.adminGroupChatId;
}

/**
 * Check if mod group is configured.
 */
export function isModGroupConfigured(): boolean {
  return !!config.modGroupChatId;
}

/**
 * Get admin group chat ID as a number, or null if not configured.
 */
export function getAdminGroupChatIdNum(): number | null {
  if (!config.adminGroupChatId) return null;
  return parseInt(config.adminGroupChatId, 10);
}

/**
 * Get mod group chat ID as a number, or null if not configured.
 */
export function getModGroupChatIdNum(): number | null {
  if (!config.modGroupChatId) return null;
  return parseInt(config.modGroupChatId, 10);
}
