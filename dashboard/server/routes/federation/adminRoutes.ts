// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Admin-facing federation routes.
 *
 * All routes require dashboard session auth + super-admin. The middleware
 * is applied at the index.ts mount point, so these handlers assume the
 * request is already authenticated and authorized.
 */

import { Router, Request, Response } from 'express';
import { BotModel, FederationUserAssignmentModel } from '../../db/models.js';
import { getDecryptedApiKey } from '../../services/botRegistry.js';
import {
  createFederationGroup,
  getFederationGroup,
  getAllFederationGroups,
  updateFederationGroup,
  deleteFederationGroup,
  addBotToFederation,
  removeBotFromFederation,
} from '../../services/federationService.js';
import { logAuditEvent } from '../../services/auditLogService.js';
import { fetchLiveUserCounts } from './helpers.js';

const router = Router();

/**
 * GET /api/federation
 * List all federation groups with enriched bot info
 */
router.get('/', async (_req: Request, res: Response) => {
  try {
    const groups = await getAllFederationGroups();

    const allBotIds = [...new Set(groups.flatMap(g => g.botIds))];
    const bots = await BotModel.find({ _id: { $in: allBotIds } })
      .select('_id name telegramBotUsername lobbyName status')
      .lean();
    const botMap = new Map(bots.map(b => [b._id, b]));

    const enriched = groups.map(group => ({
      ...group,
      bots: group.botIds.map(id => botMap.get(id) || { _id: id, name: 'Unknown', status: 'unknown' }),
    }));

    res.json(enriched);
  } catch (err: any) {
    console.error('[Federation] Failed to list groups:', err.message);
    res.status(500).json({ error: 'Failed to list federation groups' });
  }
});

/**
 * POST /api/federation
 * Create a new federation group
 */
router.post('/', async (req: Request, res: Response) => {
  try {
    const { name, botIds, settings, adminGroupChatId } = req.body;

    if (!name || typeof name !== 'string') {
      return res.status(400).json({ error: 'Name is required' });
    }
    if (!Array.isArray(botIds) || botIds.length < 1) {
      return res.status(400).json({ error: 'At least 1 bot ID is required' });
    }

    const userTelegramId = (req as any).dashboardUser?.telegramId;
    const group = await createFederationGroup(name, botIds, settings || {}, adminGroupChatId, userTelegramId);

    res.status(201).json(group);
  } catch (err: any) {
    console.error('[Federation] Failed to create group:', err.message);
    if (err.message.includes('not found') || err.message.includes('already in federation')) {
      return res.status(400).json({ error: err.message });
    }
    res.status(500).json({ error: 'Failed to create federation group' });
  }
});

/**
 * GET /api/federation/:id
 * Get a federation group with enriched bot info and user distribution
 */
router.get('/:id', async (req: Request, res: Response) => {
  try {
    const group = await getFederationGroup(req.params.id);
    if (!group) {
      return res.status(404).json({ error: 'Federation group not found' });
    }

    const bots = await BotModel.find({ _id: { $in: group.botIds } })
      .select('_id name telegramBotUsername lobbyName status version')
      .lean();
    const botMap = new Map(bots.map(b => [b._id, b]));

    const userCounts = await fetchLiveUserCounts(group.botIds);

    const enriched = {
      ...group,
      bots: group.botIds.map(id => ({
        ...botMap.get(id) || { _id: id, name: 'Unknown', status: 'unknown' },
        userCount: userCounts[id] || 0,
      })),
      totalUsers: Object.values(userCounts).reduce((sum, c) => sum + c, 0),
    };

    res.json(enriched);
  } catch (err: any) {
    console.error('[Federation] Failed to get group:', err.message);
    res.status(500).json({ error: 'Failed to get federation group' });
  }
});

/**
 * PUT /api/federation/:id
 * Update a federation group
 */
router.put('/:id', async (req: Request, res: Response) => {
  try {
    const { name, adminGroupChatId, settings } = req.body;
    const userTelegramId = (req as any).dashboardUser?.telegramId;

    const group = await updateFederationGroup(
      req.params.id,
      { name, adminGroupChatId, settings },
      userTelegramId,
    );

    if (!group) {
      return res.status(404).json({ error: 'Federation group not found' });
    }

    res.json(group);
  } catch (err: any) {
    console.error('[Federation] Failed to update group:', err.message);
    res.status(500).json({ error: 'Failed to update federation group' });
  }
});

/**
 * DELETE /api/federation/:id
 * Delete a federation group
 */
