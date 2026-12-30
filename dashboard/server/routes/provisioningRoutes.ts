// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Provisioning Routes
 * API endpoints for creating new bot instances via the dashboard
 */

import { Router, Request, Response } from 'express';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { csrfProtection } from '../middleware/csrf.js';
import { validateBotToken, validateChatId, validateAdminGroupAccess, createMissingTopics } from '../services/telegramValidationService.js';
import {
  provisionBot,
  getJob,
  getNextAvailablePort,
  suggestNamesFromLobby,
  isProvisioningLocked,
} from '../services/provisioningService.js';
import type { ProvisioningConfig } from '../services/provisioningService.js';
import { getDashboardIO } from '../socketServer.js';
import { createBotViaBotFather } from '../services/botFatherService.js';
import { consumeUsernameNumber } from '../services/botProfileService.js';

const router = Router();

// All routes require auth + CSRF + super-admin
router.use(requireAuth);
router.use(requireAdmin);
router.use(csrfProtection);

/**
 * POST /api/provisioning/validate-token
 * Validate a Telegram bot token
 */
router.post('/validate-token', async (req: Request, res: Response) => {
  try {
    const { botToken } = req.body;
    if (!botToken) {
      res.status(400).json({ valid: false, error: 'Bot token is required' });
      return;
    }

    const result = await validateBotToken(botToken);
    res.json(result);
  } catch (error) {
    console.error('[Provisioning] Error validating token:', error);
    res.status(500).json({ valid: false, error: 'Failed to validate token' });
  }
});

/**
 * POST /api/provisioning/validate-chat
 * Validate a Telegram chat ID
 */
router.post('/validate-chat', async (req: Request, res: Response) => {
  try {
    const { botToken, chatId } = req.body;
    if (!botToken || !chatId) {
      res.status(400).json({ valid: false, error: 'Bot token and chat ID are required' });
      return;
    }

    const result = await validateChatId(botToken, chatId);
    res.json(result);
  } catch (error) {
    console.error('[Provisioning] Error validating chat:', error);
    res.status(500).json({ valid: false, error: 'Failed to validate chat' });
  }
});

/**
 * POST /api/provisioning/validate-admin-group
 * Validate admin group access using a bot token (during provisioning only)
 * Super-admin only — bot token stays server-side after this call
 */
router.post('/validate-admin-group', async (req: Request, res: Response) => {
  try {
    const { botToken, chatId } = req.body;
    if (!botToken || !chatId) {
      res.status(400).json({ valid: false, error: 'Bot token and chat ID are required' });
      return;
    }

    const result = await validateAdminGroupAccess(botToken, chatId);
    res.json(result);
  } catch (error) {
    console.error('[Provisioning] Error validating admin group:', error);
    res.status(500).json({ valid: false, error: 'Failed to validate admin group' });
  }
});

/**
 * POST /api/provisioning/create-topics
 * Create forum topics using a bot token (during provisioning only)
 * Super-admin only — bot token stays server-side after this call
 */
router.post('/create-topics', async (req: Request, res: Response) => {
  try {
    const { botToken, chatId, topicsToCreate } = req.body;
    if (!botToken || !chatId || !Array.isArray(topicsToCreate)) {
      res.status(400).json({ success: false, error: 'Bot token, chat ID, and topics array are required' });
      return;
    }

    const topicIds = await createMissingTopics(botToken, chatId, topicsToCreate);
    res.json({ success: true, topicIds });
  } catch (error) {
    console.error('[Provisioning] Error creating topics:', error);
    res.status(500).json({ success: false, error: 'Failed to create topics' });
  }
});

/**
 * POST /api/provisioning/mint-token
 * Mint a fresh bot token by talking to @BotFather using a saved Telegram
 * user-account session. The frontend then passes the returned token to
 * /api/provisioning/deploy as if the operator had typed it themselves.
 */
