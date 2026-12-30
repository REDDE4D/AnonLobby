// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Telegram Routes
 * API endpoints for Telegram bot validation and forum topic management
 */

import { Router, Request, Response } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { requirePermission } from '../middleware/permissions.js';
import { csrfProtection } from '../middleware/csrf.js';
import {
  validateAdminGroupAccess,
  createMissingTopics,
} from '../services/telegramValidationService.js';
import { getBotTokenById } from '../services/botTokenResolver.js';

const router = Router();

// All routes require auth + CSRF + topics.manage permission
router.use(requireAuth);
router.use(requirePermission('topics.manage'));
router.use(csrfProtection);

/**
 * POST /api/telegram/validate-admin-group
 * Validate admin group access and detect forum topics
 */
router.post('/validate-admin-group', async (req: Request, res: Response) => {
  try {
    const { chatId, botId } = req.body;

    if (!botId || !chatId) {
      res.status(400).json({ valid: false, error: 'Bot ID and chat ID are required' });
      return;
    }

    // Always resolve token server-side — never accept tokens from the client
    const token = await getBotTokenById(botId);
    if (!token) {
      res.status(404).json({ valid: false, error: 'Bot not found or token not available' });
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
    const { chatId, topicsToCreate, botId } = req.body;

    if (!botId || !chatId || !Array.isArray(topicsToCreate)) {
      res.status(400).json({ success: false, error: 'Bot ID, chat ID, and topics array are required' });
      return;
    }

    // Always resolve token server-side — never accept tokens from the client
    const token = await getBotTokenById(botId);
    if (!token) {
      res.status(404).json({ success: false, error: 'Bot not found or token not available' });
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
