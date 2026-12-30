// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Bot CRUD routes — list, view, create, update, delete, rotate key,
 * test connection, and bot stats.
 */

import { Router, Request, Response } from 'express';
import { requireAdmin } from '../../middleware/auth.js';
import { requirePermission, requireBotAccess } from '../../middleware/permissions.js';
import {
  getAllBots,
  getBotById,
  createBot,
  updateBot,
  deleteBot,
  getBotStatusCounts,
  rotateApiKey,
} from '../../services/botRegistry.js';
import {
  testBotConnection,
  checkBotHealth,
  getBotStats,
  fetchBotDashboardStats,
} from '../../services/healthMonitor.js';
import { logAuditEvent } from '../../services/auditLogService.js';
import { DashboardAdminModel } from '../../db/models.js';

const router = Router();

/**
 * GET /api/bots
 * List all registered bots
 */
router.get('/', async (req: Request, res: Response) => {
  try {
    const bots = await getAllBots();
    const statusCounts = await getBotStatusCounts();

    // Filter bots by user permissions (super admins see all)
    const user = req.dashboardUser;
    let allowedBotIds: Set<string> | null = null;
    if (!user?.isSuperAdmin) {
      const admin = await DashboardAdminModel.findById(user?.telegramId, { botPermissions: 1 }).lean();
      allowedBotIds = new Set((admin?.botPermissions || []).map(bp => bp.botId));
    }

    // Don't expose API keys or internal URLs to non-super-admins
    const isSuperAdmin = user?.isSuperAdmin;
    const safeBots = bots
      .filter(bot => !allowedBotIds || allowedBotIds.has(bot.id))
      .map(bot => ({
        id: bot.id,
        name: bot.name,
        ...(isSuperAdmin ? { apiUrl: bot.apiUrl } : {}),
        telegramBotUsername: bot.telegramBotUsername,
        lobbyName: bot.lobbyName,
        status: bot.status,
        lastHealthCheck: bot.lastHealthCheck,
        version: bot.version,
        createdAt: bot.createdAt,
        updatedAt: bot.updatedAt,
        managed: bot.managed,
        deactivated: bot.deactivated,
        ...(isSuperAdmin ? { healthCheckPort: bot.healthCheckPort } : {}),
      }));

    res.json({
      bots: safeBots,
      counts: statusCounts,
    });
  } catch (error) {
    console.error('[Bots] Error listing bots:', error);
    res.status(500).json({ error: 'Failed to list bots' });
  }
});

/**
 * POST /api/bots/test-connection
 * Test connection to a new bot URL (before registration)
 *
 * NOTE: Mounted before /:id routes so "test-connection" is not captured
 * as a bot ID parameter.
 */
router.post('/test-connection', requireAdmin, async (req: Request, res: Response) => {
  try {
    const { apiUrl, apiKey } = req.body;

    if (!apiUrl || !apiKey) {
      res.status(400).json({ error: 'API URL and API key are required' });
      return;
    }

    const result = await testBotConnection(apiUrl, apiKey);

    res.json(result);
  } catch (error) {
    console.error('[Bots] Error testing connection:', error);
    res.status(500).json({ error: 'Failed to test connection' });
  }
});

/**
 * POST /api/bots
 * Register a new bot
 */
