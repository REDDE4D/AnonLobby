/**
 * Bot Management Routes
 * CRUD operations for registered bots
 */

import { Router, Request, Response } from 'express';
import { randomBytes } from 'crypto';
import { requireAuth } from '../middleware/auth.js';
import { csrfProtection } from '../middleware/csrf.js';
import {
  getAllBots,
  getBotById,
  getBotByApiUrl,
  createBot,
  updateBot,
  deleteBot,
  getBotStatusCounts,
  rotateApiKey,
} from '../services/botRegistry.js';
import { testBotConnection, checkBotHealth, getBotStats, fetchBotDashboardStats } from '../services/healthMonitor.js';
import {
  generateInviteKey,
  validateInviteKey,
  markKeyUsed,
  getAllInviteKeys,
  deleteInviteKey,
} from '../services/inviteKeyService.js';
import { logAuditEvent } from '../services/auditLogService.js';
import {
  startBot,
  stopBot,
  restartBot,
  getBotProcessStatus,
  getBotLogs,
  getBotEnvConfig,
  updateBotEnvConfig,
  runBotMigrations,
  deleteFullBot,
  getManagedBotInfo,
} from '../services/lifecycleService.js';

const router = Router();

// ==================== Public Routes (no auth required) ====================

/**
 * POST /api/bots/register
 * Bot self-registration using invite key
 * This endpoint is called by bots, not the dashboard UI
 */
router.post('/register', async (req: Request, res: Response) => {
  try {
    const { inviteKey, apiUrl, lobbyName, botUsername, version, dashboardApiKey } = req.body;

    if (!inviteKey) {
      res.status(400).json({ error: 'Invite key is required' });
      return;
    }

    if (!apiUrl) {
      res.status(400).json({ error: 'API URL is required' });
      return;
    }

    // Validate the invite key
    const validation = await validateInviteKey(inviteKey);
    if (!validation.valid) {
      res.status(400).json({ error: validation.error });
      return;
    }

    // Validate URL format
    try {
      new URL(apiUrl);
    } catch {
      res.status(400).json({ error: 'Invalid API URL format' });
      return;
    }

    // Use the bot's API key if provided, otherwise generate one
    // (The bot's DASHBOARD_API_KEY is needed for the dashboard to call the bot's API)
    const apiKey = dashboardApiKey || randomBytes(32).toString('hex');

    // Check if a bot with this API URL already exists
    const existingBot = await getBotByApiUrl(apiUrl);
    let bot;
    let isReregistration = false;

    if (existingBot) {
      // Update existing bot registration instead of creating duplicate
      isReregistration = true;
      bot = await updateBot(existingBot.id, {
        name: lobbyName || existingBot.name,
        apiKey, // Update the API key to the new one
        telegramBotUsername: botUsername,
        lobbyName,
        version,
        status: 'connected',
      });
      console.log(`[Bots] Bot re-registered (updated existing): ${lobbyName || 'Unnamed'} (@${botUsername}) from ${apiUrl}`);
    } else {
      // Create new bot registration
      bot = await createBot({
        name: lobbyName || 'Unnamed Bot',
        apiUrl,
        apiKey,
        createdBy: validation.inviteKey?.createdBy,
      });

      // Update with provided info
      await updateBot(bot.id, {
        telegramBotUsername: botUsername,
        lobbyName,
        version,
        status: 'connected',
      });
      console.log(`[Bots] Bot self-registered (new): ${lobbyName || 'Unnamed'} (@${botUsername}) from ${apiUrl}`);
    }

    // Mark the invite key as used
    await markKeyUsed(inviteKey, bot!.id);

    const updatedBot = await getBotById(bot!.id);

    res.status(201).json({
      success: true,
      botId: updatedBot!.id,
      apiKey, // Bot needs this to authenticate future requests
      message: isReregistration
        ? 'Successfully re-registered with dashboard (existing entry updated)'
        : 'Successfully registered with dashboard',
    });
  } catch (error) {
    console.error('[Bots] Error during bot self-registration:', error);
    res.status(500).json({ error: 'Failed to register bot' });
  }
});

/**
 * POST /api/bots/validate-key
 * Validate an invite key without using it
 * Used by bots to check if a key is valid before attempting registration
 */
