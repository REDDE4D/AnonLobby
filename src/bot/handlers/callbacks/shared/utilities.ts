// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Shared utility functions for callback handlers
 * Extracted from multiple callback files to reduce duplication
 */

import { logger } from "../../../../utils/logger";

/**
 * Format time difference as human-readable string
 * Used in approval callbacks, admin menu, and other places
 */
export function getTimeAgo(date: Date): string {
  const now = new Date();
  const diffMs = now.getTime() - new Date(date).getTime();
  const diffMins = Math.floor(diffMs / 60000);
  const diffHours = Math.floor(diffMins / 60);
  const diffDays = Math.floor(diffHours / 24);

  if (diffMins < 1) return "just now";
  if (diffMins < 60) return `${diffMins}m ago`;
  if (diffHours < 24) return `${diffHours}h ago`;
  return `${diffDays}d ago`;
}

/**
 * Format queue stats message
 * Extracted from adminMenuCallbacks to reduce duplication
 */
export function formatQueueStatsMessage(stats: {
  timestamp: Date;
  overallHealth: string;
  telegramApiQueue: {
    health: string;
    details: {
      queueLength: number;
      activeUsers: number;
      processingUsers: number;
    };
    utilizationPercent?: number;
  };
  senderThrottleQueue: {
    health: string;
    details: {
      totalQueued: number;
      totalSenders: number;
      processing: number;
    };
    utilizationPercent?: number;
  };
  mediaGroupBuffer: {
    health: string;
    details: {
      buffering: number;
      processing: number;
    };
    utilizationPercent?: number;
  };
  relayProcessing: {
    details: {
      activeRelays: number;
    };
  };
}): string {
  // Helper to get health emoji
  const getHealthEmoji = (health: string): string => {
    switch (health) {
      case "healthy":
        return "✅";
      case "warning":
        return "⚠️";
      case "critical":
        return "🚨";
      default:
        return "❓";
    }
  };

  const healthEmoji = getHealthEmoji(stats.overallHealth);
  const healthText = stats.overallHealth.toUpperCase();

  const timestamp = stats.timestamp.toLocaleTimeString("en-US", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

  return (
    `📊 <b>Message Queue Statistics</b>\n\n` +
    `<b>🔄 Telegram API Queue</b>\n` +
    `• Messages queued: ${stats.telegramApiQueue.details.queueLength}\n` +
    `• Active users: ${stats.telegramApiQueue.details.activeUsers}\n` +
    `• Processing: ${stats.telegramApiQueue.details.processingUsers}\n` +
    `• Status: ${getHealthEmoji(stats.telegramApiQueue.health)} ${
      stats.telegramApiQueue.utilizationPercent !== undefined
        ? `(${Math.round(stats.telegramApiQueue.utilizationPercent * 100)}% capacity)`
        : "Healthy"
    }\n\n` +
    `<b>👤 Sender Throttle Queue</b>\n` +
    `• Messages queued: ${stats.senderThrottleQueue.details.totalQueued}\n` +
    `• Senders queued: ${stats.senderThrottleQueue.details.totalSenders}\n` +
    `• Processing: ${stats.senderThrottleQueue.details.processing}\n` +
    `• Status: ${getHealthEmoji(stats.senderThrottleQueue.health)} ${
      stats.senderThrottleQueue.utilizationPercent !== undefined
        ? `(${Math.round(stats.senderThrottleQueue.utilizationPercent * 100)}% capacity)`
        : "Healthy"
    }\n\n` +
    `<b>📸 Media Group Buffer</b>\n` +
    `• Buffering: ${stats.mediaGroupBuffer.details.buffering} groups\n` +
    `• Processing: ${stats.mediaGroupBuffer.details.processing} groups\n` +
    `• Status: ${getHealthEmoji(stats.mediaGroupBuffer.health)} ${
      stats.mediaGroupBuffer.utilizationPercent !== undefined
        ? `(${Math.round(stats.mediaGroupBuffer.utilizationPercent * 100)}% capacity)`
        : "Healthy"
    }\n\n` +
    `<b>⚡ Active Relay Operations</b>\n` +
    `• Messages being relayed: ${stats.relayProcessing.details.activeRelays}\n\n` +
    `<b>Overall Status:</b> ${healthEmoji} ${healthText}\n` +
    `<i>Last updated: ${timestamp}</i>`
  );
}

/**
 * Format BullMQ queue stats message for display in admin menu
 */
export function formatBullMQStatsMessage(stats: {
  timestamp: Date;
  overallHealth: string;
  relay: {
    waiting: number;
    active: number;
    failed: number;
    health: string;
    utilizationPercent?: number;
  };
  mediaGroup: {
    waiting: number;
    active: number;
    failed: number;
    health: string;
    utilizationPercent?: number;
  };
  adminOps: {
    waiting: number;
    active: number;
    failed: number;
    health: string;
    utilizationPercent?: number;
  };
  approvalOps: {
    waiting: number;
    active: number;
    failed: number;
    health: string;
    utilizationPercent?: number;
  };
}): string {
  // Helper to get health emoji
  const getHealthEmoji = (health: string): string => {
    switch (health) {
      case "healthy":
        return "✅";
      case "warning":
        return "⚠️";
      case "critical":
        return "🚨";
      default:
        return "❓";
    }
  };

  const healthEmoji = getHealthEmoji(stats.overallHealth);
  const healthText = stats.overallHealth.toUpperCase();

  const timestamp = stats.timestamp.toLocaleTimeString("en-US", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

  return (
    `📊 <b>BullMQ Queue Statistics</b>\n\n` +
    `<b>🔄 Relay Queue</b>\n` +
    `• Waiting: ${stats.relay.waiting} jobs\n` +
    `• Active: ${stats.relay.active} jobs\n` +
    `• Failed: ${stats.relay.failed} jobs\n` +
    `• Status: ${getHealthEmoji(stats.relay.health)} ${
      stats.relay.utilizationPercent !== undefined
        ? `(${Math.round(stats.relay.utilizationPercent * 100)}% capacity)`
        : "Healthy"
    }\n\n` +
    `<b>📸 Media Group Queue</b>\n` +
    `• Waiting: ${stats.mediaGroup.waiting} jobs\n` +
    `• Active: ${stats.mediaGroup.active} jobs\n` +
    `• Failed: ${stats.mediaGroup.failed} jobs\n` +
    `• Status: ${getHealthEmoji(stats.mediaGroup.health)} ${
      stats.mediaGroup.utilizationPercent !== undefined
        ? `(${Math.round(stats.mediaGroup.utilizationPercent * 100)}% capacity)`
        : "Healthy"
    }\n\n` +
    `<b>🔧 Admin Ops Queue</b>\n` +
    `• Waiting: ${stats.adminOps.waiting} jobs\n` +
    `• Active: ${stats.adminOps.active} jobs\n` +
    `• Failed: ${stats.adminOps.failed} jobs\n` +
    `• Status: ${getHealthEmoji(stats.adminOps.health)} ${
      stats.adminOps.utilizationPercent !== undefined
        ? `(${Math.round(stats.adminOps.utilizationPercent * 100)}% capacity)`
        : "Healthy"
    }\n\n` +
    `<b>✅ Approval Ops Queue</b>\n` +
    `• Waiting: ${stats.approvalOps.waiting} jobs\n` +
    `• Active: ${stats.approvalOps.active} jobs\n` +
    `• Failed: ${stats.approvalOps.failed} jobs\n` +
    `• Status: ${getHealthEmoji(stats.approvalOps.health)} ${
      stats.approvalOps.utilizationPercent !== undefined
        ? `(${Math.round(stats.approvalOps.utilizationPercent * 100)}% capacity)`
        : "Healthy"
    }\n\n` +
    `<b>Overall Status:</b> ${healthEmoji} ${healthText}\n` +
    `<i>Last updated: ${timestamp}</i>`
  );
}

/**
 * Create common back/close button markup
 * Reduces repetitive InlineKeyboard definitions
 */
export function createBackCloseButtons(
  backAction: string,
  closeAction: string = "admin_action:close"
): Array<Array<{ text: string; callback_data: string }>> {
  return [
    [
      { text: "⬅️ Back", callback_data: backAction },
      { text: "❌ Close", callback_data: closeAction },
    ],
  ];
}

/**
 * Create pagination buttons for lists
 */
export function createPaginationButtons(
  page: number,
  totalPages: number,
  actionPrefix: string
): Array<{ text: string; callback_data: string }> {
  const buttons: Array<{ text: string; callback_data: string }> = [];

  if (page > 0) {
    buttons.push(
      { text: "⬅️ Previous", callback_data: `${actionPrefix}:${page - 1}` }
    );
  }
  if (page < totalPages - 1) {
    buttons.push(
      { text: "Next ➡️", callback_data: `${actionPrefix}:${page + 1}` }
    );
  }

  return buttons;
}

/**
 * Pending moderation action storage for text input handling
 * Maps telegram_id -> pending action details
 */
const pendingModerationActions = new Map<
  number,
  {
    action: "warn" | "kick" | "ban";
    targetUserId: number;
    targetAlias: string;
  }
>();

/**
 * Store a pending moderation action waiting for text input
 */
export function storePendingModerationAction(
  telegramId: number,
  actionData: {
    action: "warn" | "kick" | "ban";
    targetUserId: number;
    targetAlias: string;
  }
): void {
  pendingModerationActions.set(telegramId, actionData);
}

/**
 * Retrieve a pending moderation action
 */
export function getPendingModerationAction(telegramId: number):
  | {
      action: "warn" | "kick" | "ban";
      targetUserId: number;
      targetAlias: string;
    }
  | undefined {
  return pendingModerationActions.get(telegramId);
}

/**
 * Clear a pending moderation action
 */
export function clearPendingModerationAction(telegramId: number): void {
  pendingModerationActions.delete(telegramId);
}

/**
 * Pending rejection action storage for text input handling
 * Maps telegram_id -> pending rejection details
 */
const pendingRejectionActions = new Map<
  number,
  {
    approvalId: number;
    userAlias: string;
    userId: number;
  }
>();

// Log Map instance creation for debugging
const mapId = Math.random().toString(36).substring(7);
logger.info(`[MAP INSTANCE] pendingRejectionActions created with ID: ${mapId}`);

/**
 * Store a pending rejection action waiting for text input
 */
export function storePendingRejectionAction(
  telegramId: string | number,
  actionData: {
    approvalId: number;
    userAlias: string;
    userId: number;
    promptMessageId?: number;
  }
): void {
  // Normalize to number to match ctx.from.id type
  const normalizedId = typeof telegramId === 'string' ? parseInt(telegramId) : telegramId;
  pendingRejectionActions.set(normalizedId, actionData);
  logger.info(`[STORE REJECTION (${mapId})] Stored for ${normalizedId} (original: ${telegramId}, type: ${typeof telegramId}), map size: ${pendingRejectionActions.size}, all entries: ${JSON.stringify(Array.from(pendingRejectionActions.entries()))}`);
}

/**
 * Retrieve a pending rejection action
 */
export function getPendingRejectionAction(telegramId: string | number):
  | {
      approvalId: number;
      userAlias: string;
      userId: number;
      promptMessageId?: number;
    }
  | undefined {
  // Normalize to number to match ctx.from.id type
  const normalizedId = typeof telegramId === 'string' ? parseInt(telegramId) : telegramId;
  const result = pendingRejectionActions.get(normalizedId);
  logger.info(`[GET REJECTION (${mapId})] Looking for ${normalizedId} (original: ${telegramId}, type: ${typeof telegramId}), map size: ${pendingRejectionActions.size}, all entries: ${JSON.stringify(Array.from(pendingRejectionActions.entries()))}, found: ${!!result}`);
  return result;
}

/**
 * Clear a pending rejection action
 */
export function clearPendingRejectionAction(telegramId: string | number): void {
  // Normalize to number to match ctx.from.id type
  const normalizedId = typeof telegramId === 'string' ? parseInt(telegramId) : telegramId;
  pendingRejectionActions.delete(normalizedId);
}

/**
 * Purge session storage for multi-step purge workflow
 * Maps telegram_id -> purge session details
 */
export interface PurgeSession {
  adminUserId: number;
  adminTelegramId: number;
  startMessageDbId?: number;
  startMessageCreatedAt?: Date;
  endMessageDbId?: number;
  endMessageCreatedAt?: Date;
  startedAt: number; // timestamp for 10-minute session timeout
  statusMessageId?: number;
}

const purgeSessions = new Map<number, PurgeSession>();

// Session timeout in milliseconds (10 minutes)
const PURGE_SESSION_TIMEOUT_MS = 10 * 60 * 1000;

/**
 * Store a new purge session
 */
export function storePurgeSession(telegramId: number, session: PurgeSession): void {
  purgeSessions.set(telegramId, session);
}

/**
 * Retrieve a purge session
 */
export function getPurgeSession(telegramId: number): PurgeSession | undefined {
  const session = purgeSessions.get(telegramId);
  if (session && isPurgeSessionExpired(session)) {
    purgeSessions.delete(telegramId);
    return undefined;
  }
  return session;
}

/**
 * Update an existing purge session
 */
export function updatePurgeSession(
  telegramId: number,
  updates: Partial<PurgeSession>
): boolean {
  const session = purgeSessions.get(telegramId);
  if (!session) return false;

  if (isPurgeSessionExpired(session)) {
    purgeSessions.delete(telegramId);
    return false;
  }

  purgeSessions.set(telegramId, { ...session, ...updates });
  return true;
}

/**
 * Clear a purge session
 */
export function clearPurgeSession(telegramId: number): void {
  purgeSessions.delete(telegramId);
}

/**
 * Check if a purge session has expired
 */
export function isPurgeSessionExpired(session: PurgeSession): boolean {
  return Date.now() - session.startedAt > PURGE_SESSION_TIMEOUT_MS;
}

/**
 * Purge User session storage for user-targeted purge workflow
 * Maps telegram_id -> purge user session details
 */
export interface PurgeUserSession {
  adminUserId: number;
  adminTelegramId: number;
  targetUserId: number;
  targetTelegramId: number;
  targetAlias: string;
  requestedCount: number;
  messageIds: number[];
  expandedFromCount: number;
  typeBreakdown: Record<string, number>;
  oldestMessageAt: Date;
  newestMessageAt: Date;
  startedAt: number;
  statusMessageId?: number;
}

const purgeUserSessions = new Map<number, PurgeUserSession>();

const PURGE_USER_SESSION_TIMEOUT_MS = 10 * 60 * 1000;

/**
 * Store a new purge user session
 */
export function storePurgeUserSession(telegramId: number, session: PurgeUserSession): void {
  purgeUserSessions.set(telegramId, session);
}

/**
 * Retrieve a purge user session
 */
export function getPurgeUserSession(telegramId: number): PurgeUserSession | undefined {
  const session = purgeUserSessions.get(telegramId);
  if (session && isPurgeUserSessionExpired(session)) {
    purgeUserSessions.delete(telegramId);
    return undefined;
  }
  return session;
}

/**
 * Clear a purge user session
 */
export function clearPurgeUserSession(telegramId: number): void {
  purgeUserSessions.delete(telegramId);
}

/**
 * Check if a purge user session has expired
 */
export function isPurgeUserSessionExpired(session: PurgeUserSession): boolean {
  return Date.now() - session.startedAt > PURGE_USER_SESSION_TIMEOUT_MS;
}
