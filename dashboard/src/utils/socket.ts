/**
 * Socket.IO Client Utilities
 *
 * Provides WebSocket connection management for real-time dashboard updates.
 */

import { io, Socket } from "socket.io-client";

// Event types matching the backend
export type EventType =
  | "approval:created"
  | "approval:approved"
  | "approval:rejected"
  | "approval:blocked"
  | "approval:failed"
  | "flag:created"
  | "flag:resolved"
  | "flag:dismissed"
  | "user:banned"
  | "user:warned"
  | "user:muted"
  | "user:kicked"
  | "user:unbanned"
  | "settings:changed"
  | "user:created"
  | "user:updated"
  | "user:deleted";

export type EventSource = "telegram" | "dashboard" | "system";

export interface DashboardEvent<T = Record<string, unknown>> {
  id: string;
  type: EventType;
  timestamp: number;
  source: EventSource;
  botId?: string;
  actor?: {
    userId: number;
    alias: string;
  };
  data: T;
}

// Socket.IO event names (matching backend)
export const SOCKET_EVENTS = {
  DASHBOARD_EVENT: "dashboard:event",
  CONNECTED: "connected",
  SUBSCRIBED: "subscribed",
  ERROR: "error",
} as const;

let socket: Socket | null = null;

/**
 * Get the session token from cookies
 */
function getSessionToken(): string | null {
  const cookies = document.cookie.split(";");
  for (const cookie of cookies) {
    const [name, value] = cookie.trim().split("=");
    if (name === "dashboard_session") {
      return value;
    }
  }
  return null;
}

/**
 * Create and connect to the Socket.IO server
 * @param botApiUrl - Optional bot API URL to connect to directly (for multi-bot dashboard)
 */
export function connectSocket(botApiUrl?: string): Socket | null {
  if (socket?.connected) {
    console.log("[Socket] Already connected");
    return socket;
  }

  const token = getSessionToken();
  if (!token) {
    console.warn("[Socket] No session token found, cannot connect. Make sure you're logged in.");
    return null;
  }

  // If a bot API URL is provided, connect directly to the bot's WebSocket
  // Otherwise, connect to the same origin (for single-bot dashboard or Vite proxy)
  const socketUrl = botApiUrl || window.location.origin;
  console.log("[Socket] Attempting to connect to:", socketUrl);
  console.log("[Socket] Token found:", token.substring(0, 20) + "...");

  socket = io(socketUrl, {
    auth: { token },
    transports: ["websocket", "polling"],
    reconnection: true,
    reconnectionAttempts: 10,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000,
    timeout: 20000,
  });

  socket.on("connect", () => {
    console.log("[Socket] Connected to server, socket id:", socket?.id);
  });

  socket.on("disconnect", (reason) => {
    console.log("[Socket] Disconnected:", reason);
  });

  socket.on("connect_error", (error) => {
    console.error("[Socket] Connection error:", error.message);
    console.error("[Socket] Full error:", error);
  });

  socket.on(SOCKET_EVENTS.CONNECTED, (data) => {
    console.log("[Socket] Connection confirmed by server:", data);
  });

  socket.on(SOCKET_EVENTS.SUBSCRIBED, (data) => {
    console.log("[Socket] Subscribed to room:", data);
  });

  socket.on(SOCKET_EVENTS.DASHBOARD_EVENT, (event) => {
    console.log("[Socket] Received dashboard event:", event.type, event);
  });

  socket.on(SOCKET_EVENTS.ERROR, (error) => {
    console.error("[Socket] Server error:", error);
  });

  return socket;
}

/**
 * Disconnect from the Socket.IO server
 */
export function disconnectSocket(): void {
  if (socket) {
    socket.disconnect();
    socket = null;
  }
}

/**
 * Get the current socket instance
 */
export function getSocket(): Socket | null {
  return socket;
}

/**
 * Subscribe to a specific bot's events
 */
export function subscribeToBotEvents(botId: string): void {
  if (socket?.connected) {
    socket.emit("subscribe", { botId });
  }
}

/**
 * Unsubscribe from a specific bot's events
 */
export function unsubscribeFromBotEvents(botId: string): void {
  if (socket?.connected) {
    socket.emit("unsubscribe", { botId });
  }
}

/**
 * Check if socket is connected
 */
export function isSocketConnected(): boolean {
  return socket?.connected ?? false;
}

/**
 * Add event listener for dashboard events
 */
export function onDashboardEvent(
  callback: (event: DashboardEvent) => void
): () => void {
  if (!socket) {
    return () => {};
  }

  const handler = (event: DashboardEvent) => {
    callback(event);
  };

  socket.on(SOCKET_EVENTS.DASHBOARD_EVENT, handler);

  // Return cleanup function
  return () => {
    socket?.off(SOCKET_EVENTS.DASHBOARD_EVENT, handler);
  };
}

/**
 * Add event listener for specific event types
 */
export function onEventType(
  eventType: EventType | EventType[],
  callback: (event: DashboardEvent) => void
): () => void {
  const types = Array.isArray(eventType) ? eventType : [eventType];

  return onDashboardEvent((event) => {
    if (types.includes(event.type)) {
      callback(event);
    }
  });
}
