// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Socket.IO Server Module
 *
 * WebSocket server for real-time dashboard updates.
 * Handles client authentication, room-based routing,
 * and bridges Redis events to Socket.IO broadcasts.
 */

import { Server as HttpServer } from "http";
import { Server, Socket } from "socket.io";
import { logger } from "../utils/logger";
import { config } from "../utils/config";
import { verifyToken } from "../api/middleware/authMiddleware";
import { getUserByTelegramId } from "../bot/services/user";
import { settingsManager } from "../utils/settingsManager";
import { onEvent } from "./eventBus";
import {
  DashboardEvent,
  SOCKET_ROOMS,
  SOCKET_EVENTS,
} from "./eventTypes";

let io: Server | null = null;

// Track connected clients for debugging
const connectedClients = new Map<string, { userId: number; alias: string; rooms: Set<string> }>();

/**
 * Initialize the Socket.IO server
 */
export function initializeSocketServer(httpServer: HttpServer): Server {
  if (io) {
    logger.warn("[Socket] Socket.IO server already initialized");
    return io;
  }

  // Create Socket.IO server with CORS configuration
  // - Dev: allow local dashboards.
  // - Prod: explicit allowlist from ALLOWED_ORIGINS, or false (same-origin only) if unset.
  const corsOrigin: any =
    config.nodeEnv === "development"
      ? ["http://localhost:5173", "http://localhost:3000"]
      : config.allowedOrigins.length > 0
      ? config.allowedOrigins
      : false;
  if (config.nodeEnv !== "development" && config.allowedOrigins.length === 0) {
    logger.warn(
      "[Socket] ALLOWED_ORIGINS not set in production — Socket.IO restricted to same-origin only"
    );
  }
  io = new Server(httpServer, {
    cors: {
      origin: corsOrigin,
      credentials: true,
    },
    // Increase ping timeout for stability
    pingTimeout: 60000,
    pingInterval: 25000,
  });

  // Authentication middleware
  io.use(async (socket, next) => {
    try {
      // Check for dashboard API key auth first
      const apiKey = socket.handshake.auth?.apiKey as string;
      const dbApiKey = settingsManager.getDashboardApiKey();
      const validApiKey = dbApiKey || config.dashboardApiKey;

      if (apiKey && validApiKey && apiKey === validApiKey) {
        // Dashboard API key is valid — allow connection
        socket.data.dashboardAuth = true;
        logger.debug("[Socket] Dashboard client authenticated via API key");
        return next();
      }

      // Fall back to JWT token auth
      const token = socket.handshake.auth?.token ||
                    socket.handshake.query?.token as string;

      if (!token) {
        return next(new Error("Authentication required"));
      }

      // Verify JWT token
      const payload = verifyToken(token);
      if (!payload) {
        return next(new Error("Invalid or expired token"));
      }

      // Load user from database
      const user = await getUserByTelegramId(payload.telegramId);
      if (!user) {
        return next(new Error("User not found"));
      }

      // Only allow mod/admin users
      if (user.role !== "mod" && user.role !== "admin") {
        return next(new Error("Insufficient permissions"));
      }

      // Check if user is banned
      if (user.is_banned) {
        return next(new Error("User is banned"));
      }

      // Attach user to socket data
      socket.data.user = user;
      socket.data.payload = payload;

      next();
    } catch (error) {
      logger.error("[Socket] Authentication error:", {
        error: error instanceof Error ? error.message : error,
      });
      next(new Error("Authentication failed"));
    }
  });

  // Connection handler
  io.on("connection", (socket: Socket) => {
    const user = socket.data.user;

    logger.info("[Socket] Client connected:", {
      socketId: socket.id,
      userId: user?.id,
      alias: user?.alias,
    });

    // Track connected client
    connectedClients.set(socket.id, {
      userId: user?.id,
      alias: user?.alias || "Unknown",
      rooms: new Set(),
    });

    // Join global room automatically
    socket.join(SOCKET_ROOMS.GLOBAL);
    connectedClients.get(socket.id)?.rooms.add(SOCKET_ROOMS.GLOBAL);

    // Send connection confirmation
    socket.emit(SOCKET_EVENTS.CONNECTED, {
      userId: user?.id,
      alias: user?.alias,
      rooms: [SOCKET_ROOMS.GLOBAL],
    });

    // Handle subscription to bot-specific room
    socket.on("subscribe", (data: { botId?: string }) => {
      if (data.botId) {
        const room = `${SOCKET_ROOMS.BOT_PREFIX}${data.botId}`;
        socket.join(room);
        connectedClients.get(socket.id)?.rooms.add(room);

        socket.emit(SOCKET_EVENTS.SUBSCRIBED, {
          room,
          botId: data.botId,
        });

        logger.debug("[Socket] Client subscribed to bot room:", {
          socketId: socket.id,
          botId: data.botId,
          room,
        });
      }
    });

    // Handle unsubscription from bot-specific room
    socket.on("unsubscribe", (data: { botId?: string }) => {
      if (data.botId) {
        const room = `${SOCKET_ROOMS.BOT_PREFIX}${data.botId}`;
        socket.leave(room);
        connectedClients.get(socket.id)?.rooms.delete(room);

        logger.debug("[Socket] Client unsubscribed from bot room:", {
          socketId: socket.id,
          botId: data.botId,
          room,
        });
      }
    });

    // Handle disconnection
    socket.on("disconnect", (reason) => {
      logger.info("[Socket] Client disconnected:", {
        socketId: socket.id,
        userId: user?.id,
        reason,
      });

      connectedClients.delete(socket.id);
    });

    // Handle errors
    socket.on("error", (error) => {
      logger.error("[Socket] Socket error:", {
        socketId: socket.id,
        error: error instanceof Error ? error.message : error,
      });
    });
  });

  // Set up Redis event bridge
  setupEventBridge();

  logger.info("[Socket] Socket.IO server initialized");

  return io;
}

