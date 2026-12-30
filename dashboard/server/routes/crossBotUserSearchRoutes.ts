// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Cross-Bot User Search Routes
 * Search for users across all connected bots
 */

import { Router, Request, Response } from 'express';
import axios from 'axios';
import { requireAuth } from '../middleware/auth.js';
import { requirePermission } from '../middleware/permissions.js';
import { getAllBots, getDecryptedApiKey } from '../services/botRegistry.js';
import { DashboardAdminModel } from '../db/models.js';

const router = Router();

router.use(requireAuth);
router.use(requirePermission('users.view'));

interface UserResult {
  id: number;
  telegramId: number;
  username: string | null;
  firstName: string | null;
  lastName: string | null;
  alias: string;
  role: string;
  reputation: number;
  isBanned: boolean;
  isWhitelisted: boolean;
  lastActiveAt: string | null;
  joinedAt: string | null;
}

interface PerBotSearchResult {
  botId: string;
  botName: string;
  lobbyName: string | undefined;
  users: UserResult[];
  archivedCount: number;
  error?: string;
}

/**
 * GET /api/cross-bot-users/search?q=...&limit=...
 * Search users across all connected bots the user has access to
 */
router.get('/search', async (req: Request, res: Response) => {
  try {
    const search = (req.query.q as string || '').trim();
    if (!search || search.length < 2) {
      res.status(400).json({ error: 'Search query must be at least 2 characters' });
      return;
    }

    const limit = Math.min(parseInt(req.query.limit as string) || 20, 50);

    const allBots = await getAllBots();
    let connectedBots = allBots.filter(b => b.status === 'connected');

    // Filter to only bots the user has users.view permission for
    const user = req.dashboardUser;
    if (user && !user.isSuperAdmin) {
      const admin = await DashboardAdminModel.findById(user.telegramId, { botPermissions: 1 }).lean();
      const allowedBotIds = new Set(
        (admin?.botPermissions || [])
          .filter(bp => bp.permissions.includes('users.view'))
          .map(bp => bp.botId)
      );
      connectedBots = connectedBots.filter(b => allowedBotIds.has(b.id));
    }

    const results = await Promise.allSettled(
      connectedBots.map(async (bot): Promise<PerBotSearchResult> => {
        const apiKey = await getDecryptedApiKey(bot.id);
        if (!apiKey) {
          return {
            botId: bot.id,
            botName: bot.name,
            lobbyName: bot.lobbyName,
            users: [],
            archivedCount: 0,
            error: 'Missing API key',
          };
        }

        const searchUrl = new URL('/api/users/search-all', bot.apiUrl).toString();
        const response = await axios.get(searchUrl, {
          headers: { 'X-Dashboard-API-Key': apiKey },
          params: { search, limit },
          timeout: 10000,
        });

        return {
          botId: bot.id,
          botName: bot.name,
          lobbyName: bot.lobbyName,
          users: response.data.active || [],
          archivedCount: (response.data.archived || []).length,
        };
      })
    );

    const perBot: PerBotSearchResult[] = results.map((result, index) => {
      if (result.status === 'fulfilled') {
        return result.value;
      }
      const bot = connectedBots[index];
      return {
        botId: bot.id,
        botName: bot.name,
        lobbyName: bot.lobbyName,
        users: [],
        archivedCount: 0,
        error: result.reason?.message || 'Failed to search',
      };
    });

    // Build a telegram ID → bots map for users found in multiple bots
    const telegramIdBots = new Map<number, { botId: string; botName: string; lobbyName?: string }[]>();
    for (const bot of perBot) {
      for (const user of bot.users) {
        const existing = telegramIdBots.get(user.telegramId) || [];
        existing.push({ botId: bot.botId, botName: bot.botName, lobbyName: bot.lobbyName });
        telegramIdBots.set(user.telegramId, existing);
      }
    }

    // Deduplicate: one entry per unique telegramId with all bots listed
    const uniqueUsers: (UserResult & { bots: { botId: string; botName: string; lobbyName?: string }[] })[] = [];
    const seen = new Set<number>();
    for (const bot of perBot) {
      for (const user of bot.users) {
        if (!seen.has(user.telegramId)) {
          seen.add(user.telegramId);
          uniqueUsers.push({
            ...user,
            bots: telegramIdBots.get(user.telegramId) || [],
          });
        }
      }
    }

    // Sort: users in more bots first, then by alias
    uniqueUsers.sort((a, b) => {
      if (b.bots.length !== a.bots.length) return b.bots.length - a.bots.length;
      return (a.alias || '').localeCompare(b.alias || '');
    });

    res.json({
      users: uniqueUsers,
      perBot: perBot.map(b => ({
        botId: b.botId,
        botName: b.botName,
        lobbyName: b.lobbyName,
        resultCount: b.users.length,
        archivedCount: b.archivedCount,
        error: b.error,
      })),
      totalResults: uniqueUsers.length,
      botsSearched: connectedBots.length,
    });
  } catch (error) {
    console.error('[CrossBotUserSearch] Error:', error);
    res.status(500).json({ error: 'Failed to search users across bots' });
  }
});

export default router;