router.delete('/:id', async (req: Request, res: Response) => {
  try {
    const userTelegramId = (req as any).dashboardUser?.telegramId;
    const deleted = await deleteFederationGroup(req.params.id, userTelegramId);

    if (!deleted) {
      return res.status(404).json({ error: 'Federation group not found' });
    }

    res.json({ success: true });
  } catch (err: any) {
    console.error('[Federation] Failed to delete group:', err.message);
    res.status(500).json({ error: 'Failed to delete federation group' });
  }
});

/**
 * POST /api/federation/:id/bots
 * Add a bot to a federation group
 */
router.post('/:id/bots', async (req: Request, res: Response) => {
  try {
    const { botId } = req.body;
    if (!botId) {
      return res.status(400).json({ error: 'botId is required' });
    }

    const userTelegramId = (req as any).dashboardUser?.telegramId;
    const group = await addBotToFederation(req.params.id, botId, userTelegramId);

    if (!group) {
      return res.status(404).json({ error: 'Federation group not found' });
    }

    res.json(group);
  } catch (err: any) {
    console.error('[Federation] Failed to add bot:', err.message);
    if (err.message.includes('not found') || err.message.includes('already in federation')) {
      return res.status(400).json({ error: err.message });
    }
    res.status(500).json({ error: 'Failed to add bot to federation' });
  }
});

/**
 * DELETE /api/federation/:id/bots/:botId
 * Remove a bot from a federation group
 */
router.delete('/:id/bots/:botId', async (req: Request, res: Response) => {
  try {
    const userTelegramId = (req as any).dashboardUser?.telegramId;
    const group = await removeBotFromFederation(req.params.id, req.params.botId, userTelegramId);

    if (!group) {
      return res.status(404).json({ error: 'Federation group not found' });
    }

    res.json(group);
  } catch (err: any) {
    console.error('[Federation] Failed to remove bot:', err.message);
    res.status(500).json({ error: 'Failed to remove bot from federation' });
  }
});

/**
 * GET /api/federation/:id/user-distribution
 * Get user counts per bot in a federation
 */
router.get('/:id/user-distribution', async (req: Request, res: Response) => {
  try {
    const group = await getFederationGroup(req.params.id);
    if (!group) {
      return res.status(404).json({ error: 'Federation group not found' });
    }

    const counts = await fetchLiveUserCounts(group.botIds);

    const bots = await BotModel.find({ _id: { $in: group.botIds } })
      .select('_id name telegramBotUsername lobbyName')
      .lean();
    const botMap = new Map(bots.map(b => [b._id, b]));

    const distribution = group.botIds.map(id => ({
      botId: id,
      botName: botMap.get(id)?.name || 'Unknown',
      lobbyName: botMap.get(id)?.lobbyName,
      telegramBotUsername: botMap.get(id)?.telegramBotUsername,
      userCount: counts[id] || 0,
    }));

    const total = distribution.reduce((sum, d) => sum + d.userCount, 0);

    res.json({ distribution, total });
  } catch (err: any) {
    console.error('[Federation] Failed to get user distribution:', err.message);
    res.status(500).json({ error: 'Failed to get user distribution' });
  }
});

/**
 * GET /api/federation/:id/users
 * List all user assignments in a federation with optional search.
 * Query: ?search=<telegramId or partial>&limit=50&offset=0
 */
router.get('/:id/users', async (req: Request, res: Response) => {
  try {
    const group = await getFederationGroup(req.params.id);
    if (!group) {
      return res.status(404).json({ error: 'Federation group not found' });
    }

    const limit = Math.min(parseInt(req.query.limit as string) || 50, 200);
    const offset = parseInt(req.query.offset as string) || 0;
    const search = req.query.search as string;

    const query: any = { federationId: group._id };
    if (search) {
      const numSearch = parseInt(search, 10);
      if (!isNaN(numSearch)) {
        query.telegramId = numSearch;
      }
    }

    const [users, total] = await Promise.all([
      FederationUserAssignmentModel.find(query)
        .sort({ assignedAt: -1 })
        .skip(offset)
        .limit(limit)
        .lean(),
      FederationUserAssignmentModel.countDocuments(query),
    ]);

    // Enrich with bot names
    const bots = await BotModel.find({ _id: { $in: group.botIds } })
      .select('_id name telegramBotUsername')
      .lean();
    const botMap = new Map(bots.map(b => [b._id, b]));

    const enriched = users.map(u => ({
      telegramId: u.telegramId,
      assignedBotId: u.assignedBotId,
      assignedBotName: botMap.get(u.assignedBotId)?.name || 'Unknown',
      assignedBotUsername: botMap.get(u.assignedBotId)?.telegramBotUsername,
      assignedAt: u.assignedAt,
      transferredFrom: u.transferredFrom,
      transferredAt: u.transferredAt,
    }));

    res.json({ users: enriched, total, limit, offset });
  } catch (err: any) {
    console.error('[Federation] Failed to list users:', err.message);
    res.status(500).json({ error: 'Failed to list federation users' });
  }
});

