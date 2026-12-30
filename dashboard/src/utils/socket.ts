// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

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
 * Fetch a short-lived WebSocket ticket from the dashboard backend
 */
async function fetchDashboardWsTicket(): Promise<string | null> {
  try {
    // Get CSRF token from cookie for the POST request
    const csrfToken = document.cookie.split(';').map(c => c.trim()).find(c => c.startsWith('csrf_token='))?.split('=')[1] || '';
    const res = await fetch("/api/auth/ws-ticket", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data.ticket || null;
  } catch {
    return null;
  }
}

/**
 * Fetch the bot's API key from the dashboard server for Socket.IO auth
 */
async function fetchBotApiKey(): Promise<string | null> {
  try {
    // Use dynamic import to avoid circular dependency
    const { getBotId } = await import("../api/apiBase");
    const botId = getBotId();
    if (!botId) return null;

    const res = await fetch("/api/bots/current/ws-key", {
      method: "GET",
      credentials: "include",
      headers: { "X-Bot-Id": botId },
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data.apiKey || null;
  } catch {
    return null;
  }
}

/**
 * Create and connect to the Socket.IO server
 * @param botApiUrl - Optional bot API URL to connect to directly (for multi-bot dashboard)
 */
export async function connectSocket(botApiUrl?: string): Promise<Socket | null> {
  if (socket?.connected) {
    console.log("[Socket] Already connected");
    return socket;
  }

  const isDashboardWs = !botApiUrl;
  const socketUrl = botApiUrl || window.location.origin;

  // Get auth credentials based on target
  let auth: Record<string, string> = {};
  if (isDashboardWs) {
    // Dashboard's own Socket.IO — use ws-ticket
    const ticket = await fetchDashboardWsTicket();
    if (!ticket) {
      console.warn("[Socket] Could not obtain dashboard ws-ticket.");
      return null;
    }
    auth = { ticket };
  } else {
    // Bot's Socket.IO — authenticate with the bot's API key
    const apiKey = await fetchBotApiKey();
    if (!apiKey) {
      console.warn("[Socket] Could not obtain bot API key for WebSocket auth.");
      return null;
    }
    auth = { apiKey };
  }

  console.log("[Socket] Connecting to:", socketUrl, isDashboardWs ? "(dashboard)" : "(bot)");

  socket = io(socketUrl, {
    auth,
    path: isDashboardWs ? "/dashboard-ws" : "/socket.io",
    transports: ["websocket", "polling"],
    reconnection: true,
    reconnectionAttempts: 10,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 5000,
    timeout: 20000,
  });

  // Fetch a fresh ticket before each reconnect attempt (tickets are single-use)
  if (isDashboardWs) {
    socket.on("reconnect_attempt", async () => {
      const freshTicket = await fetchDashboardWsTicket();
      if (freshTicket && socket) {
        socket.auth = { ticket: freshTicket };
      }
    });
  }

  socket.on("connect", () => {
    console.log("[Socket] Connected to server, socket id:", socket?.id);
  });

  socket.on("disconnect", (reason) => {
    console.log("[Socket] Disconnected:", reason);
  });

  socket.on("connect_error", (error) => {
    console.error("[Socket] Connection error:", error.message);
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