router.post('/', requireAdmin, async (req: Request, res: Response) => {
  try {
    const { name, apiUrl, apiKey } = req.body;

    if (!name || !apiUrl || !apiKey) {
      res.status(400).json({ error: 'Name, API URL, and API key are required' });
      return;
    }

    // Validate URL format and block private/internal addresses (SSRF protection)
    try {
      const parsedUrl = new URL(apiUrl);
      const hostname = parsedUrl.hostname.toLowerCase();
      const blockedHosts = ['localhost', '127.0.0.1', '0.0.0.0', '[::1]', '::1'];
      const isPrivateIp = /^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|169\.254\.|fc00:|fd00:)/i.test(hostname);
      const isMetadata = hostname === '169.254.169.254' || hostname === 'metadata.google.internal';
      if (blockedHosts.includes(hostname) || isPrivateIp || isMetadata) {
        res.status(400).json({ error: 'Bot API URL cannot point to private or internal addresses' });
        return;
      }
    } catch {
      res.status(400).json({ error: 'Invalid API URL format' });
      return;
    }

    // Test connection before registering
    const testResult = await testBotConnection(apiUrl, apiKey);
    if (!testResult.success) {
      res.status(400).json({
        error: 'Failed to connect to bot',
        details: testResult.error,
      });
      return;
    }

    // Create bot registration
    const bot = await createBot({
      name,
      apiUrl,
      apiKey,
      createdBy: req.dashboardUser?.telegramId,
    });

    // Update with info from connection test
    if (testResult.info) {
      await updateBot(bot.id, {
        status: testResult.status,
        telegramBotUsername: testResult.info.botUsername,
        lobbyName: testResult.info.lobbyName,
        version: testResult.info.version,
      });
    }

    const updatedBot = await getBotById(bot.id);

    res.status(201).json({
      id: updatedBot!.id,
      name: updatedBot!.name,
      apiUrl: updatedBot!.apiUrl,
      telegramBotUsername: updatedBot!.telegramBotUsername,
      lobbyName: updatedBot!.lobbyName,
      status: updatedBot!.status,
      version: updatedBot!.version,
      createdAt: updatedBot!.createdAt,
    });
  } catch (error) {
    console.error('[Bots] Error creating bot:', error);
    res.status(500).json({ error: 'Failed to register bot' });
  }
});

/**
 * GET /api/bots/:id
 * Get a single bot by ID
 */
router.get('/:id', requireBotAccess(), async (req: Request, res: Response) => {
  try {
    const bot = await getBotById(req.params.id);

    if (!bot) {
      res.status(404).json({ error: 'Bot not found' });
      return;
    }

    // Don't expose API key
    const safeBot = {
      id: bot.id,
      name: bot.name,
      apiUrl: bot.apiUrl,
      telegramBotUsername: bot.telegramBotUsername,
      lobbyName: bot.lobbyName,
      status: bot.status,
      lastHealthCheck: bot.lastHealthCheck,
      version: bot.version,
      createdAt: bot.createdAt,
      updatedAt: bot.updatedAt,
      apiKeyRotatedAt: bot.apiKeyRotatedAt,
    };

    res.json(safeBot);
  } catch (error) {
    console.error('[Bots] Error getting bot:', error);
    res.status(500).json({ error: 'Failed to get bot' });
  }
});

/**
 * PUT /api/bots/:id
 * Update a bot registration
 */
router.put('/:id', requireAdmin, async (req: Request, res: Response) => {
  try {
    const { name, apiUrl, apiKey } = req.body;

    const existing = await getBotById(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Bot not found' });
      return;
    }

    const updates: { name?: string; apiUrl?: string; apiKey?: string } = {};

    if (name) updates.name = name;
    if (apiUrl) {
      try {
        new URL(apiUrl);
        updates.apiUrl = apiUrl;
      } catch {
        res.status(400).json({ error: 'Invalid API URL format' });
        return;
      }
    }
    if (apiKey) updates.apiKey = apiKey;

    const updated = await updateBot(req.params.id, updates);

    res.json({
      id: updated!.id,
      name: updated!.name,
      apiUrl: updated!.apiUrl,
      telegramBotUsername: updated!.telegramBotUsername,
      lobbyName: updated!.lobbyName,
      status: updated!.status,
      version: updated!.version,
      createdAt: updated!.createdAt,
      updatedAt: updated!.updatedAt,
    });
  } catch (error) {
    console.error('[Bots] Error updating bot:', error);
    res.status(500).json({ error: 'Failed to update bot' });
  }
});

/**
 * POST /api/bots/:id/rotate-key
 * Rotate API key for a bot
 */