/**
 * POST /api/federation/:id/settings-sync
 * Push settings from one bot to all peers in the federation
 * Body: { sourceBotId, categories? }
 */
router.post('/:id/settings-sync', async (req: Request, res: Response) => {
  try {
    const { sourceBotId, categories } = req.body;
    if (!sourceBotId) {
      return res.status(400).json({ error: 'sourceBotId is required' });
    }

    const group = await getFederationGroup(req.params.id);
    if (!group) {
      return res.status(404).json({ error: 'Federation not found' });
    }

    if (!group.botIds.includes(sourceBotId)) {
      return res.status(400).json({ error: 'Source bot is not in this federation' });
    }

    // Fetch settings from source bot
    const sourceApiKey = await getDecryptedApiKey(sourceBotId);
    const sourceBot = await BotModel.findById(sourceBotId).select('apiUrl name').lean();
    if (!sourceApiKey || !sourceBot) {
      return res.status(400).json({ error: 'Source bot not accessible' });
    }

    const settingsResponse = await fetch(`${sourceBot.apiUrl}/api/settings`, {
      headers: { 'X-Dashboard-API-Key': sourceApiKey },
    });
    if (!settingsResponse.ok) {
      return res.status(502).json({ error: 'Failed to fetch settings from source bot' });
    }
    const allSettings = await settingsResponse.json() as any[];

    // Filter by categories if specified
    const filteredSettings = categories && Array.isArray(categories)
      ? allSettings.filter((s: any) => categories.includes(s.category))
      : allSettings;

    // Push to each peer bot
    const peerBotIds = group.botIds.filter(id => id !== sourceBotId);
    const results = await Promise.all(
      peerBotIds.map(async (botId) => {
        try {
          const apiKey = await getDecryptedApiKey(botId);
          const bot = await BotModel.findById(botId).select('apiUrl name').lean();
          if (!apiKey || !bot) {
            return { botId, success: false, error: 'Bot not accessible' };
          }

          // Push each setting
          let successCount = 0;
          let failCount = 0;
          for (const setting of filteredSettings) {
            try {
              const resp = await fetch(`${bot.apiUrl}/api/settings/${setting.key}`, {
                method: 'PUT',
                headers: {
                  'X-Dashboard-API-Key': apiKey,
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({ value: setting.value }),
              });
              if (resp.ok) successCount++;
              else failCount++;
            } catch {
              failCount++;
            }
          }

          return { botId, botName: bot.name, success: failCount === 0, successCount, failCount };
        } catch (err: any) {
          return { botId, success: false, error: err.message };
        }
      }),
    );

    const userTelegramId = (req as any).dashboardUser?.telegramId;
    await logAuditEvent({
      event: 'federation.settings.synced',
      data: { sourceBotId, categories, results },
      userTelegramId,
      resourceType: 'federation_group',
      resourceId: group._id,
    });

    res.json({ results });
  } catch (err: any) {
    console.error('[Federation] settings-sync failed:', err.message);
    res.status(500).json({ error: 'Failed to sync settings' });
  }
});

/**
 * GET /api/federation/:id/stats
 * Aggregate stats from all federation bots
 */
router.get('/:id/stats', async (req: Request, res: Response) => {
  try {
    const group = await getFederationGroup(req.params.id);
    if (!group) {
      return res.status(404).json({ error: 'Federation not found' });
    }

    const botStats = await Promise.all(
      group.botIds.map(async (botId) => {
        try {
          const apiKey = await getDecryptedApiKey(botId);
          const bot = await BotModel.findById(botId).select('apiUrl name lobbyName status').lean();
          if (!apiKey || !bot) {
            return { botId, botName: 'Unknown', status: 'error', error: 'Not accessible' };
          }

          const controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), 10000);

          try {
            const resp = await fetch(`${bot.apiUrl}/api/stats/overview`, {
              headers: { 'X-Dashboard-API-Key': apiKey },
              signal: controller.signal,
            });
            if (!resp.ok) {
              return { botId, botName: bot.name, status: bot.status, error: `HTTP ${resp.status}` };
            }
            const stats = await resp.json();
            return { botId, botName: bot.name, lobbyName: bot.lobbyName, status: bot.status, stats };
          } finally {
            clearTimeout(timeout);
          }
        } catch (err: any) {
          return { botId, botName: 'Unknown', status: 'error', error: err.message };
        }
      }),
    );

    res.json({ federation: { _id: group._id, name: group.name }, botStats });
  } catch (err: any) {
    console.error('[Federation] stats failed:', err.message);
    res.status(500).json({ error: 'Failed to get federation stats' });
  }
});

export default router;
