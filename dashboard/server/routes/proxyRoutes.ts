// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Proxy Routes
 * Proxies API requests to registered bots
 */

import { Router, Request, Response, NextFunction } from 'express';
import { Readable } from 'stream';
import { requireAuth, optionalAuth } from '../middleware/auth.js';
import { getBotById } from '../services/botRegistry.js';
import { getProxyPermission } from '../middleware/permissions.js';
import { DashboardAdminModel } from '../db/models.js';

const router = Router();

/**
 * Check if this is a media request that can use optional auth
 * Media requests are authenticated by the downstream bot via API key,
 * so we don't require session auth for them.
 * This fixes issues where browsers retry image requests without cookies.
 */
function isMediaRequest(req: Request): boolean {
  if (req.path.includes('/moderation/media/') && !req.path.includes('/debug')) return true;
  // Per-approval download triggers a save dialog via plain navigation,
  // so the browser can't set X-Bot-Id. Allow ?botId= query param.
  if (req.method === 'GET' && /\/moderation\/approvals\/\d+\/download$/.test(req.path)) return true;
  return false;
}

/**
 * Conditional auth middleware
 * - Media requests: optional auth (bot authenticates via API key)
 * - All other requests: require auth
 */
function conditionalAuth(req: Request, res: Response, next: NextFunction): void {
  if (isMediaRequest(req)) {
    // Media requests don't require session auth since the bot authenticates via API key
    // This fixes browser retry issues where cookies aren't sent
    optionalAuth(req, res, next);
  } else {
    // All other proxy requests require session auth
    requireAuth(req, res, next);
  }
}

router.use(conditionalAuth);

/**
 * Get bot ID from request.
 * Header is preferred; query param is only allowed for media requests
 * (img/video tags can't set custom headers).
 */
function getBotIdFromRequest(req: Request): string | undefined {
  const headerBotId = req.headers['x-bot-id'] as string;
  if (headerBotId) return headerBotId;

  // Allow query param ONLY for media requests (browser can't set headers on <img src>)
  if (isMediaRequest(req) && req.query.botId) {
    return req.query.botId as string;
  }

  return undefined;
}

/**
 * Check if a path is for media content that should be streamed
 */
function isMediaPath(path: string): boolean {
  if (path.includes('/moderation/media/') && !path.includes('/debug')) return true;
  if (/\/moderation\/approvals\/\d+\/download$/.test(path)) return true;
  if (path === '/moderation/approvals/download') return true;
  return false;
}

/**
 * Check if content type is binary/streamable
 */
function isBinaryContentType(contentType: string | null): boolean {
  if (!contentType) return false;
  return (
    contentType.startsWith('image/') ||
    contentType.startsWith('video/') ||
    contentType.startsWith('audio/') ||
    contentType.startsWith('application/octet-stream') ||
    contentType.startsWith('application/pdf') ||
    contentType.startsWith('application/zip')
  );
}

/**
 * Proxy handler for all bot API requests
 * Routes: /api/proxy/*
 */
router.all(/^\//, async (req: Request, res: Response) => {
  const botId = getBotIdFromRequest(req);

  if (!botId) {
    res.status(400).json({ error: 'Bot ID required' });
    return;
  }

  // Check bot access AND specific permission based on the proxy path
  const user = req.dashboardUser;
  if (user && !user.isSuperAdmin) {
    const admin = await DashboardAdminModel.findById(user.telegramId, { botPermissions: 1 }).lean();
    const botPerms = admin?.botPermissions?.find(bp => bp.botId === botId);
    if (!botPerms) {
      res.status(403).json({ error: 'You do not have access to this bot' });
      return;
    }

    // Check specific permission based on the proxy path and HTTP method
    const requiredPerm = getProxyPermission(req.path, req.method);
    if (requiredPerm && !botPerms.permissions.includes(requiredPerm)) {
      res.status(403).json({ error: 'Insufficient permissions for this action' });
      return;
    }
  }

  const bot = await getBotById(botId);

  if (!bot) {
    res.status(404).json({ error: 'Bot not found' });
    return;
  }

  if (bot.status === 'disconnected') {
    res.status(503).json({ error: 'Bot is disconnected' });
    return;
  }

  // Get the path after /api/proxy and prepend /api for bot routes
  const targetPath = `/api${req.path}`;

  // Create the target URL
  const targetUrl = new URL(targetPath, bot.apiUrl);

  // Copy query parameters
  for (const [key, value] of Object.entries(req.query)) {
    if (key !== 'botId') { // Don't forward botId query param
      targetUrl.searchParams.set(key, String(value));
    }
  }

  // Get the user's Telegram ID from the session for audit purposes
  const userTelegramId = req.dashboardUser?.telegramId;

  try {
    // Forward the request using fetch
    const response = await fetch(targetUrl.toString(), {
      method: req.method,
      headers: {
        'Content-Type': 'application/json',
        'X-Dashboard-API-Key': bot.apiKey,
        // Forward the user's Telegram ID for audit purposes
        ...(userTelegramId ? { 'X-Dashboard-User-Id': String(userTelegramId) } : {}),
        // Forward the original session cookie for bot-side auth
        ...(req.headers.cookie ? { 'Cookie': req.headers.cookie } : {}),
      },
      body: ['GET', 'HEAD'].includes(req.method) ? undefined : JSON.stringify(req.body),
    });

    const contentType = response.headers.get('content-type');

    // Forward status
    res.status(response.status);

    // Forward relevant headers
    const headersToForward = ['content-type', 'cache-control', 'etag', 'content-length', 'content-disposition'];
    for (const header of headersToForward) {
      const value = response.headers.get(header);
      if (value) {
        res.setHeader(header, value);
      }
    }

    // Handle SSE streams (text/event-stream) - pipe through without buffering
    if (contentType?.includes('text/event-stream') && response.body) {
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      // Remove content-length to allow streaming
      res.removeHeader('content-length');
      const reader = response.body.getReader();
      const stream = new Readable({
        async read() {
          try {
            const { done, value } = await reader.read();
            if (done) {
              this.push(null);
            } else {
              this.push(Buffer.from(value));
            }
          } catch (err) {
            this.destroy(err as Error);
          }
        },
      });
      stream.pipe(res);
      return;
    }

    // Handle binary content (images, videos, audio) by streaming — only for successful responses
    if (response.ok && (isBinaryContentType(contentType) || isMediaPath(req.path))) {
      // Stream the response body directly
      if (response.body) {
        const reader = response.body.getReader();
        const stream = new Readable({
          async read() {
            try {
              const { done, value } = await reader.read();
              if (done) {
                this.push(null);
              } else {
                this.push(Buffer.from(value));
              }
            } catch (err) {
              this.destroy(err as Error);
            }
          },
        });
        stream.pipe(res);
      } else {
        // Fallback: get as arrayBuffer and send
        const buffer = Buffer.from(await response.arrayBuffer());
        res.send(buffer);
      }
      return;
    }

    // Handle JSON and text responses
    let data: any;
    if (contentType?.includes('application/json')) {
      data = await response.json();
      res.json(data);
    } else {
      data = await response.text();
      res.send(data);
    }
  } catch (error: any) {
    console.error('[Proxy] Error proxying request:', error);

    if (error.code === 'ECONNREFUSED') {
      res.status(503).json({ error: 'Bot is not responding' });
    } else if (error.code === 'ETIMEDOUT') {
      res.status(504).json({ error: 'Request to bot timed out' });
    } else {
      res.status(502).json({ error: 'Failed to proxy request to bot' });
    }
  }
});

export default router;
