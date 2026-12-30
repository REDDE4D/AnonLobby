// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Events Module
 *
 * Real-time dashboard event system using WebSocket (Socket.IO)
 * and Redis pub/sub for cross-process event broadcasting.
 *
 * Architecture:
 * - eventTypes.ts: Type definitions and constants
 * - eventBus.ts: Redis pub/sub for cross-process communication
 * - socketServer.ts: Socket.IO server for WebSocket connections
 * - eventEmitter.ts: Helper functions to emit events
 */

// Re-export event types and constants
export {
  EventType,
  EventSource,
  DashboardEvent,
  ApprovalEventData,
  FlagEventData,
  UserModerationEventData,
  SettingsChangeEventData,
  UserEventData,
  REDIS_CHANNELS,
  SOCKET_ROOMS,
  SOCKET_EVENTS,
  generateEventId,
} from "./eventTypes";

// Re-export event bus functions
export {
  initializeEventBus,
  shutdownEventBus,
  publishEvent,
  onEvent,
  offEvent,
  isEventBusInitialized,
  subscribeToBotChannel,
  unsubscribeFromBotChannel,
} from "./eventBus";

// Re-export socket server functions
export {
  initializeSocketServer,
  shutdownSocketServer,
  getSocketServer,
  broadcastEvent,
  getConnectedClientsCount,
  getConnectedClientsInfo,
} from "./socketServer";

// Re-export event emitter helpers
export {
  telegramSource,
  dashboardSource,
  systemSource,
  // Approval events
  emitApprovalCreated,
  emitApprovalProcessed,
  // Flag events
  emitFlagCreated,
  emitFlagResolved,
  emitFlagDismissed,
  // User moderation events
  emitUserBanned,
  emitUserUnbanned,
  emitUserWarned,
  emitUserMuted,
  emitUserKicked,
  // Settings events
  emitSettingsChanged,
  // User events
  emitUserCreated,
  emitUserUpdated,
  emitUserDeleted,
} from "./eventEmitter";