router.post('/:id/rotate-key', requireAdmin, async (req: Request, res: Response) => {
  try {
    const bot = await getBotById(req.params.id);

    if (!bot) {
      res.status(404).json({ error: 'Bot not found' });
      return;
    }

    const result = await rotateApiKey(req.params.id);

    if (!result) {
      res.status(500).json({ error: 'Failed to rotate API key' });
      return;
    }

    // Return the new key (only time it will be shown)
    res.json({
      success: true,
      newApiKey: result.newApiKey,
      rotatedAt: result.bot.apiKeyRotatedAt,
      warning: 'This is the only time the new API key will be shown. Update your bot configuration.',
    });
  } catch (error) {
    console.error('[Bots] Error rotating API key:', error);
    res.status(500).json({ error: 'Failed to rotate API key' });
  }
});

/**
 * DELETE /api/bots/:id
 * Remove a bot registration
 */
router.delete('/:id', requireAdmin, async (req: Request, res: Response) => {
  try {
    const botId = req.params.id;

    // Get bot info before deletion for audit log
    const bot = await getBotById(botId);

    const deleted = await deleteBot(botId);

    if (!deleted) {
      res.status(404).json({ error: 'Bot not found' });
      return;
    }

    // Log bot deletion to audit log
    if (bot) {
      await logAuditEvent({
        event: 'bot_deleted',
        resourceType: 'bot',
        resourceId: botId,
        severity: 'warning',
        data: {
          lobbyName: bot.lobbyName,
          botName: bot.name,
          managed: bot.managed,
        },
      });
    }

    res.json({ success: true });
  } catch (error) {
    console.error('[Bots] Error deleting bot:', error);
    res.status(500).json({ error: 'Failed to delete bot' });
  }
});

/**
 * POST /api/bots/:id/test
 * Test connection to a bot
 */
router.post('/:id/test', requireBotAccess(), async (req: Request, res: Response) => {
  try {
    const bot = await getBotById(req.params.id);

    if (!bot) {
      res.status(404).json({ error: 'Bot not found' });
      return;
    }

    const result = await checkBotHealth(bot);

    // Update bot status
    await updateBot(bot.id, {
      status: result.status,
      telegramBotUsername: result.info?.botUsername,
      lobbyName: result.info?.lobbyName,
      version: result.info?.version,
    });

    res.json({
      success: result.status === 'connected',
      status: result.status,
      info: result.info,
    });
  } catch (error) {
    console.error('[Bots] Error testing bot:', error);
    res.status(500).json({ error: 'Failed to test connection' });
  }
});

/**
 * GET /api/bots/:id/stats
 * Get dashboard stats for a specific bot
 */
router.get('/:id/stats', requirePermission('dashboard.view'), async (req: Request, res: Response) => {
  try {
    const bot = await getBotById(req.params.id);

    if (!bot) {
      res.status(404).json({ error: 'Bot not found' });
      return;
    }

    // First try to get from cache
    let stats = getBotStats(bot.id);

    // If no cached stats or bot is connected, try to fetch fresh
    if (!stats && bot.status === 'connected') {
      stats = await fetchBotDashboardStats(bot);
    }

    if (!stats) {
      res.status(404).json({
        error: 'Stats not available',
        message: bot.status !== 'connected'
          ? 'Bot is not connected'
          : 'Failed to fetch stats from bot',
      });
      return;
    }

    res.json(stats);
  } catch (error) {
    console.error('[Bots] Error getting bot stats:', error);
    res.status(500).json({ error: 'Failed to get bot stats' });
  }
});

/**
 * POST /api/bots/:id/stats/refresh
 * Force refresh stats for a specific bot
 */
router.post('/:id/stats/refresh', requirePermission('dashboard.view'), async (req: Request, res: Response) => {
  try {
    const bot = await getBotById(req.params.id);

    if (!bot) {
      res.status(404).json({ error: 'Bot not found' });
      return;
    }

    if (bot.status !== 'connected') {
      res.status(400).json({ error: 'Bot is not connected' });
      return;
    }

    const stats = await fetchBotDashboardStats(bot);

    if (!stats) {
      res.status(500).json({ error: 'Failed to fetch stats from bot' });
      return;
    }

    res.json(stats);
  } catch (error) {
    console.error('[Bots] Error refreshing bot stats:', error);
    res.status(500).json({ error: 'Failed to refresh bot stats' });
  }
});

export default router;
