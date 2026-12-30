// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Event Types and Interfaces
 *
 * Defines the event types used for real-time dashboard updates
 * via WebSocket (Socket.IO) and Redis pub/sub.
 */

/**
 * All possible event types for the dashboard
 */
export type EventType =
  // Approval events
  | "approval:created"
  | "approval:approved"
  | "approval:rejected"
  | "approval:blocked"
  | "approval:failed"
  // Flag events
  | "flag:created"
  | "flag:resolved"
  | "flag:dismissed"
  // Moderation events
  | "user:banned"
  | "user:warned"
  | "user:muted"
  | "user:kicked"
  | "user:unbanned"
  // Settings events
  | "settings:changed"
  // User events
  | "user:created"
  | "user:updated"
  | "user:deleted";

/**
 * Event source - where the event originated
 */
export type EventSource = "telegram" | "dashboard" | "system";

/**
 * Base interface for all dashboard events
 */
export interface DashboardEvent<T extends Record<string, unknown> = Record<string, unknown>> {
  /** Unique event ID (UUID) */
  id: string;
  /** Event type */
  type: EventType;
  /** Unix timestamp in milliseconds */
  timestamp: number;
  /** Source of the event */
  source: EventSource;
  /** Bot ID for multi-bot routing (optional) */
  botId?: string;
  /** Actor information - who triggered the event */
  actor?: {
    userId: number;
    alias: string;
  };
  /** Event-specific data */
  data: T;
}

/**
 * Approval event data
 */
export interface ApprovalEventData {
  [key: string]: unknown;
  approvalId: number;
  userId: number;
  userAlias: string;
  moderatorAlias?: string;
  reason?: string;
}

/**
 * Flag event data
 */
export interface FlagEventData {
  [key: string]: unknown;
  flagId: number;
  flaggedUserId?: number;
  flaggedAlias?: string;
  reporterUserId?: number;
  reporterAlias?: string;
  reason?: string;
  resolution?: string;
  moderatorAlias?: string;
}

/**
 * User moderation event data
 */
export interface UserModerationEventData {
  [key: string]: unknown;
  userId: number;
  userAlias: string;
  moderatorAlias?: string;
  reason?: string;
  warningCount?: number;
  duration?: string;
}

/**
 * Settings change event data
 */
export interface SettingsChangeEventData {
  [key: string]: unknown;
  setting: string;
  oldValue?: unknown;
  newValue: unknown;
  changedBy?: string;
}

/**
 * User event data
 */
export interface UserEventData {
  [key: string]: unknown;
  userId: number;
  userAlias?: string;
  telegramId?: string;
}

/**
 * Redis pub/sub channel names
 */
export const REDIS_CHANNELS = {
  /** Global channel for all events */
  GLOBAL: "dashboard:events:global",
  /** Per-bot channel prefix (append bot ID) */
  BOT_PREFIX: "dashboard:events:bot:",
} as const;

/**
 * Socket.IO room names
 */
export const SOCKET_ROOMS = {
  /** Global room for all events */
  GLOBAL: "global",
  /** Per-bot room prefix (append bot ID) */
  BOT_PREFIX: "bot:",
} as const;

/**
 * Socket.IO event names
 */
export const SOCKET_EVENTS = {
  /** Main event channel for dashboard updates */
  DASHBOARD_EVENT: "dashboard:event",
  /** Connection established */
  CONNECTED: "connected",
  /** Subscription confirmation */
  SUBSCRIBED: "subscribed",
  /** Error event */
  ERROR: "error",
} as const;

/**
 * Generate a UUID v4
 */
export function generateEventId(): string {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === "x" ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}
