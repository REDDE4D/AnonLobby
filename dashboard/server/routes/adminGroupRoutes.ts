// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Admin Group Routes
 * Validate + atomically apply admin_group_chat_id and forum topic IDs
 * via the bot's settings batch endpoint.
 */

import { Router, Request, Response } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { requirePermission } from '../middleware/permissions.js';
import { csrfProtection } from '../middleware/csrf.js';
import { getBotTokenById } from '../services/botTokenResolver.js';
import { validateAdminGroupAccess } from '../services/telegramValidationService.js';
import { getDecryptedApiKey } from '../services/botRegistry.js';
import { BotModel } from '../db/models.js';

const router = Router();

router.use(requireAuth);
router.use(requirePermission('topics.manage'));
router.use(csrfProtection);

interface ApplyBody {
  botId: string;
  chatId: string;
  topicIds?: {
    approval?: string;
    auditLog?: string;
    botLog?: string;
    flag?: string;
  };
}

export async function handleAdminGroupApply(req: Request, res: Response): Promise<void> {
  try {
    const { botId, chatId, topicIds = {} } = req.body as ApplyBody;

    if (!botId || !chatId) {
      res.status(400).json({ ok: false, error: 'botId and chatId are required' });
      return;
    }

    // 1. Resolve token (server-side only — never trust client)
    const token = await getBotTokenById(botId);
    if (!token) {
      res.status(404).json({ ok: false, error: 'Bot not found or token not available' });
      return;
    }

    // 2. Re-validate the chat with Telegram (catches races between user click and save)
    const validation = await validateAdminGroupAccess(token, chatId);
    if (!validation.valid) {
      res.status(400).json({ ok: false, error: validation.error || 'Validation failed' });
      return;
    }

    // 3. Build the updates list (only include topic IDs that were provided)
    const updates: Array<{ key: string; value: string }> = [
      { key: 'admin_group_chat_id', value: chatId },
    ];
    if (topicIds.approval !== undefined) updates.push({ key: 'approval_topic_id', value: topicIds.approval });
    if (topicIds.auditLog !== undefined) updates.push({ key: 'audit_log_topic_id', value: topicIds.auditLog });
    if (topicIds.botLog !== undefined) updates.push({ key: 'bot_log_topic_id', value: topicIds.botLog });
    if (topicIds.flag !== undefined) updates.push({ key: 'flag_topic_id', value: topicIds.flag });

    // 4. Resolve bot's apiUrl + dashboard API key
    const bot = await BotModel.findById(botId).select('apiUrl').lean();
    if (!bot?.apiUrl) {
      res.status(404).json({ ok: false, error: 'Bot apiUrl not configured' });
      return;
    }
    const apiKey = await getDecryptedApiKey(botId);
    if (!apiKey) {
      res.status(404).json({ ok: false, error: 'Bot API key not available' });
      return;
    }

    // 5. POST to bot's batch endpoint
    const botResponse = await fetch(`${bot.apiUrl}/api/settings/batch`, {
      method: 'PUT',
      headers: {
        'X-Dashboard-API-Key': apiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ updates }),
    });

    if (!botResponse.ok) {
      const errBody: any = await botResponse.json().catch(() => ({}));
      res.status(502).json({
        ok: false,
        error: errBody?.error || `Bot returned ${botResponse.status}`,
      });
      return;
    }

    const data = await botResponse.json() as any;
    res.json({ ok: true, applied: data.updated });
  } catch (error) {
    console.error('[AdminGroup] apply error:', error);
    res.status(500).json({ ok: false, error: 'Failed to apply admin group changes' });
  }
}

router.post('/apply', handleAdminGroupApply);

export default router;
