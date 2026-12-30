// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Event Emitter Helpers
 *
 * Convenient helper functions to emit dashboard events
 * from various parts of the application.
 */

import { publishEvent, isEventBusInitialized } from "./eventBus";
import {
  DashboardEvent,
  EventSource,
  EventType,
  ApprovalEventData,
  FlagEventData,
  UserModerationEventData,
  SettingsChangeEventData,
  UserEventData,
  generateEventId,
} from "./eventTypes";
import { logger } from "../utils/logger";

/**
 * Create event source info for Telegram-originated events
 */
export function telegramSource(userId: number, alias: string): { source: EventSource; actor: { userId: number; alias: string } } {
  return {
    source: "telegram",
    actor: { userId, alias },
  };
}

/**
 * Create event source info for Dashboard-originated events
 */
export function dashboardSource(userId: number, alias: string): { source: EventSource; actor: { userId: number; alias: string } } {
  return {
    source: "dashboard",
    actor: { userId, alias },
  };
}

/**
 * Create event source info for system-originated events
 */
export function systemSource(): { source: EventSource } {
  return {
    source: "system",
  };
}

/**
 * Get the current bot ID (for multi-bot setups)
 * Uses the bot token hash as a unique identifier
 */
function getBotId(): string | undefined {
  // For single-bot setups, we don't need a bot ID
  // In multi-bot setups, this would be set from the bot's configuration
  return undefined;
}

/**
 * Base function to emit an event
 */
async function emitEvent<T extends Record<string, unknown>>(
  type: EventType,
  data: T,
  sourceInfo: { source: EventSource; actor?: { userId: number; alias: string } }
): Promise<void> {
  if (!isEventBusInitialized()) {
    logger.debug("[EventEmitter] Event bus not initialized, skipping event:", { type });
    return;
  }

  const event: DashboardEvent<T> = {
    id: generateEventId(),
    type,
    timestamp: Date.now(),
    source: sourceInfo.source,
    actor: sourceInfo.actor,
    botId: getBotId(),
    data,
  };

  try {
    await publishEvent(event);
    logger.debug("[EventEmitter] Event emitted:", {
      eventId: event.id,
      eventType: type,
      source: sourceInfo.source,
    });
  } catch (error) {
    logger.error("[EventEmitter] Failed to emit event:", {
      eventType: type,
      error: error instanceof Error ? error.message : error,
    });
  }
}

// ============================================
// Approval Events
// ============================================

/**
 * Emit an approval created event
 */
export async function emitApprovalCreated(
  approvalId: number,
  userId: number,
  userAlias: string,
  sourceInfo: { source: EventSource; actor?: { userId: number; alias: string } }
): Promise<void> {
  await emitEvent<ApprovalEventData>(
    "approval:created",
    { approvalId, userId, userAlias },
    sourceInfo
  );
}

/**
 * Emit an approval processed event (approved, rejected, blocked, deleted, or failed)
 */
export async function emitApprovalProcessed(
  action: "approved" | "rejected" | "blocked" | "deleted" | "failed",
  approvalId: number,
  userId: number,
  userAlias: string,
  moderatorAlias: string,
  sourceInfo: { source: EventSource; actor?: { userId: number; alias: string } },
  reason?: string
): Promise<void> {
  const eventType: EventType = action === "approved"
    ? "approval:approved"
    : action === "blocked"
    ? "approval:blocked"
    : action === "deleted"
    ? "approval:rejected"
    : action === "failed"
    ? "approval:failed"
    : "approval:rejected";

  await emitEvent<ApprovalEventData>(
    eventType,
    { approvalId, userId, userAlias, moderatorAlias, reason },
    sourceInfo
  );
}

// ============================================
// Flag Events
// ============================================

/**
 * Emit a flag created event
 */
export async function emitFlagCreated(
  flagId: number,
  flaggedUserId: number,
  flaggedAlias: string,
  reporterUserId: number,
  reporterAlias: string,
  reason: string | undefined,
  sourceInfo: { source: EventSource; actor?: { userId: number; alias: string } }
): Promise<void> {
  await emitEvent<FlagEventData>(
    "flag:created",
    { flagId, flaggedUserId, flaggedAlias, reporterUserId, reporterAlias, reason },
    sourceInfo
  );
}

/**
 * Emit a flag resolved event
 */
