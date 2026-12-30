// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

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
import { DashboardAdminModel } from './db/models.js';
import { createBot, getBotByApiUrl, updateBot } from './services/botRegistry.js';
import { startHealthMonitor, stopHealthMonitor } from './services/healthMonitor.js';
import { initSocketServer } from './socketServer.js';

// Import middleware
import helmet from 'helmet';
import { apiRateLimiter, mediaRateLimiter } from './middleware/rateLimit.js';
import { csrfTokenGenerator, csrfProtection, csrfTokenHandler } from './middleware/csrf.js';

// Import routes
import authRoutes from './routes/authRoutes.js';
import botRoutes from './routes/bots/index.js';
import envRoutes from './routes/envRoutes.js';
import importRoutes from './routes/importRoutes.js';
import proxyRoutes from './routes/proxyRoutes.js';
import mfaRoutes from './routes/mfaRoutes.js';
import sessionRoutes from './routes/sessionRoutes.js';
import notificationRoutes from './routes/notificationRoutes.js';
import crossBotStatsRoutes from './routes/crossBotStatsRoutes.js';
import crossBotModerationRoutes from './routes/crossBotModerationRoutes.js';
import crossBotAnnouncementRoutes from './routes/crossBotAnnouncementRoutes.js';
import crossBotUserSearchRoutes from './routes/crossBotUserSearchRoutes.js';
import crossBotUserManagementRoutes from './routes/crossBotUserManagementRoutes.js';
import crossBotRulesRoutes from './routes/crossBotRulesRoutes.js';
import provisioningRoutes from './routes/provisioningRoutes.js';
import telegramRoutes from './routes/telegramRoutes.js';
import adminGroupRoutes from './routes/adminGroupRoutes.js';
import telegramAccountRoutes from './routes/telegramAccountRoutes.js';
import botProfileRoutes from './routes/botProfileRoutes.js';
import auditRoutes from './routes/auditRoutes.js';
import adminRoutes from './routes/adminRoutes.js';
import crosspostRoutes from './routes/crosspostRoutes.js';
import federationRoutes from './routes/federation/index.js';
import disputePreviewRoutes from './routes/disputePreviewRoutes.js';
import { sweepStaleMaterializations } from './services/disputePreviewService.js';

let server: http.Server | null = null;

/**
 * Create and configure the Express application
 */
