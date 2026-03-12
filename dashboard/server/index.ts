/**
 * Dashboard Server Entry Point
 * Standalone Express server for multi-bot dashboard
 */

import express, { Express, Request, Response, NextFunction } from 'express';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import path from 'path';
import http from 'http';
import { fileURLToPath } from 'url';
import { config } from './config.js';

// ES module equivalent of __dirname
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
import { connectDatabase, closeDatabase } from './db/index.js';
import { startHealthMonitor, stopHealthMonitor } from './services/healthMonitor.js';
import { initSocketServer } from './socketServer.js';

// Import middleware
import { apiRateLimiter, mediaRateLimiter } from './middleware/rateLimit.js';
import { csrfTokenGenerator, csrfProtection, csrfTokenHandler } from './middleware/csrf.js';

// Import routes
import authRoutes from './routes/authRoutes.js';
import botRoutes from './routes/botRoutes.js';
import envRoutes from './routes/envRoutes.js';
import importRoutes from './routes/importRoutes.js';
import proxyRoutes from './routes/proxyRoutes.js';
import mfaRoutes from './routes/mfaRoutes.js';
import sessionRoutes from './routes/sessionRoutes.js';
import notificationRoutes from './routes/notificationRoutes.js';
import crossBotStatsRoutes from './routes/crossBotStatsRoutes.js';
import crossBotModerationRoutes from './routes/crossBotModerationRoutes.js';
import provisioningRoutes from './routes/provisioningRoutes.js';
import telegramRoutes from './routes/telegramRoutes.js';
import auditRoutes from './routes/auditRoutes.js';

let server: http.Server | null = null;

/**
 * Create and configure the Express application
 */
function createApp(): Express {
  const app = express();

  // CORS configuration
  app.use(cors({
    origin: config.nodeEnv === 'development'
      ? ['http://localhost:5173', 'http://localhost:5001', 'http://localhost:5000', 'http://localhost:3000']
      : true,
    credentials: true,
  }));

  // Body parsers
  app.use(express.json());
  app.use(express.urlencoded({ extended: true }));

  // Cookie parser
  app.use(cookieParser(config.jwtSecret));

  // CSRF token generator (sets token cookie for new sessions)
  app.use(csrfTokenGenerator);

  // Request logging in development
  if (config.nodeEnv === 'development') {
    app.use((req: Request, _res: Response, next: NextFunction) => {
      console.log(`[${new Date().toISOString()}] ${req.method} ${req.path}`);
      next();
    });
  }

  // Health check endpoint
  app.get('/health', (_req: Request, res: Response) => {
    res.json({
      status: 'healthy',
      timestamp: new Date().toISOString(),
      version: process.env.npm_package_version || 'unknown',
    });
  });

  // CSRF token endpoint (GET - no CSRF check needed)
  app.get('/api/csrf-token', csrfTokenHandler);

  // API routes with CSRF protection on state-changing requests
  // Auth routes have their own rate limiting applied in the route handler
  app.use('/api/auth', authRoutes);

  // MFA routes (have their own CSRF and rate limiting)
  app.use('/api/mfa', mfaRoutes);

  // Session routes (have their own CSRF)
  app.use('/api/sessions', sessionRoutes);

  // Notification routes (have their own CSRF)
  app.use('/api/notifications', apiRateLimiter, notificationRoutes);

  // Cross-bot stats (aggregated data from all bots)
  app.use('/api/cross-bot-stats', apiRateLimiter, crossBotStatsRoutes);

  // Cross-bot moderation (ban/preban across multiple bots)
  app.use('/api/cross-bot-moderation', csrfProtection, apiRateLimiter, crossBotModerationRoutes);

  // Apply rate limiting to bot routes (CSRF applied inside router for protected routes only)
  app.use('/api/bots', apiRateLimiter, botRoutes);

  // Environment management routes (CSRF applied inside router for protected routes)
  app.use('/api/bots', apiRateLimiter, envRoutes);

  // Bot import routes (CSRF applied inside router for protected routes)
  app.use('/api/bots', apiRateLimiter, importRoutes);

  // Provisioning routes (bot creation and deployment)
  app.use('/api/provisioning', apiRateLimiter, provisioningRoutes);

  // Telegram validation routes (admin group validation and topic management)
  app.use('/api/telegram', apiRateLimiter, telegramRoutes);

  // Audit log routes (query, statistics, export)
  app.use('/api/audit-logs', apiRateLimiter, auditRoutes);

  // Proxy routes with dynamic rate limiting based on path
  // Media endpoints get higher rate limit for dashboard moderation page
  app.use('/api/proxy', csrfProtection, (req: Request, res: Response, next: NextFunction) => {
    const isMediaPath = req.path.includes('/media') || req.path.includes('/approvals/') && req.path.includes('/media');
    if (isMediaPath) {
      return mediaRateLimiter(req, res, next);
    }
    return apiRateLimiter(req, res, next);
  }, proxyRoutes);

  // Serve static files in production
  if (config.nodeEnv === 'production') {
    const staticPath = path.join(__dirname, '../dist');
    app.use(express.static(staticPath));

    // SPA fallback
    app.get('*', (req: Request, res: Response, next: NextFunction) => {
      if (req.path.startsWith('/api') || req.path === '/health') {
        return next();
      }
      res.sendFile(path.join(staticPath, 'index.html'));
    });
  }

  // 404 handler for unmatched API routes
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({
      error: 'Not found',
      path: _req.originalUrl,
      source: 'dashboard-server',
    });
  });

  // Error handling
  app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
    console.error('[Server] Error:', err);
    res.status(500).json({
      error: 'Internal server error',
      message: config.nodeEnv === 'development' ? err.message : undefined,
    });
  });

  return app;
}

/**
 * Start the dashboard server
 */
export async function startServer(): Promise<void> {
  if (server) {
    console.log('[Server] Already running');
    return;
  }

  // Initialize database (async - connect to MongoDB)
  await connectDatabase();

  // Create app
  const app = createApp();

  // Create HTTP server for Socket.IO support
  const httpServer = http.createServer(app);

  // Initialize Socket.IO server
  const corsOrigins = config.nodeEnv === 'development'
    ? ['http://localhost:5173', 'http://localhost:5001', 'http://localhost:5000', 'http://localhost:3000']
    : true;
  initSocketServer(httpServer, corsOrigins as string[] | boolean);

  // Start server
  server = httpServer;
  httpServer.listen(config.port, () => {
    console.log(`[Server] Dashboard server running on http://localhost:${config.port}`);
    console.log(`[Server] Environment: ${config.nodeEnv}`);
    console.log(`[Server] Admin IDs: ${config.adminIds.length > 0 ? config.adminIds.join(', ') : 'none configured'}`);
    console.log(`[Server] Routes: /api/auth, /api/mfa, /api/sessions, /api/notifications, /api/cross-bot-stats, /api/bots, /api/provisioning, /api/proxy`);
  });

  // Start health monitoring
  startHealthMonitor();

  // Handle graceful shutdown
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

/**
 * Graceful shutdown
 */
async function shutdown(): Promise<void> {
  console.log('[Server] Shutting down...');

  stopHealthMonitor();

  if (server) {
    await new Promise<void>((resolve, reject) => {
      server!.close((err) => {
        if (err) reject(err);
        else resolve();
      });
    });
    server = null;
  }

  await closeDatabase();

  console.log('[Server] Shutdown complete');
  process.exit(0);
}

// Start server
startServer().catch((err) => {
  console.error('[Server] Failed to start:', err);
  process.exit(1);
});

export default { startServer };
