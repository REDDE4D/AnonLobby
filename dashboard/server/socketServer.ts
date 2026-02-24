/**
 * Dashboard Socket.IO Server
 * Real-time communication for provisioning progress and other events
 */

import { Server as SocketIOServer } from 'socket.io';
import type { Server as HTTPServer } from 'http';
import { verifyToken, isDashboardAdmin } from './middleware/auth.js';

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
    },
  });

  // Auth middleware
  io.use((socket, next) => {
    const token = socket.handshake.auth.token;
    if (!token) {
      return next(new Error('Authentication required'));
    }

    const payload = verifyToken(token);
    if (!payload || !isDashboardAdmin(payload.telegramId)) {
      return next(new Error('Unauthorized'));
    }

    next();
  });

  // Connection handling
  io.on('connection', (socket) => {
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