function createApp(): Express {
  const app = express();

  // Trust first proxy (reverse proxy for HTTPS termination)
  if (config.nodeEnv === 'production') {
    app.set('trust proxy', 1);
  }

  // Security headers
  // Build CSP connect-src dynamically to include the dashboard's own origin
  const cspConnectSrc: string[] = ["'self'", "ws:", "wss:"];
  if (config.corsOrigins.length > 0) {
    cspConnectSrc.push(...config.corsOrigins);
  }

  app.use(helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "https://telegram.org"],
        styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
        fontSrc: ["'self'", "https://fonts.gstatic.com"],
        imgSrc: ["'self'", "data:", "https:", "blob:"],
        connectSrc: cspConnectSrc,
        frameSrc: ["'none'"],
        objectSrc: ["'none'"],
        // Do not add upgrade-insecure-requests — server may run on plain HTTP
        upgradeInsecureRequests: null,
      },
    },
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: false,
    // Enable HSTS in production (HTTPS terminated by reverse proxy)
    strictTransportSecurity: config.nodeEnv === 'production'
      ? { maxAge: 31536000, includeSubDomains: true, preload: true }
      : false,
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    permittedCrossDomainPolicies: { permittedPolicies: 'none' },
  }));

  // Permissions-Policy header (not natively in Helmet)
  // X-Robots-Tag prevents search engines from indexing any response
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive, nosnippet');
    next();
  });

  // CORS configuration
  const corsOrigins = config.nodeEnv === 'development'
    ? ['http://localhost:5173', 'http://localhost:5001', 'http://localhost:5000', 'http://localhost:3000']
    : config.corsOrigins.length > 0
      ? config.corsOrigins
      : false; // Deny all cross-origin if not configured in production

  app.use(cors({
    origin: corsOrigins,
    credentials: true,
  }));

  // Body parsers with size limits to prevent DoS
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: true, limit: '1mb' }));

  // Cookie parser
  app.use(cookieParser(config.cookieSecret));

  // CSRF token generator (sets token cookie for new sessions)
  app.use(csrfTokenGenerator);

  // Request logging in development
  if (config.nodeEnv === 'development') {
    app.use((req: Request, _res: Response, next: NextFunction) => {
      console.log(`[${new Date().toISOString()}] ${req.method} ${req.path}`);
      next();
    });
  }

  // Prevent caching on all API responses (critical for cookies through Cloudflare)
  app.use('/api', (_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
    next();
  });

  // Health check endpoint (minimal response to avoid info leak)
  app.get('/health', (_req: Request, res: Response) => {
    res.status(200).send('ok');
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

  // Cross-bot announcements (send to multiple bots)
  app.use('/api/cross-bot-announcements', csrfProtection, apiRateLimiter, crossBotAnnouncementRoutes);

  // Cross-bot user search
  app.use('/api/cross-bot-users', apiRateLimiter, crossBotUserSearchRoutes);

  // Cross-bot user management (copy between bots, permanent delete)
  app.use('/api/cross-bot-users', csrfProtection, apiRateLimiter, crossBotUserManagementRoutes);

  // Cross-bot rules copy
  app.use('/api/cross-bot-rules', apiRateLimiter, crossBotRulesRoutes);

  // Crosspost prevention (bot-facing + admin-facing routes; auth handled inside router)
  app.use('/api/crosspost', apiRateLimiter, crosspostRoutes);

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

  // Admin group: validate + atomic settings batch update via bot HTTP API
  app.use('/api/admin-group', apiRateLimiter, adminGroupRoutes);

  // Telegram user-account management (saved Telethon sessions used to drive @BotFather)
  app.use('/api/telegram-accounts', apiRateLimiter, telegramAccountRoutes);

  // Bot profile templates (reusable bot settings: name/description/about/commands/picture)
  app.use('/api/bot-profiles', apiRateLimiter, botProfileRoutes);

  // Audit log routes (query, statistics, export)
  app.use('/api/audit-logs', apiRateLimiter, auditRoutes);

  // Admin management routes (super-admin only)
  app.use('/api/admins', apiRateLimiter, adminRoutes);

  // Federation routes (mixed auth: bot API key + dashboard session; CSRF handled inside router)
  app.use('/api/federation', apiRateLimiter, federationRoutes);

  // Dispute big-file preview (materialize/stream/cleanup; CSRF applied inside router for writes)
  app.use('/api/dispute-preview', apiRateLimiter, disputePreviewRoutes);

  // Proxy routes with dynamic rate limiting based on path
  // Media endpoints get higher rate limit for dashboard moderation page
  app.use('/api/proxy', csrfProtection, (req: Request, res: Response, next: NextFunction) => {
    const isMediaPath = req.path.includes('/media') || req.path.includes('/approvals/') && req.path.includes('/media');
    if (isMediaPath) {
      return mediaRateLimiter(req, res, next);
    }
    return apiRateLimiter(req, res, next);
  }, proxyRoutes);

  // robots.txt - block all crawlers from indexing
  app.get('/robots.txt', (_req: Request, res: Response) => {
    res.type('text/plain').send('User-agent: *\nDisallow: /\n');
  });

  // Serve static files in production
  if (config.nodeEnv === 'production') {
    const staticPath = path.join(__dirname, '../dist');

    // Hashed assets (JS/CSS chunks) - long cache
    app.use('/assets', express.static(path.join(staticPath, 'assets'), {
      maxAge: '1y',
      immutable: true,
    }));

    // Other static files - short cache
    app.use(express.static(staticPath, {
      maxAge: 0,
      etag: true,
    }));

    // SPA fallback - no cache for index.html
    app.get(/^\//, (req: Request, res: Response, next: NextFunction) => {
      if (req.path.startsWith('/api') || req.path === '/health') {
        return next();
      }
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      res.sendFile(path.join(staticPath, 'index.html'));
    });
  }

  // 404 handler for unmatched API routes (no identifying info)
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'Not found' });
  });

  // Error handling (no identifying info in production)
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

  // Bootstrap super-admin
  if (config.superAdminId) {
    const existing = await DashboardAdminModel.findById(config.superAdminId);
    if (!existing) {
      await DashboardAdminModel.create({
        _id: config.superAdminId,
        username: `admin_${config.superAdminId}`,
        displayName: 'Super Admin',
        passwordHash: '',
        isSuperAdmin: true,
        isActive: true,
        registeredAt: Math.floor(Date.now() / 1000),
        botPermissions: [],
      });
      console.log(`[Server] Super-admin bootstrapped for Telegram ID ${config.superAdminId}`);
    }
  }

  // Register the Compose-managed bot before the first dashboard OTP login.
  const bootstrapBotUrl = process.env.DASHBOARD_BOOTSTRAP_BOT_URL;
  if (bootstrapBotUrl) {
    const apiUrl = new URL(bootstrapBotUrl).origin;
    const apiKey = process.env.DASHBOARD_BOOTSTRAP_BOT_API_KEY;
    const botToken = process.env.DASHBOARD_BOOTSTRAP_BOT_TOKEN;
    if (!apiKey || !botToken) {
      throw new Error('Dashboard bot bootstrap requires an API key and a Telegram bot token');
    }
    const existing = await getBotByApiUrl(apiUrl);
    if (!existing) {
      await createBot({
        name: 'AnonLobby',
        apiUrl,
        apiKey,
        botToken,
        createdBy: config.superAdminId ?? undefined,
      });
    } else if (existing.apiKey !== apiKey || existing.bot_token !== botToken) {
      await updateBot(existing.id, {
        apiKey: existing.apiKey !== apiKey ? apiKey : undefined,
        botToken: existing.bot_token !== botToken ? botToken : undefined,
      });
    }
  }

  // Create app
  const app = createApp();

  // Create HTTP server for Socket.IO support
  const httpServer = http.createServer(app);

  // Initialize Socket.IO server
  const socketCorsOrigins = config.nodeEnv === 'development'
    ? ['http://localhost:5173', 'http://localhost:5001', 'http://localhost:5000', 'http://localhost:3000']
    : config.corsOrigins.length > 0
      ? config.corsOrigins
      : false;
  initSocketServer(httpServer, socketCorsOrigins as string[] | boolean);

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

  // Dispute preview TTL sweeper — removes stale temp files every 30 minutes
  const PREVIEW_TTL_MS = 6 * 60 * 60 * 1000; // 6h
  setInterval(() => {
    sweepStaleMaterializations(PREVIEW_TTL_MS).catch(() => { /* best-effort */ });
  }, 30 * 60 * 1000); // every 30 min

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