router.post('/mint-token', async (req: Request, res: Response) => {
  try {
    const { telegramAccountId, botName, botUsername, commands, profileId } = req.body;
    if (!telegramAccountId || !botName || !botUsername) {
      res.status(400).json({
        error: 'telegramAccountId, botName and botUsername are required',
      });
      return;
    }
    if (!/^[A-Za-z0-9_]{5,32}$/.test(botUsername) || !/bot$/i.test(botUsername)) {
      res.status(400).json({
        error: 'botUsername must be 5-32 characters, alphanumeric/underscore, ending in "bot"',
      });
      return;
    }
    const telegramId = (req as any).dashboardUser?.telegramId;
    const result = await createBotViaBotFather({
      telegramAccountId,
      botName: String(botName).slice(0, 64),
      botUsername: String(botUsername),
      commands: Array.isArray(commands) ? commands : [],
      createdByTelegramId: telegramId || 0,
    });

    // If the bot was created from a profile with a numbered username pattern,
    // bump the counter so the next provision gets the next number.
    if (result.ok && typeof profileId === 'string' && profileId) {
      try {
        await consumeUsernameNumber(profileId, result.botUsername);
      } catch (err) {
        console.warn('[Provisioning] Failed to consume username number:', err);
      }
    }

    res.json(result);
  } catch (error: any) {
    console.error('[Provisioning] Error minting token:', error);
    res.status(500).json({ error: error.message || 'Failed to mint token' });
  }
});

/**
 * POST /api/provisioning/suggest-names
 * Auto-generate database name, user, queue prefix from lobby name
 */
router.post('/suggest-names', async (req: Request, res: Response) => {
  try {
    const { lobbyName } = req.body;
    if (!lobbyName) {
      res.status(400).json({ error: 'Lobby name is required' });
      return;
    }

    const suggestions = suggestNamesFromLobby(lobbyName);
    const nextPort = await getNextAvailablePort();

    res.json({
      ...suggestions,
      healthCheckPort: nextPort,
    });
  } catch (error) {
    console.error('[Provisioning] Error suggesting names:', error);
    res.status(500).json({ error: 'Failed to suggest names' });
  }
});

/**
 * POST /api/provisioning/deploy
 * Start bot provisioning
 */
router.post('/deploy', async (req: Request, res: Response) => {
  try {
    if (await isProvisioningLocked()) {
      res.status(409).json({ error: 'Another provisioning is already in progress' });
      return;
    }

    const provisioningConfig = req.body as ProvisioningConfig;

    // Validate required fields
    const requiredFields = ['botToken', 'lobbyName', 'dbName', 'dbUser', 'dbPassword', 'queuePrefix', 'healthCheckPort'];
    for (const field of requiredFields) {
      if (!(provisioningConfig as any)[field]) {
        res.status(400).json({ error: `${field} is required` });
        return;
      }
    }

    // Set Redis defaults from server config if not provided
    const { config: serverConfig } = await import('../config.js');
    if (!provisioningConfig.redisHost) provisioningConfig.redisHost = serverConfig.redisHost;
    if (!provisioningConfig.redisPort) provisioningConfig.redisPort = serverConfig.redisPort;
    if (provisioningConfig.redisPassword === undefined) provisioningConfig.redisPassword = serverConfig.redisPassword;
    if (provisioningConfig.redisDb === undefined) provisioningConfig.redisDb = serverConfig.redisDb;

    const io = getDashboardIO();

    const { botId, jobId } = await provisionBot(
      provisioningConfig,
      (callbackJobId, step, stepName, total) => {
        if (io) {
          io.to(`provisioning:${callbackJobId}`).emit('provisioning:progress', {
            jobId: callbackJobId,
            step,
            totalSteps: total,
            stepName,
            status: step === -1 ? 'rolling_back' : step === total ? 'completed' : 'running',
          });
        }
      }
    );

    res.status(202).json({ jobId, botId });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to start provisioning';
    console.error('[Provisioning] Error starting deploy:', error);
    res.status(500).json({ error: message });
  }
});

/**
 * GET /api/provisioning/jobs/:jobId
 * Get provisioning job status
 */
router.get('/jobs/:jobId', async (req: Request, res: Response) => {
  try {
    const job = await getJob(req.params.jobId);
    if (!job) {
      res.status(404).json({ error: 'Job not found' });
      return;
    }
    res.json(job);
  } catch (error) {
    console.error('[Provisioning] Error getting job:', error);
    res.status(500).json({ error: 'Failed to get job status' });
  }
});

export default router;
