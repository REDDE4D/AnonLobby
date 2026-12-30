// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Public bot routes — no authentication required.
 *
 * These endpoints are called by bots themselves during self-registration,
 * not by the dashboard UI.
 */

import { Router, Request, Response } from 'express';
import { randomBytes } from 'crypto';
import {
  getBotByApiUrl,
  createBot,
  updateBot,
  getBotById,
} from '../../services/botRegistry.js';
import {
  validateInviteKey,
  markKeyUsed,
} from '../../services/inviteKeyService.js';

const router = Router();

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

export default router;
