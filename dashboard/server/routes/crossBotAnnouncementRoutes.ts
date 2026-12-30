// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Cross-Bot Announcement Routes
 * Send announcements across multiple connected bots simultaneously
 */

import { Router, Request, Response } from 'express';
import axios from 'axios';
import { requireAuth } from '../middleware/auth.js';
import { requirePermission } from '../middleware/permissions.js';
import { getAllBots, getDecryptedApiKey } from '../services/botRegistry.js';
import { DashboardAdminModel } from '../db/models.js';

const router = Router();

router.use(requireAuth);
router.use(requirePermission('announcements.manage'));

interface PerBotAnnouncementResult {
  botId: string;
  botName: string;
  lobbyName: string | undefined;
  status: 'pending' | 'sending' | 'success' | 'failed';
  jobId?: string;
  error?: string;
}

/** Extract the most useful error message from an axios error */
function extractErrorMessage(err: any): string {
  if (err?.response?.data?.error) return err.response.data.error;
  if (err?.response?.data?.message) return err.response.data.message;
  if (err?.response?.status) return `HTTP ${err.response.status}: ${err.response.statusText || 'Unknown error'}`;
  if (err?.code === 'ECONNABORTED') return 'Request timed out';
  if (err?.code === 'ECONNREFUSED') return 'Connection refused';
  if (err?.message) return err.message;
  return 'Unknown error';
}

/**
 * POST /api/cross-bot-announcements/send
 * Send an announcement to selected bots
 * Streams per-bot status updates via SSE
 */
router.post('/send', async (req: Request, res: Response) => {
  try {
    const { message, botIds } = req.body;

    if (!message || !message.trim()) {
      return res.status(400).json({ error: 'Message is required' });
    }

    if (message.trim().length > 4000) {
      return res.status(400).json({ error: 'Message must be 4000 characters or less' });
    }

    if (!botIds || !Array.isArray(botIds) || botIds.length === 0) {
      return res.status(400).json({ error: 'At least one bot must be selected' });
    }

    const allBots = await getAllBots();
    let targetBots = allBots.filter(b => b.status === 'connected' && botIds.includes(b.id));

    // Filter to only bots the user has announcements.manage permission for
    const user = req.dashboardUser;
    if (user && !user.isSuperAdmin) {
      const admin = await DashboardAdminModel.findById(user.telegramId, { botPermissions: 1 }).lean();
      const allowedBotIds = new Set(
        (admin?.botPermissions || [])
          .filter((bp: any) => bp.permissions.includes('announcements.manage'))
          .map((bp: any) => bp.botId)
      );
      targetBots = targetBots.filter(b => allowedBotIds.has(b.id));
    }

    if (targetBots.length === 0) {
      return res.status(400).json({ error: 'No connected bots available for the selected IDs' });
    }

    // Set up SSE streaming for real-time status updates
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    const userTelegramId = req.dashboardUser?.telegramId;

    // Send initial status for all bots
    const results: PerBotAnnouncementResult[] = targetBots.map(bot => ({
      botId: bot.id,
      botName: bot.name,
      lobbyName: bot.lobbyName,
      status: 'pending' as const,
    }));

    res.write(`data: ${JSON.stringify({ type: 'init', results })}\n\n`);

    // Send to each bot sequentially so we can stream updates in order
    for (let i = 0; i < targetBots.length; i++) {
      const bot = targetBots[i];

      // Update status to sending
      results[i].status = 'sending';
      res.write(`data: ${JSON.stringify({ type: 'update', index: i, result: results[i] })}\n\n`);

      const apiKey = await getDecryptedApiKey(bot.id);
      if (!apiKey) {
        results[i].status = 'failed';
        results[i].error = 'Missing API key';
        res.write(`data: ${JSON.stringify({ type: 'update', index: i, result: results[i] })}\n\n`);
        continue;
      }

      try {
        const announceUrl = new URL('/api/system/announce', bot.apiUrl).toString();
        const response = await axios.post(
          announceUrl,
          { message: message.trim() },
          {
            headers: {
              'X-Dashboard-API-Key': apiKey,
              ...(userTelegramId ? { 'X-Dashboard-User-Id': String(userTelegramId) } : {}),
            },
            timeout: 15000,
          }
        );

        results[i].status = 'success';
        results[i].jobId = response.data.jobId;
      } catch (err: any) {
        results[i].status = 'failed';
        results[i].error = extractErrorMessage(err);
      }

      res.write(`data: ${JSON.stringify({ type: 'update', index: i, result: results[i] })}\n\n`);
    }

    // Send final complete event
    const succeeded = results.filter(r => r.status === 'success').length;
    res.write(`data: ${JSON.stringify({
      type: 'complete',
      results,
      summary: {
        total: results.length,
        succeeded,
        failed: results.length - succeeded,
      },
    })}\n\n`);

    res.end();
  } catch (error) {
    console.error('[CrossBotAnnouncements] Send error:', error);
    if (res.headersSent) {
      res.write(`data: ${JSON.stringify({ type: 'error', message: 'Failed to send announcements' })}\n\n`);
      res.end();
    } else {
      res.status(500).json({ error: 'Failed to send announcements' });
    }
  }
});

export default router;
