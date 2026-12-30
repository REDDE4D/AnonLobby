// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Dashboard Socket.IO Server
 * Real-time communication for provisioning progress and other events
 */

import { Server as SocketIOServer } from 'socket.io';
import type { Server as HTTPServer } from 'http';
import { isDashboardAdmin, consumeWsTicket } from './middleware/auth.js';

let io: SocketIOServer | null = null;

/**
 * Initialize the Socket.IO server on the given HTTP server
 */
export function initSocketServer(httpServer: HTTPServer, corsOrigins: string[] | boolean): SocketIOServer {
  io = new SocketIOServer(httpServer, {
    path: '/dashboard-ws',
    cors: {
      origin: corsOrigins,
      credentials: true,
    } as any,
    maxHttpBufferSize: 1e6, // 1MB max message size
    pingTimeout: 20000,
    pingInterval: 25000,
  });

  // Auth middleware - uses short-lived ticket instead of JWT cookie
  io.use(async (socket, next) => {
    const ticket = socket.handshake.auth.ticket;
    if (!ticket) {
      return next(new Error('Authentication required - provide a ws-ticket'));
    }

    const telegramId = consumeWsTicket(ticket);
    if (!telegramId) {
      return next(new Error('Unauthorized or expired ticket'));
    }

    const isActive = await isDashboardAdmin(telegramId);
    if (!isActive) {
      return next(new Error('Unauthorized or expired ticket'));
    }

    next();
  });

  // Connection handling with per-socket rate limiting
  io.on('connection', (socket) => {
    let messageCount = 0;
    const resetInterval = setInterval(() => { messageCount = 0; }, 60000);

    // Per-socket message rate limiter: 60 messages per minute
    socket.use(([_event], next) => {
      messageCount++;
      if (messageCount > 60) {
        return next(new Error('Rate limit exceeded'));
      }
      next();
    });

    socket.on('disconnect', () => clearInterval(resetInterval));

    // Join provisioning room for progress updates
    socket.on('provisioning:subscribe', (data: { jobId: string }) => {
      if (data.jobId) {
        socket.join(`provisioning:${data.jobId}`);
      }
    });

    socket.on('provisioning:unsubscribe', (data: { jobId: string }) => {
      if (data.jobId) {
        socket.leave(`provisioning:${data.jobId}`);
      }
    });

    // Join database migration room for progress updates
    socket.on('db-migration:subscribe', (data: { jobId: string }) => {
      if (data.jobId) {
        socket.join(`db-migration:${data.jobId}`);
      }
    });

    socket.on('db-migration:unsubscribe', (data: { jobId: string }) => {
      if (data.jobId) {
        socket.leave(`db-migration:${data.jobId}`);
      }
    });
  });

  console.log('[Socket.IO] Dashboard WebSocket server initialized on /dashboard-ws');
  return io;
}

/**
 * Get the Socket.IO server instance
 */
export function getDashboardIO(): SocketIOServer | null {
  return io;
}
