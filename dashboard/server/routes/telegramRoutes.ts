/**
 * Telegram Routes
 * API endpoints for Telegram bot validation and forum topic management
 */

import { Router, Request, Response } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { csrfProtection } from '../middleware/csrf.js';
import {
  validateAdminGroupAccess,
  createMissingTopics,
} from '../services/telegramValidationService.js';

const router = Router();

// All routes require auth + CSRF
router.use(requireAuth);
router.use(csrfProtection);

/**
 * POST /api/telegram/validate-admin-group
 * Validate admin group access and detect forum topics
 */
router.post('/validate-admin-group', async (req: Request, res: Response) => {
  try {
    const { botToken, chatId, botId } = req.body;

    // If botId is provided, retrieve token from database
    let token = botToken;
    if (botId && !token) {
      const { getBotById } = await import('../services/botRegistry.js');
      const bot = await getBotById(botId);
      if (!bot) {
        res.status(404).json({ valid: false, error: 'Bot not found' });
        return;
      }
      token = (bot as any).bot_token;
    }

    if (!token || !chatId) {
      res.status(400).json({ valid: false, error: 'Bot token and chat ID are required' });
      return;
    }

    const result = await validateAdminGroupAccess(token, chatId);
    res.json(result);
  } catch (error) {
    console.error('[Telegram] Error validating admin group:', error);
    res.status(500).json({ valid: false, error: 'Failed to validate admin group' });
  }
});

/**
 * POST /api/telegram/create-topics
 * Create missing forum topics
 */
router.post('/create-topics', async (req: Request, res: Response) => {
  try {
    const { botToken, chatId, topicsToCreate, botId } = req.body;

    // If botId is provided, retrieve token from database
    let token = botToken;
    if (botId && !token) {
      const { getBotById } = await import('../services/botRegistry.js');
      const bot = await getBotById(botId);
      if (!bot) {
        res.status(404).json({ success: false, error: 'Bot not found' });
        return;
      }
      token = (bot as any).bot_token;
    }

    if (!token || !chatId || !Array.isArray(topicsToCreate)) {
      res.status(400).json({ success: false, error: 'Bot token, chat ID, and topics array are required' });
      return;
    }

    const topicIds = await createMissingTopics(token, chatId, topicsToCreate);

    res.json({ success: true, topicIds });
  } catch (error) {
    console.error('[Telegram] Error creating topics:', error);
    res.status(500).json({ success: false, error: 'Failed to create topics' });
  }
});

export default router;
