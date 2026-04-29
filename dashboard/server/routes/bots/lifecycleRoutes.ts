/**
 * Managed bot lifecycle routes (start/stop/restart, logs, env-config, etc.).
 *
 * These routes only apply to "managed" bots — bots whose process lifecycle
 * is controlled by this dashboard. The requireManagedBot middleware validates
 * this before each handler.
 */

import { Router, Request, Response } from 'express';
import { requireAdmin } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/permissions.js';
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
  deactivateBot,
  activateBot,
  isBotDeactivated,
} from '../../services/lifecycleService.js';
import { getBotById } from '../../services/botRegistry.js';
import { logAuditEvent } from '../../services/auditLogService.js';
import { requireManagedBot } from './helpers.js';
import { revokeBotToken } from '../../services/botFatherService.js';
import { encryptToString } from '../../services/encryptionService.js';
import { BotModel } from '../../db/models.js';

const router = Router();

/**
 * POST /api/bots/:id/start
 */
router.post('/:id/start', requirePermission('system.manage'), requireManagedBot, async (req: Request, res: Response) => {
  try {
    const isDeactivated = await isBotDeactivated(req.params.id);
    if (isDeactivated) {
      res.status(400).json({ error: 'Bot is deactivated. Activate it before starting.' });
      return;
    }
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
router.post('/:id/stop', requirePermission('system.manage'), requireManagedBot, async (req: Request, res: Response) => {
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
router.post('/:id/restart', requirePermission('system.manage'), requireManagedBot, async (req: Request, res: Response) => {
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
 * POST /api/bots/:id/deactivate
 */
router.post('/:id/deactivate', requirePermission('system.manage'), requireManagedBot, async (req: Request, res: Response) => {
  try {
    const botId = req.params.id;
    const bot = await getBotById(botId);

    await deactivateBot(botId, req.dashboardUser?.telegramId);

    if (bot) {
      await logAuditEvent({
        event: 'bot.deactivated',
        resourceType: 'bot',
        resourceId: botId,
        userTelegramId: req.dashboardUser?.telegramId,
        severity: 'warning',
        data: {
          botName: bot.name,
          lobbyName: bot.lobbyName,
        },
      });
    }

    res.json({ success: true });
  } catch (error) {
    console.error('[Bots] Error deactivating bot:', error);
    res.status(500).json({ error: 'Failed to deactivate bot' });
  }
});

/**
 * POST /api/bots/:id/activate
 */
router.post('/:id/activate', requirePermission('system.manage'), requireManagedBot, async (req: Request, res: Response) => {
  try {
    const botId = req.params.id;
    const bot = await getBotById(botId);

    await activateBot(botId);

    if (bot) {
      await logAuditEvent({
        event: 'bot.activated',
        resourceType: 'bot',
        resourceId: botId,
        userTelegramId: req.dashboardUser?.telegramId,
        severity: 'info',
        data: {
          botName: bot.name,
          lobbyName: bot.lobbyName,
        },
      });
    }

    res.json({ success: true });
  } catch (error) {
    console.error('[Bots] Error activating bot:', error);
    res.status(500).json({ error: 'Failed to activate bot' });
  }
});

/**
 * GET /api/bots/:id/processes
 */
router.get('/:id/processes', requirePermission('system.manage'), requireManagedBot, async (req: Request, res: Response) => {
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
router.get('/:id/logs', requirePermission('system.manage'), requireManagedBot, async (req: Request, res: Response) => {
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
router.get('/:id/env-config', requirePermission('environment.manage'), requireManagedBot, async (req: Request, res: Response) => {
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
router.put('/:id/env-config', requirePermission('environment.manage'), requireManagedBot, async (req: Request, res: Response) => {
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
router.post('/:id/run-migrations', requirePermission('system.manage'), requireManagedBot, async (req: Request, res: Response) => {
  try {
    const output = await runBotMigrations(req.params.id);
    res.json({ success: true, output });
  } catch (error: any) {
    console.error('[Bots] Error running migrations:', error);
    // execSync errors include stdout/stderr from the failed command
    const output = error?.stderr?.toString() || error?.stdout?.toString() || error?.message || 'Unknown error';
    res.status(500).json({ error: `Migration failed: ${output}` });
  }
});

/**
 * POST /api/bots/:id/replace-token
 *
 * Use a saved Telegram user-account session to talk to @BotFather, revoke the
 * current token, persist the new one to the bot's .env + Mongo, and restart
 * the PM2 process so it picks up the change.
 *
 * Request body:
 *   { telegramAccountId: string, restart?: boolean (default true) }
 */
router.post(
  '/:id/replace-token',
  requireAdmin,
  requireManagedBot,
  async (req: Request, res: Response) => {
    try {
      const botId = req.params.id;
      const { telegramAccountId, restart = true } = req.body || {};
      if (!telegramAccountId || typeof telegramAccountId !== 'string') {
        res.status(400).json({ error: 'telegramAccountId is required' });
        return;
      }

      const bot = await getBotById(botId);
      if (!bot) {
        res.status(404).json({ error: 'Bot not found' });
        return;
      }
      const username = bot.telegramBotUsername;
      if (!username) {
        res.status(400).json({
          error: 'Bot has no telegramBotUsername on record. Set it before replacing the token.',
        });
        return;
      }

      const result = await revokeBotToken({
        telegramAccountId,
        botUsername: username,
      });

      if (!result.ok) {
        res.status(502).json({
          error: result.message,
          code: result.error,
        });
        return;
      }

      // Persist: .env file (BOT_TOKEN) + Mongo botTokenEncrypted
      await updateBotEnvConfig(botId, { BOT_TOKEN: result.token });
      await BotModel.updateOne(
        { _id: botId },
        {
          $set: {
            botTokenEncrypted: encryptToString(result.token),
            updatedAt: Math.floor(Date.now() / 1000),
          },
        },
      );

      if (restart) {
        await restartBot(botId);
      }

      await logAuditEvent({
        event: 'bot.token_replaced',
        resourceType: 'bot',
        resourceId: botId,
        userTelegramId: req.dashboardUser?.telegramId,
        severity: 'warning',
        data: {
          botName: bot.name,
          telegramAccountId,
          restarted: !!restart,
        },
      });

      res.json({ success: true, restarted: !!restart });
    } catch (error: any) {
      console.error('[Bots] Error replacing token:', error);
      res.status(500).json({ error: error.message || 'Failed to replace token' });
    }
  },
);

/**
 * DELETE /api/bots/:id/full-delete
 */
router.delete('/:id/full-delete', requireAdmin, requireManagedBot, async (req: Request, res: Response) => {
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