router.post('/validate-key', async (req: Request, res: Response) => {
  try {
    const { inviteKey } = req.body;

    if (!inviteKey) {
      res.status(400).json({ valid: false, error: 'Invite key is required' });
      return;
    }

    const validation = await validateInviteKey(inviteKey);

    res.json({
      valid: validation.valid,
      error: validation.error,
      expiresAt: validation.inviteKey?.expiresAt,
    });
  } catch (error) {
    console.error('[Bots] Error validating invite key:', error);
    res.status(500).json({ valid: false, error: 'Failed to validate key' });
  }
});

// ==================== Protected Routes (auth + CSRF required) ====================
router.use(requireAuth);
router.use(csrfProtection);

/**
 * POST /api/bots/invite-key
 * Generate a new invite key for bot self-registration
 */
router.post('/invite-key', async (req: Request, res: Response) => {
  try {
    const { expiresInHours = 24 } = req.body;

    // Validate expiration hours (1-168 hours, i.e., 1 hour to 7 days)
    const hours = Math.max(1, Math.min(168, Number(expiresInHours) || 24));

    const inviteKey = await generateInviteKey(req.dashboardUser?.telegramId, hours);

    res.status(201).json({
      key: inviteKey.key,
      expiresAt: inviteKey.expiresAt,
      expiresIn: hours * 60 * 60, // seconds
    });
  } catch (error) {
    console.error('[Bots] Error generating invite key:', error);
    res.status(500).json({ error: 'Failed to generate invite key' });
  }
});

/**
 * GET /api/bots/invite-keys
 * List all invite keys (for admin view)
 */
router.get('/invite-keys', async (_req: Request, res: Response) => {
  try {
    const keys = await getAllInviteKeys();

    // Don't expose full keys in list, just show prefix
    const safeKeys = keys.map(k => ({
      keyPrefix: k.key.substring(0, 8) + '...',
      createdAt: k.createdAt,
      createdBy: k.createdBy,
      expiresAt: k.expiresAt,
      used: !!k.usedAt,
      usedAt: k.usedAt,
      usedByBotId: k.usedByBotId,
    }));

    res.json({ keys: safeKeys });
  } catch (error) {
    console.error('[Bots] Error listing invite keys:', error);
    res.status(500).json({ error: 'Failed to list invite keys' });
  }
});

/**
 * DELETE /api/bots/invite-key/:key
 * Delete an invite key
 */
router.delete('/invite-key/:key', async (req: Request, res: Response) => {
  try {
    const deleted = await deleteInviteKey(req.params.key);

    if (!deleted) {
      res.status(404).json({ error: 'Invite key not found' });
      return;
    }

    res.json({ success: true });
  } catch (error) {
    console.error('[Bots] Error deleting invite key:', error);
    res.status(500).json({ error: 'Failed to delete invite key' });
  }
});

/**
 * GET /api/bots
 * List all registered bots
 */
