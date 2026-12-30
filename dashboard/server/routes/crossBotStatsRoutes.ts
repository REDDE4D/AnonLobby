// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Cross-Bot Stats Routes
 * Aggregated statistics across all connected bots
 */

import { Router, Request, Response } from 'express';
import axios from 'axios';
import { requireAuth } from '../middleware/auth.js';
import { requirePermission } from '../middleware/permissions.js';
import { getAllBots, getDecryptedApiKey } from '../services/botRegistry.js';
import { DashboardAdminModel } from '../db/models.js';

const router = Router();

router.use(requireAuth);
router.use(requirePermission('stats.view'));

interface BotOverviewStats {
  users: { total: number; active: number; banned: number };
  media: { today: number; thisWeek: number };
}

interface PerBotResult {
  botId: string;
  botName: string;
  lobbyName: string | undefined;
  status: string;
  stats: BotOverviewStats | null;
  error?: string;
}

/**
 * GET /api/cross-bot-stats
 * Fetch and aggregate stats from all registered bots
 */
router.get('/', async (_req: Request, res: Response) => {
  try {
    const allBots = await getAllBots();
    let connectedBots = allBots.filter(b => b.status === 'connected');

    // Filter to only bots the user has stats.view permission for
    const user = _req.dashboardUser;
    if (user && !user.isSuperAdmin) {
      const admin = await DashboardAdminModel.findById(user.telegramId, { botPermissions: 1 }).lean();
      const allowedBotIds = new Set(
        (admin?.botPermissions || [])
          .filter(bp => bp.permissions.includes('stats.view'))
          .map(bp => bp.botId)
      );
      connectedBots = connectedBots.filter(b => allowedBotIds.has(b.id));
    }

    const results = await Promise.allSettled(
      connectedBots.map(async (bot): Promise<PerBotResult> => {
        const apiKey = await getDecryptedApiKey(bot.id);
        if (!apiKey) {
          return {
            botId: bot.id,
            botName: bot.name,
            lobbyName: bot.lobbyName,
            status: bot.status,
            stats: null,
            error: 'Missing API key',
          };
        }

        const statsUrl = new URL('/api/stats/overview', bot.apiUrl).toString();
        const response = await axios.get(statsUrl, {
          headers: { 'X-Dashboard-API-Key': apiKey },
          timeout: 10000,
        });

        return {
          botId: bot.id,
          botName: bot.name,
          lobbyName: bot.lobbyName,
          status: bot.status,
          stats: response.data,
        };
      })
    );

    // Collect results
    const perBot: PerBotResult[] = results.map((result, index) => {
      if (result.status === 'fulfilled') {
        return result.value;
      }
      const bot = connectedBots[index];
      return {
        botId: bot.id,
        botName: bot.name,
        lobbyName: bot.lobbyName,
        status: bot.status,
        stats: null,
        error: result.reason?.message || 'Failed to fetch',
      };
    });

    // Aggregate totals
    const totals = {
      totalUsers: 0,
      activeUsers: 0,
      bannedUsers: 0,
      mediaToday: 0,
      mediaThisWeek: 0,
    };

    for (const bot of perBot) {
      if (bot.stats) {
        totals.totalUsers += bot.stats.users?.total || 0;
        totals.activeUsers += bot.stats.users?.active || 0;
        totals.bannedUsers += bot.stats.users?.banned || 0;
        totals.mediaToday += bot.stats.media?.today || 0;
        totals.mediaThisWeek += bot.stats.media?.thisWeek || 0;
      }
    }

    res.json({
      perBot,
      totals,
      botsConnected: connectedBots.length,
      botsTotal: allBots.length,
    });
  } catch (error) {
    console.error('[CrossBotStats] Error:', error);
    res.status(500).json({ error: 'Failed to aggregate cross-bot stats' });
  }
});

export default router;