/**
 * Set up the bridge between Redis events and Socket.IO broadcasts
 */
function setupEventBridge(): void {
  // Listen for all events from Redis and broadcast to Socket.IO
  onEvent("*", (event: DashboardEvent) => {
    if (!io) return;

    // Always broadcast to global room
    io.to(SOCKET_ROOMS.GLOBAL).emit(SOCKET_EVENTS.DASHBOARD_EVENT, event);

    // If bot-specific, also broadcast to bot room
    if (event.botId) {
      const botRoom = `${SOCKET_ROOMS.BOT_PREFIX}${event.botId}`;
      io.to(botRoom).emit(SOCKET_EVENTS.DASHBOARD_EVENT, event);
    }

    logger.debug("[Socket] Event broadcast:", {
      eventId: event.id,
      eventType: event.type,
      rooms: event.botId
        ? [SOCKET_ROOMS.GLOBAL, `${SOCKET_ROOMS.BOT_PREFIX}${event.botId}`]
        : [SOCKET_ROOMS.GLOBAL],
    });
  });
}

/**
 * Get the Socket.IO server instance
 */
export function getSocketServer(): Server | null {
  return io;
}

/**
 * Broadcast an event directly (without going through Redis)
 * Use this only when you need immediate local broadcast
 */
export function broadcastEvent(event: DashboardEvent): void {
  if (!io) {
    logger.warn("[Socket] Socket.IO not initialized, cannot broadcast");
    return;
  }

  // Broadcast to global room
  io.to(SOCKET_ROOMS.GLOBAL).emit(SOCKET_EVENTS.DASHBOARD_EVENT, event);

  // If bot-specific, also broadcast to bot room
  if (event.botId) {
    const botRoom = `${SOCKET_ROOMS.BOT_PREFIX}${event.botId}`;
    io.to(botRoom).emit(SOCKET_EVENTS.DASHBOARD_EVENT, event);
  }
}

/**
 * Get count of connected clients
 */
export function getConnectedClientsCount(): number {
  return connectedClients.size;
}

/**
 * Get detailed info about connected clients (for debugging)
 */
export function getConnectedClientsInfo(): Array<{ userId: number; alias: string; rooms: string[] }> {
  return Array.from(connectedClients.values()).map(client => ({
    userId: client.userId,
    alias: client.alias,
    rooms: Array.from(client.rooms),
  }));
}

/**
 * Shutdown the Socket.IO server
 */
export async function shutdownSocketServer(): Promise<void> {
  if (io) {
    // Disconnect all clients
    io.disconnectSockets(true);

    await new Promise<void>((resolve) => {
      io!.close(() => {
        logger.info("[Socket] Socket.IO server closed");
        resolve();
      });
    });

    io = null;
    connectedClients.clear();
  }
}
