// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Crosspost Prevention Routes
 * Serves two audiences:
 * 1. Bot-facing endpoints (check, get settings) - API key auth via headers
 * 2. Dashboard admin endpoints (update settings, view log) - session auth
 */

import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import { requireAuth } from '../middleware/auth.js';
import { requirePermission } from '../middleware/permissions.js';
import { csrfProtection } from '../middleware/csrf.js';
import { getDecryptedApiKey } from '../services/botRegistry.js';
import { BotModel, MediaRegistryEntryModel, CrosspostEventModel } from '../db/models.js';
import { enforceCrosspostBlock } from '../services/crosspostEnforcementService.js';

const router = Router();

// ============================================================================
// Bot-facing authentication helper
// ============================================================================

interface BotAuthResult {
  authenticated: boolean;
  botId?: string;
}

/**
 * Authenticate a bot request using X-Bot-API-Key and X-Bot-Id headers.
 * Uses timing-safe comparison to prevent timing attacks.
 */
async function authenticateBot(req: Request): Promise<BotAuthResult> {
  const apiKey = req.headers['x-bot-api-key'] as string | undefined;
  const botId = req.headers['x-bot-id'] as string | undefined;

  if (!apiKey || !botId) {
    return { authenticated: false };
  }

  const storedKey = await getDecryptedApiKey(botId);
  if (!storedKey) {
    return { authenticated: false };
  }

  // Timing-safe comparison using HMAC to normalize buffer lengths
  // (prevents length oracle from direct Buffer comparison)
  const suppliedHash = crypto.createHmac('sha256', 'crosspost-auth').update(apiKey).digest();
  const storedHash = crypto.createHmac('sha256', 'crosspost-auth').update(storedKey).digest();

  if (!crypto.timingSafeEqual(suppliedHash, storedHash)) {
    return { authenticated: false };
  }

  return { authenticated: true, botId };
}

// ============================================================================
// Bot-facing endpoints (API key auth)
// ============================================================================

/**
 * POST /api/crosspost/check
 * Called by bot relay workers to check if media was already posted to another bot.
 *
 * If no match: upserts a media registry record and returns { safe: true }.
 * If match found: returns { safe: false, matched_bots } and fires enforcement async.
 */
