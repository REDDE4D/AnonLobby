"use strict";
/**
 * Socket.IO Server Module
 *
 * WebSocket server for real-time dashboard updates.
 * Handles client authentication, room-based routing,
 * and bridges Redis events to Socket.IO broadcasts.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.initializeSocketServer = initializeSocketServer;
exports.getSocketServer = getSocketServer;
exports.broadcastEvent = broadcastEvent;
exports.getConnectedClientsCount = getConnectedClientsCount;
exports.getConnectedClientsInfo = getConnectedClientsInfo;
exports.shutdownSocketServer = shutdownSocketServer;
const socket_io_1 = require("socket.io");
const logger_1 = require("../utils/logger");
const config_1 = require("../utils/config");
const authMiddleware_1 = require("../api/middleware/authMiddleware");
const user_1 = require("../bot/services/user");
const settingsManager_1 = require("../utils/settingsManager");
const eventBus_1 = require("./eventBus");
const eventTypes_1 = require("./eventTypes");
let io = null;
// Track connected clients for debugging
const connectedClients = new Map();
/**
 * Initialize the Socket.IO server
 */
function initializeSocketServer(httpServer) {
    if (io) {
        logger_1.logger.warn("[Socket] Socket.IO server already initialized");
        return io;
    }
    // Create Socket.IO server with CORS configuration
    // - Dev: allow local dashboards.
    // - Prod: explicit allowlist from ALLOWED_ORIGINS, or false (same-origin only) if unset.
    const corsOrigin = config_1.config.nodeEnv === "development"
        ? ["http://localhost:5173", "http://localhost:3000"]
        : config_1.config.allowedOrigins.length > 0
            ? config_1.config.allowedOrigins
            : false;
    if (config_1.config.nodeEnv !== "development" && config_1.config.allowedOrigins.length === 0) {
        logger_1.logger.warn("[Socket] ALLOWED_ORIGINS not set in production — Socket.IO restricted to same-origin only");
    }
    io = new socket_io_1.Server(httpServer, {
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
            const apiKey = socket.handshake.auth?.apiKey;
            const dbApiKey = settingsManager_1.settingsManager.getDashboardApiKey();
            const validApiKey = dbApiKey || config_1.config.dashboardApiKey;
            if (apiKey && validApiKey && apiKey === validApiKey) {
                // Dashboard API key is valid — allow connection
                socket.data.dashboardAuth = true;
                logger_1.logger.debug("[Socket] Dashboard client authenticated via API key");
                return next();
            }
            // Fall back to JWT token auth
            const token = socket.handshake.auth?.token ||
                socket.handshake.query?.token;
            if (!token) {
                return next(new Error("Authentication required"));
            }
            // Verify JWT token
            const payload = (0, authMiddleware_1.verifyToken)(token);
            if (!payload) {
                return next(new Error("Invalid or expired token"));
            }
            // Load user from database
            const user = await (0, user_1.getUserByTelegramId)(payload.telegramId);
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
        }
        catch (error) {
            logger_1.logger.error("[Socket] Authentication error:", {
                error: error instanceof Error ? error.message : error,
            });
            next(new Error("Authentication failed"));
        }
    });
    // Connection handler
    io.on("connection", (socket) => {
        const user = socket.data.user;
        logger_1.logger.info("[Socket] Client connected:", {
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
        socket.join(eventTypes_1.SOCKET_ROOMS.GLOBAL);
        connectedClients.get(socket.id)?.rooms.add(eventTypes_1.SOCKET_ROOMS.GLOBAL);
        // Send connection confirmation
        socket.emit(eventTypes_1.SOCKET_EVENTS.CONNECTED, {
            userId: user?.id,
            alias: user?.alias,
            rooms: [eventTypes_1.SOCKET_ROOMS.GLOBAL],
        });
        // Handle subscription to bot-specific room
        socket.on("subscribe", (data) => {
            if (data.botId) {
                const room = `${eventTypes_1.SOCKET_ROOMS.BOT_PREFIX}${data.botId}`;
                socket.join(room);
                connectedClients.get(socket.id)?.rooms.add(room);
                socket.emit(eventTypes_1.SOCKET_EVENTS.SUBSCRIBED, {
                    room,
                    botId: data.botId,
                });
                logger_1.logger.debug("[Socket] Client subscribed to bot room:", {
                    socketId: socket.id,
                    botId: data.botId,
                    room,
                });
            }
        });
        // Handle unsubscription from bot-specific room
        socket.on("unsubscribe", (data) => {
            if (data.botId) {
                const room = `${eventTypes_1.SOCKET_ROOMS.BOT_PREFIX}${data.botId}`;
                socket.leave(room);
                connectedClients.get(socket.id)?.rooms.delete(room);
                logger_1.logger.debug("[Socket] Client unsubscribed from bot room:", {
                    socketId: socket.id,
                    botId: data.botId,
                    room,
                });
            }
        });
        // Handle disconnection
        socket.on("disconnect", (reason) => {
            logger_1.logger.info("[Socket] Client disconnected:", {
                socketId: socket.id,
                userId: user?.id,
                reason,
            });
            connectedClients.delete(socket.id);
        });
        // Handle errors
        socket.on("error", (error) => {
            logger_1.logger.error("[Socket] Socket error:", {
                socketId: socket.id,
                error: error instanceof Error ? error.message : error,
            });
        });
    });
    // Set up Redis event bridge
    setupEventBridge();
    logger_1.logger.info("[Socket] Socket.IO server initialized");
    return io;
}
/**
 * Set up the bridge between Redis events and Socket.IO broadcasts
 */
function setupEventBridge() {
    // Listen for all events from Redis and broadcast to Socket.IO
    (0, eventBus_1.onEvent)("*", (event) => {
        if (!io)
            return;
        // Always broadcast to global room
        io.to(eventTypes_1.SOCKET_ROOMS.GLOBAL).emit(eventTypes_1.SOCKET_EVENTS.DASHBOARD_EVENT, event);
        // If bot-specific, also broadcast to bot room
        if (event.botId) {
            const botRoom = `${eventTypes_1.SOCKET_ROOMS.BOT_PREFIX}${event.botId}`;
            io.to(botRoom).emit(eventTypes_1.SOCKET_EVENTS.DASHBOARD_EVENT, event);
        }
        logger_1.logger.debug("[Socket] Event broadcast:", {
            eventId: event.id,
            eventType: event.type,
            rooms: event.botId
                ? [eventTypes_1.SOCKET_ROOMS.GLOBAL, `${eventTypes_1.SOCKET_ROOMS.BOT_PREFIX}${event.botId}`]
                : [eventTypes_1.SOCKET_ROOMS.GLOBAL],
        });
    });
}
/**
 * Get the Socket.IO server instance
 */
function getSocketServer() {
    return io;
}
/**
 * Broadcast an event directly (without going through Redis)
 * Use this only when you need immediate local broadcast
 */
function broadcastEvent(event) {
    if (!io) {
        logger_1.logger.warn("[Socket] Socket.IO not initialized, cannot broadcast");
        return;
    }
    // Broadcast to global room
    io.to(eventTypes_1.SOCKET_ROOMS.GLOBAL).emit(eventTypes_1.SOCKET_EVENTS.DASHBOARD_EVENT, event);
    // If bot-specific, also broadcast to bot room
    if (event.botId) {
        const botRoom = `${eventTypes_1.SOCKET_ROOMS.BOT_PREFIX}${event.botId}`;
        io.to(botRoom).emit(eventTypes_1.SOCKET_EVENTS.DASHBOARD_EVENT, event);
    }
}
/**
 * Get count of connected clients
 */
function getConnectedClientsCount() {
    return connectedClients.size;
}
/**
 * Get detailed info about connected clients (for debugging)
 */
function getConnectedClientsInfo() {
    return Array.from(connectedClients.values()).map(client => ({
        userId: client.userId,
        alias: client.alias,
        rooms: Array.from(client.rooms),
    }));
}
/**
 * Shutdown the Socket.IO server
 */
async function shutdownSocketServer() {
    if (io) {
        // Disconnect all clients
        io.disconnectSockets(true);
        await new Promise((resolve) => {
            io.close(() => {
                logger_1.logger.info("[Socket] Socket.IO server closed");
                resolve();
            });
        });
        io = null;
        connectedClients.clear();
    }
}