router.get('/', async (_req: Request, res: Response) => {
  try {
    const bots = await getAllBots();
    const statusCounts = await getBotStatusCounts();

    // Don't expose API keys in list response
    const safeBots = bots.map(bot => ({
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
      managed: bot.managed,
      healthCheckPort: bot.healthCheckPort,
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
 * GET /api/bots/:id
 * Get a single bot by ID
 */
router.get('/:id', async (req: Request, res: Response) => {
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
 * POST /api/bots
 * Register a new bot
 */
router.post('/', async (req: Request, res: Response) => {
  try {
    const { name, apiUrl, apiKey } = req.body;

    if (!name || !apiUrl || !apiKey) {
      res.status(400).json({ error: 'Name, API URL, and API key are required' });
      return;
    }

    // Validate URL format
    try {
      new URL(apiUrl);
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
 * PUT /api/bots/:id
 * Update a bot registration
 */
router.put('/:id', async (req: Request, res: Response) => {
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
router.post('/:id/rotate-key', async (req: Request, res: Response) => {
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
router.delete('/:id', async (req: Request, res: Response) => {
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
router.post('/:id/test', async (req: Request, res: Response) => {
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
router.get('/:id/stats', async (req: Request, res: Response) => {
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
router.post('/:id/stats/refresh', async (req: Request, res: Response) => {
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

/**
 * POST /api/bots/test-connection
 * Test connection to a new bot URL (before registration)
 */
router.post('/test-connection', async (req: Request, res: Response) => {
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

// ==================== Managed Bot Lifecycle Routes ====================

/**
 * Middleware to validate managed bot
 */
async function requireManagedBot(req: Request, res: Response, next: any): Promise<void> {
  const info = await getManagedBotInfo(req.params.id);
  if (!info) {
    res.status(404).json({ error: 'Managed bot not found' });
    return;
  }
  next();
}

/**
 * POST /api/bots/:id/start
 */
router.post('/:id/start', requireManagedBot, async (req: Request, res: Response) => {
  try {
    await startBot(req.params.id);
    res.json({ success: true });
  } catch (error) {
    console.error('[Bots] Error starting bot:', error);
    res.status(500).json({ error: 'Failed to start bot' });
  }
});

/**
 * POST /api/bots/:id/stop
 */
router.post('/:id/stop', requireManagedBot, async (req: Request, res: Response) => {
  try {
    await stopBot(req.params.id);
    res.json({ success: true });
  } catch (error) {
    console.error('[Bots] Error stopping bot:', error);
    res.status(500).json({ error: 'Failed to stop bot' });
  }
});

/**
 * POST /api/bots/:id/restart
 */
router.post('/:id/restart', requireManagedBot, async (req: Request, res: Response) => {
  try {
    const botId = req.params.id;
    const bot = await getBotById(botId);

    await restartBot(botId);

    // Log bot restart to audit log
    if (bot) {
      await logAuditEvent({
        event: 'bot_restarted',
        resourceType: 'bot',
        resourceId: botId,
        severity: 'info',
        data: {
          lobbyName: bot.lobbyName,
          botName: bot.name,
        },
      });
    }

    res.json({ success: true });
  } catch (error) {
    console.error('[Bots] Error restarting bot:', error);
    res.status(500).json({ error: 'Failed to restart bot' });
  }
});

/**
 * GET /api/bots/:id/processes
 */
router.get('/:id/processes', requireManagedBot, async (req: Request, res: Response) => {
  try {
    const status = await getBotProcessStatus(req.params.id);
    res.json(status);
  } catch (error) {
    console.error('[Bots] Error getting processes:', error);
    res.status(500).json({ error: 'Failed to get process status' });
  }
});

/**
 * GET /api/bots/:id/logs
 */
router.get('/:id/logs', requireManagedBot, async (req: Request, res: Response) => {
  try {
    const logType = (req.query.type as string) || 'bot-out';
    const validTypes = ['bot-out', 'bot-error', 'worker-out', 'worker-error'];
    if (!validTypes.includes(logType)) {
      res.status(400).json({ error: `Invalid log type. Must be one of: ${validTypes.join(', ')}` });
      return;
    }

    const lines = parseInt(req.query.lines as string) || 200;
    const logs = await getBotLogs(req.params.id, logType as any, Math.min(lines, 1000));
    res.json({ logs, type: logType });
  } catch (error) {
    console.error('[Bots] Error getting logs:', error);
    res.status(500).json({ error: 'Failed to get logs' });
  }
});

/**
 * GET /api/bots/:id/env-config
 */
router.get('/:id/env-config', requireManagedBot, async (req: Request, res: Response) => {
  try {
    const envConfig = await getBotEnvConfig(req.params.id);
    res.json({ config: envConfig });
  } catch (error) {
    console.error('[Bots] Error getting env config:', error);
    res.status(500).json({ error: 'Failed to get configuration' });
  }
});

/**
 * PUT /api/bots/:id/env-config
 */
router.put('/:id/env-config', requireManagedBot, async (req: Request, res: Response) => {
  try {
    const { updates } = req.body;
    if (!updates || typeof updates !== 'object') {
      res.status(400).json({ error: 'Updates object is required' });
      return;
    }

    await updateBotEnvConfig(req.params.id, updates);
    res.json({ success: true });
  } catch (error) {
    console.error('[Bots] Error updating env config:', error);
    res.status(500).json({ error: 'Failed to update configuration' });
  }
});

/**
 * POST /api/bots/:id/run-migrations
 */
router.post('/:id/run-migrations', requireManagedBot, async (req: Request, res: Response) => {
  try {
    const output = await runBotMigrations(req.params.id);
    res.json({ success: true, output });
  } catch (error) {
    console.error('[Bots] Error running migrations:', error);
    res.status(500).json({ error: 'Failed to run migrations' });
  }
});

/**
 * DELETE /api/bots/:id/full-delete
 */
router.delete('/:id/full-delete', requireManagedBot, async (req: Request, res: Response) => {
  try {
    const { dropDatabase, removeFiles } = req.body || {};

    await deleteFullBot(req.params.id, { dropDatabase, removeFiles });
    res.json({ success: true });
  } catch (error) {
    console.error('[Bots] Error deleting bot:', error);
    res.status(500).json({ error: 'Failed to delete bot' });
  }
});

export default router;