router.post('/check', async (req: Request, res: Response) => {
  try {
    const auth = await authenticateBot(req);
    if (!auth.authenticated || !auth.botId) {
      return res.status(401).json({ error: 'Authentication failed' });
    }

    const { file_unique_id, sender_telegram_id, message_type } = req.body;

    if (!file_unique_id || typeof file_unique_id !== 'string') {
      return res.status(400).json({ error: 'file_unique_id is required' });
    }
    if (!sender_telegram_id || typeof sender_telegram_id !== 'number') {
      return res.status(400).json({ error: 'sender_telegram_id must be a number' });
    }
    if (!message_type || typeof message_type !== 'string') {
      return res.status(400).json({ error: 'message_type is required' });
    }

    const botId = auth.botId;

    // Look up bot's crosspost time window setting (default 300 seconds)
    const botDoc = await BotModel.findById(botId, { crosspostSettings: 1 }).lean();
    const timeWindowSeconds = botDoc?.crosspostSettings?.timeWindowSeconds ?? 300;

    // Query for existing entries from OTHER bots within the time window
    const cutoff = new Date(Date.now() - timeWindowSeconds * 1000);
    const matches = await MediaRegistryEntryModel.find({
      file_unique_id,
      bot_id: { $ne: botId },
      reported_at: { $gte: cutoff },
    }).lean();

    if (matches.length === 0) {
      // No match - upsert our record atomically
      await MediaRegistryEntryModel.findOneAndUpdate(
        { file_unique_id, bot_id: botId },
        {
          $set: {
            sender_telegram_id,
            message_type,
            reported_at: new Date(),
          },
        },
        { upsert: true }
      );

      return res.json({ safe: true });
    }

    // Match found - also upsert this bot's record for complete audit trail
    MediaRegistryEntryModel.findOneAndUpdate(
      { file_unique_id, bot_id: botId },
      { $set: { sender_telegram_id, message_type, reported_at: new Date() } },
      { upsert: true }
    ).catch(() => {}); // fire-and-forget

    // Resolve bot names for the response
    const matchedBotIds = matches.map(m => m.bot_id);
    const matchedBotDocs = await BotModel.find(
      { _id: { $in: matchedBotIds } },
      { _id: 1, name: 1 }
    ).lean();
    const botNameMap = new Map(matchedBotDocs.map(b => [b._id, b.name]));

    const matched_bots = matches.map(m => ({
      bot_id: m.bot_id,
      sender_telegram_id: m.sender_telegram_id,
      bot_name: botNameMap.get(m.bot_id) || m.bot_id,
    }));

    // Send response immediately
    res.json({ safe: false, matched_bots });

    // Fire-and-forget enforcement (non-blocking)
    enforceCrosspostBlock(file_unique_id, matches, botId, sender_telegram_id).catch(err => {
      console.error('[CrosspostRoutes] Enforcement error (fire-and-forget):', err);
    });
  } catch (error) {
    console.error('[CrosspostRoutes] Check error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/crosspost/settings/:botId
 * Called by a bot to fetch its own crosspost settings.
 * Bot can only fetch its own settings (URL botId must match authenticated botId).
 */
router.get('/settings/:botId', async (req: Request, res: Response) => {
  try {
    const auth = await authenticateBot(req);
    if (!auth.authenticated || !auth.botId) {
      return res.status(401).json({ error: 'Authentication failed' });
    }

    // Bot can only read its own settings
    if (req.params.botId !== auth.botId) {
      return res.status(403).json({ error: 'Cannot access settings for another bot' });
    }

    const botDoc = await BotModel.findById(auth.botId, { crosspostSettings: 1 }).lean();
    if (!botDoc) {
      return res.status(404).json({ error: 'Bot not found' });
    }

    // Return settings with defaults for missing fields
    const s = botDoc.crosspostSettings;
    res.json({
      enabled: s?.enabled ?? false,
      timeWindowSeconds: s?.timeWindowSeconds ?? 300,
      action: s?.action ?? 'block_and_ban',
      failMode: s?.failMode ?? 'open',
      checkedTypes: s?.checkedTypes ?? ['photo', 'video', 'document', 'animation'],
    });
  } catch (error) {
    console.error('[CrosspostRoutes] Get settings error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ============================================================================
// Admin-facing endpoints (session auth)
// ============================================================================

/**
 * PUT /api/crosspost/settings/:botId
 * Update crosspost settings for a bot (admin dashboard).
 */
router.put('/settings/:botId', requireAuth, csrfProtection, requirePermission('crosspost.manage'), async (req: Request, res: Response) => {
  try {
    const { botId } = req.params;

    const botDoc = await BotModel.findById(botId).lean();
    if (!botDoc) {
      return res.status(404).json({ error: 'Bot not found' });
    }

    // Validate incoming fields
    const update: Record<string, any> = {};
    const body = req.body;

    if (body.enabled !== undefined) {
      if (typeof body.enabled !== 'boolean') {
        return res.status(400).json({ error: 'enabled must be a boolean' });
      }
      update['crosspostSettings.enabled'] = body.enabled;
    }

    if (body.timeWindowSeconds !== undefined) {
      if (typeof body.timeWindowSeconds !== 'number' || body.timeWindowSeconds < 1 || body.timeWindowSeconds > 86400) {
        return res.status(400).json({ error: 'timeWindowSeconds must be a number between 1 and 86400' });
      }
      update['crosspostSettings.timeWindowSeconds'] = body.timeWindowSeconds;
    }

    if (body.action !== undefined) {
      const validActions = ['block_and_ban', 'block_only', 'alert_only'];
      if (!validActions.includes(body.action)) {
        return res.status(400).json({ error: `action must be one of: ${validActions.join(', ')}` });
      }
      update['crosspostSettings.action'] = body.action;
    }

    if (body.failMode !== undefined) {
      const validFailModes = ['open', 'closed'];
      if (!validFailModes.includes(body.failMode)) {
        return res.status(400).json({ error: `failMode must be one of: ${validFailModes.join(', ')}` });
      }
      update['crosspostSettings.failMode'] = body.failMode;
    }

    if (body.checkedTypes !== undefined) {
      if (!Array.isArray(body.checkedTypes) || !body.checkedTypes.every((t: any) => typeof t === 'string')) {
        return res.status(400).json({ error: 'checkedTypes must be an array of strings' });
      }
      update['crosspostSettings.checkedTypes'] = body.checkedTypes;
    }

    if (Object.keys(update).length === 0) {
      return res.status(400).json({ error: 'No valid fields to update' });
    }

    // Ensure crosspostSettings sub-document exists before applying dot-notation updates
    // If the bot has no crosspostSettings at all, initialize with defaults first
    if (!botDoc.crosspostSettings) {
      await BotModel.updateOne({ _id: botId }, {
        $set: {
          crosspostSettings: {
            enabled: false,
            timeWindowSeconds: 300,
            action: 'block_and_ban',
            failMode: 'open',
            checkedTypes: ['photo', 'video', 'document', 'animation'],
          },
        },
      });
    }

    await BotModel.updateOne({ _id: botId }, { $set: update });

    // Return the updated settings
    const updatedBot = await BotModel.findById(botId, { crosspostSettings: 1 }).lean();
    const settings = updatedBot?.crosspostSettings;

    res.json({
      enabled: settings?.enabled ?? false,
      timeWindowSeconds: settings?.timeWindowSeconds ?? 300,
      action: settings?.action ?? 'block_and_ban',
      failMode: settings?.failMode ?? 'open',
      checkedTypes: settings?.checkedTypes ?? ['photo', 'video', 'document', 'animation'],
    });
  } catch (error) {
    console.error('[CrosspostRoutes] Update settings error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

/**
 * GET /api/crosspost/log
 * Get recent crosspost events (admin dashboard).
 * Query params: limit (default 50), offset (default 0), botId (optional filter)
 */
router.get('/log', requireAuth, requirePermission('crosspost.manage'), async (req: Request, res: Response) => {
  try {
    const limit = Math.min(Math.max(parseInt(req.query.limit as string) || 50, 1), 200);
    const offset = Math.max(parseInt(req.query.offset as string) || 0, 0);
    const botId = req.query.botId as string | undefined;

    const filter: Record<string, any> = {};
    if (botId) {
      filter['bots_involved.bot_id'] = botId;
    }

    const [events, total] = await Promise.all([
      CrosspostEventModel
        .find(filter)
        .sort({ detected_at: -1 })
        .skip(offset)
        .limit(limit)
        .lean(),
      CrosspostEventModel.countDocuments(filter),
    ]);

    res.json({ events, total, limit, offset });
  } catch (error) {
    console.error('[CrosspostRoutes] Log error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
