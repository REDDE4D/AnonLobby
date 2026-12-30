// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * WebSocket key lookup route.
 *
 * GET endpoint — auth required, no CSRF (GET is idempotent and the key
 * retrieval is already gated behind session auth + bot permissions).
 */

import { Router, Request, Response } from 'express';

const router = Router();

/**
 * GET /api/bots/current/ws-key
 * Get the decrypted API key for the currently selected bot (for WebSocket auth)
 */
router.get('/current/ws-key', async (req: Request, res: Response) => {
  try {
    const botId = req.headers['x-bot-id'] as string;
    if (!botId) {
      res.status(400).json({ error: 'X-Bot-Id header required' });
      return;
    }

    const { BotModel } = await import('../../db/models.js');
    const bot = await BotModel.findById(botId, { apiKey: 1, apiKeyEncrypted: 1 }).lean();
    if (!bot) {
      res.status(404).json({ error: 'Bot not found' });
      return;
    }

    // Decrypt API key if encrypted
    let apiKey = bot.apiKey;
    if (bot.apiKeyEncrypted) {
      const { decryptFromString } = await import('../../services/encryptionService.js');
      apiKey = decryptFromString(apiKey);
    }

    res.json({ apiKey });
  } catch (error) {
    console.error('[Bots] ws-key error:', error);
    res.status(500).json({ error: 'Failed to get WebSocket key' });
  }
});

export default router;