export async function emitFlagResolved(
  flagId: number,
  resolution: string,
  moderatorAlias: string,
  sourceInfo: { source: EventSource; actor?: { userId: number; alias: string } }
): Promise<void> {
  await emitEvent<FlagEventData>(
    "flag:resolved",
    { flagId, resolution, moderatorAlias },
    sourceInfo
  );
}

/**
 * Emit a flag dismissed event
 */
export async function emitFlagDismissed(
  flagId: number,
  moderatorAlias: string,
  sourceInfo: { source: EventSource; actor?: { userId: number; alias: string } }
): Promise<void> {
  await emitEvent<FlagEventData>(
    "flag:dismissed",
    { flagId, moderatorAlias },
    sourceInfo
  );
}

// ============================================
// User Moderation Events
// ============================================

/**
 * Emit a user banned event
 */
export async function emitUserBanned(
  userId: number,
  userAlias: string,
  moderatorAlias: string,
  reason: string | undefined,
  sourceInfo: { source: EventSource; actor?: { userId: number; alias: string } }
): Promise<void> {
  await emitEvent<UserModerationEventData>(
    "user:banned",
    { userId, userAlias, moderatorAlias, reason },
    sourceInfo
  );
}

/**
 * Emit a user unbanned event
 */
export async function emitUserUnbanned(
  userId: number,
  userAlias: string,
  moderatorAlias: string,
  sourceInfo: { source: EventSource; actor?: { userId: number; alias: string } }
): Promise<void> {
  await emitEvent<UserModerationEventData>(
    "user:unbanned",
    { userId, userAlias, moderatorAlias },
    sourceInfo
  );
}

/**
 * Emit a user warned event
 */
export async function emitUserWarned(
  userId: number,
  userAlias: string,
  moderatorAlias: string,
  reason: string | undefined,
  warningCount: number,
  sourceInfo: { source: EventSource; actor?: { userId: number; alias: string } }
): Promise<void> {
  await emitEvent<UserModerationEventData>(
    "user:warned",
    { userId, userAlias, moderatorAlias, reason, warningCount },
    sourceInfo
  );
}

/**
 * Emit a user muted event
 */
export async function emitUserMuted(
  userId: number,
  userAlias: string,
  moderatorAlias: string,
  reason: string | undefined,
  duration: string,
  sourceInfo: { source: EventSource; actor?: { userId: number; alias: string } }
): Promise<void> {
  await emitEvent<UserModerationEventData>(
    "user:muted",
    { userId, userAlias, moderatorAlias, reason, duration },
    sourceInfo
  );
}

/**
 * Emit a user kicked event
 */
export async function emitUserKicked(
  userId: number,
  userAlias: string,
  moderatorAlias: string,
  reason: string | undefined,
  sourceInfo: { source: EventSource; actor?: { userId: number; alias: string } }
): Promise<void> {
  await emitEvent<UserModerationEventData>(
    "user:kicked",
    { userId, userAlias, moderatorAlias, reason },
    sourceInfo
  );
}

// ============================================
// Settings Events
// ============================================

/**
 * Emit a settings changed event
 */
export async function emitSettingsChanged(
  setting: string,
  newValue: unknown,
  oldValue: unknown | undefined,
  changedBy: string | undefined,
  sourceInfo: { source: EventSource; actor?: { userId: number; alias: string } }
): Promise<void> {
  await emitEvent<SettingsChangeEventData>(
    "settings:changed",
    { setting, newValue, oldValue, changedBy },
    sourceInfo
  );
}

// ============================================
// User Events
// ============================================

/**
 * Emit a user created event
 */
export async function emitUserCreated(
  userId: number,
  userAlias: string | undefined,
  telegramId: string,
  sourceInfo: { source: EventSource; actor?: { userId: number; alias: string } }
): Promise<void> {
  await emitEvent<UserEventData>(
    "user:created",
    { userId, userAlias, telegramId },
    sourceInfo
  );
}

/**
 * Emit a user updated event
 */
export async function emitUserUpdated(
  userId: number,
  userAlias: string | undefined,
  sourceInfo: { source: EventSource; actor?: { userId: number; alias: string } }
): Promise<void> {
  await emitEvent<UserEventData>(
    "user:updated",
    { userId, userAlias },
    sourceInfo
  );
}

/**
 * Emit a user deleted event
 */
export async function emitUserDeleted(
  userId: number,
  userAlias: string | undefined,
  sourceInfo: { source: EventSource; actor?: { userId: number; alias: string } }
): Promise<void> {
  await emitEvent<UserEventData>(
    "user:deleted",
    { userId, userAlias },
    sourceInfo
  );
}
