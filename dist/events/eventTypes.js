"use strict";
/**
 * Event Types and Interfaces
 *
 * Defines the event types used for real-time dashboard updates
 * via WebSocket (Socket.IO) and Redis pub/sub.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.SOCKET_EVENTS = exports.SOCKET_ROOMS = exports.REDIS_CHANNELS = void 0;
exports.generateEventId = generateEventId;
/**
 * Redis pub/sub channel names
 */
exports.REDIS_CHANNELS = {
    /** Global channel for all events */
    GLOBAL: "dashboard:events:global",
    /** Per-bot channel prefix (append bot ID) */
    BOT_PREFIX: "dashboard:events:bot:",
};
/**
 * Socket.IO room names
 */
exports.SOCKET_ROOMS = {
    /** Global room for all events */
    GLOBAL: "global",
    /** Per-bot room prefix (append bot ID) */
    BOT_PREFIX: "bot:",
};
/**
 * Socket.IO event names
 */
exports.SOCKET_EVENTS = {
    /** Main event channel for dashboard updates */
    DASHBOARD_EVENT: "dashboard:event",
    /** Connection established */
    CONNECTED: "connected",
    /** Subscription confirmation */
    SUBSCRIBED: "subscribed",
    /** Error event */
    ERROR: "error",
};
/**
 * Generate a UUID v4
 */
function generateEventId() {
    return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
        const r = (Math.random() * 16) | 0;
        const v = c === "x" ? r : (r & 0x3) | 0x8;
        return v.toString(16);
    });
}
