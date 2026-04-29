"use strict";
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
Object.defineProperty(exports, "__esModule", { value: true });
exports.emitUserDeleted = exports.emitUserUpdated = exports.emitUserCreated = exports.emitSettingsChanged = exports.emitUserKicked = exports.emitUserMuted = exports.emitUserWarned = exports.emitUserUnbanned = exports.emitUserBanned = exports.emitFlagDismissed = exports.emitFlagResolved = exports.emitFlagCreated = exports.emitApprovalProcessed = exports.emitApprovalCreated = exports.systemSource = exports.dashboardSource = exports.telegramSource = exports.getConnectedClientsInfo = exports.getConnectedClientsCount = exports.broadcastEvent = exports.getSocketServer = exports.shutdownSocketServer = exports.initializeSocketServer = exports.unsubscribeFromBotChannel = exports.subscribeToBotChannel = exports.isEventBusInitialized = exports.offEvent = exports.onEvent = exports.publishEvent = exports.shutdownEventBus = exports.initializeEventBus = exports.generateEventId = exports.SOCKET_EVENTS = exports.SOCKET_ROOMS = exports.REDIS_CHANNELS = void 0;
// Re-export event types and constants
var eventTypes_1 = require("./eventTypes");
Object.defineProperty(exports, "REDIS_CHANNELS", { enumerable: true, get: function () { return eventTypes_1.REDIS_CHANNELS; } });
Object.defineProperty(exports, "SOCKET_ROOMS", { enumerable: true, get: function () { return eventTypes_1.SOCKET_ROOMS; } });
Object.defineProperty(exports, "SOCKET_EVENTS", { enumerable: true, get: function () { return eventTypes_1.SOCKET_EVENTS; } });
Object.defineProperty(exports, "generateEventId", { enumerable: true, get: function () { return eventTypes_1.generateEventId; } });
// Re-export event bus functions
var eventBus_1 = require("./eventBus");
Object.defineProperty(exports, "initializeEventBus", { enumerable: true, get: function () { return eventBus_1.initializeEventBus; } });
Object.defineProperty(exports, "shutdownEventBus", { enumerable: true, get: function () { return eventBus_1.shutdownEventBus; } });
Object.defineProperty(exports, "publishEvent", { enumerable: true, get: function () { return eventBus_1.publishEvent; } });
Object.defineProperty(exports, "onEvent", { enumerable: true, get: function () { return eventBus_1.onEvent; } });
Object.defineProperty(exports, "offEvent", { enumerable: true, get: function () { return eventBus_1.offEvent; } });
Object.defineProperty(exports, "isEventBusInitialized", { enumerable: true, get: function () { return eventBus_1.isEventBusInitialized; } });
Object.defineProperty(exports, "subscribeToBotChannel", { enumerable: true, get: function () { return eventBus_1.subscribeToBotChannel; } });
Object.defineProperty(exports, "unsubscribeFromBotChannel", { enumerable: true, get: function () { return eventBus_1.unsubscribeFromBotChannel; } });
// Re-export socket server functions
var socketServer_1 = require("./socketServer");
Object.defineProperty(exports, "initializeSocketServer", { enumerable: true, get: function () { return socketServer_1.initializeSocketServer; } });
Object.defineProperty(exports, "shutdownSocketServer", { enumerable: true, get: function () { return socketServer_1.shutdownSocketServer; } });
Object.defineProperty(exports, "getSocketServer", { enumerable: true, get: function () { return socketServer_1.getSocketServer; } });
Object.defineProperty(exports, "broadcastEvent", { enumerable: true, get: function () { return socketServer_1.broadcastEvent; } });
Object.defineProperty(exports, "getConnectedClientsCount", { enumerable: true, get: function () { return socketServer_1.getConnectedClientsCount; } });
Object.defineProperty(exports, "getConnectedClientsInfo", { enumerable: true, get: function () { return socketServer_1.getConnectedClientsInfo; } });
// Re-export event emitter helpers
var eventEmitter_1 = require("./eventEmitter");
Object.defineProperty(exports, "telegramSource", { enumerable: true, get: function () { return eventEmitter_1.telegramSource; } });
Object.defineProperty(exports, "dashboardSource", { enumerable: true, get: function () { return eventEmitter_1.dashboardSource; } });
Object.defineProperty(exports, "systemSource", { enumerable: true, get: function () { return eventEmitter_1.systemSource; } });
// Approval events
Object.defineProperty(exports, "emitApprovalCreated", { enumerable: true, get: function () { return eventEmitter_1.emitApprovalCreated; } });
Object.defineProperty(exports, "emitApprovalProcessed", { enumerable: true, get: function () { return eventEmitter_1.emitApprovalProcessed; } });
// Flag events
Object.defineProperty(exports, "emitFlagCreated", { enumerable: true, get: function () { return eventEmitter_1.emitFlagCreated; } });
Object.defineProperty(exports, "emitFlagResolved", { enumerable: true, get: function () { return eventEmitter_1.emitFlagResolved; } });
Object.defineProperty(exports, "emitFlagDismissed", { enumerable: true, get: function () { return eventEmitter_1.emitFlagDismissed; } });
// User moderation events
Object.defineProperty(exports, "emitUserBanned", { enumerable: true, get: function () { return eventEmitter_1.emitUserBanned; } });
Object.defineProperty(exports, "emitUserUnbanned", { enumerable: true, get: function () { return eventEmitter_1.emitUserUnbanned; } });
Object.defineProperty(exports, "emitUserWarned", { enumerable: true, get: function () { return eventEmitter_1.emitUserWarned; } });
Object.defineProperty(exports, "emitUserMuted", { enumerable: true, get: function () { return eventEmitter_1.emitUserMuted; } });
Object.defineProperty(exports, "emitUserKicked", { enumerable: true, get: function () { return eventEmitter_1.emitUserKicked; } });
// Settings events
Object.defineProperty(exports, "emitSettingsChanged", { enumerable: true, get: function () { return eventEmitter_1.emitSettingsChanged; } });
// User events
Object.defineProperty(exports, "emitUserCreated", { enumerable: true, get: function () { return eventEmitter_1.emitUserCreated; } });
Object.defineProperty(exports, "emitUserUpdated", { enumerable: true, get: function () { return eventEmitter_1.emitUserUpdated; } });
Object.defineProperty(exports, "emitUserDeleted", { enumerable: true, get: function () { return eventEmitter_1.emitUserDeleted; } });
