// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Bot-facing federation routes.
 *
 * These endpoints are called by bots (not by the dashboard UI) and are
 * authenticated via X-Bot-Api-Key + X-Bot-Id headers. They MUST be mounted
 * BEFORE the dashboard session auth middleware in index.ts.
 */

import { Router, Request, Response } from 'express';
import { BotModel } from '../../db/models.js';
import {
  getFederationForBot,
  getFederationGroup,
  getUserAssignment,
  createUserAssignment,
  getLeastLoadedBotId,
  findAvailableBotWithCapacity,
} from '../../services/federationService.js';
import { logAuditEvent } from '../../services/auditLogService.js';
import { getDecryptedApiKey } from '../../services/botRegistry.js';
import {
  authenticateBot,
  checkBanAcrossFederation,
  checkAliasAcrossFederation,
  syncBanToPeers,
  syncRoleToPeers,
  copyUserFromPeerBot,
} from './helpers.js';

const router = Router();

/**
 * GET /api/federation/by-bot/:botId
 * Get the federation group a bot belongs to (bot-facing).
 */
router.get('/by-bot/:botId', async (req: Request, res: Response) => {
  try {
    const auth = await authenticateBot(req);
    if (!auth.authenticated) {
      return res.status(401).json({ error: 'Authentication failed' });
    }

    const group = await getFederationForBot(req.params.botId);
    if (!group) {
      return res.json(null);
    }

    const bots = await BotModel.find({ _id: { $in: group.botIds } })
      .select('_id name telegramBotUsername lobbyName status')
      .lean();

    res.json({
      ...group,
      bots: bots.map(b => ({
        _id: b._id,
        name: b.name,
        telegramBotUsername: b.telegramBotUsername,
        lobbyName: b.lobbyName,
        status: b.status,
      })),
    });
  } catch (err: any) {
    console.error('[Federation] Failed to get federation for bot:', err.message);
    res.status(500).json({ error: 'Failed to look up federation' });
  }
});

/**
 * POST /api/federation/check-user
 * Check/assign a user to a bot in the federation (bot-facing).
 *
 * Body: { telegramId, botId, federationId }
 * Returns: { status: 'assigned'|'banned', assignedBotId, botUsername, transferredFrom? }
 */
router.post('/check-user', async (req: Request, res: Response) => {
  try {
    const auth = await authenticateBot(req);
    if (!auth.authenticated) {
      return res.status(401).json({ error: 'Authentication failed' });
    }

    const { telegramId, botId, federationId, needsCopy } = req.body;
    if (!telegramId || !botId || !federationId) {
      return res.status(400).json({ error: 'telegramId, botId, and federationId are required' });
    }

    const group = await getFederationGroup(federationId);
    if (!group) {
      return res.status(404).json({ error: 'Federation not found' });
    }

    // Check existing assignment
    const existing = await getUserAssignment(telegramId, federationId);
    if (existing) {
      // If the existing assignment points at another bot, return the redirect
      // without running a peer copy here — the caller is not the owning bot.
      if (existing.assignedBotId !== botId) {
        const assignedBot = await BotModel.findById(existing.assignedBotId)
          .select('telegramBotUsername')
          .lean();
        return res.json({
          status: 'assigned',
          assignedBotId: existing.assignedBotId,
          botUsername: assignedBot?.telegramBotUsername,
          transferredFrom: existing.transferredFrom,
        });
      }

      // Assignment points at the requesting bot. If the bot reports it does
      // not yet have local data for this user, attempt a peer copy so admins
      // (and any returning users) re-joining a bot skip full onboarding.
      // copyUserFromPeerBot + receive-transfer are idempotent, so replaying
      // a copy for users who already have data is a no-op.
      if (needsCopy) {
        const peerBotIds = group.botIds.filter(id => id !== botId);
        if (peerBotIds.length > 0) {
          try {
            await copyUserFromPeerBot(peerBotIds, botId, telegramId);
          } catch (err: any) {
            console.warn(
              '[Federation] peer copy failed on existing assignment (proceeding as new user):',
              err?.message || err,
            );
          }
        }
      }

      const assignedBot = await BotModel.findById(botId)
        .select('telegramBotUsername')
        .lean();
      return res.json({
        status: 'assigned',
        assignedBotId: botId,
        botUsername: assignedBot?.telegramBotUsername,
        transferredFrom: existing.transferredFrom,
      });
    }

    // Check if user is banned in any federation bot
    const bannedIn = await checkBanAcrossFederation(telegramId, group.botIds);
    if (bannedIn) {
      return res.json({
        status: 'banned',
        reason: `Banned in federation bot: ${bannedIn}`,
      });
    }

    // Auto-balance: assign to least-loaded bot
    let assignedBotId = botId;
    if (group.settings.autoBalance) {
      assignedBotId = await getLeastLoadedBotId(federationId, group.botIds);
    }

    // Create assignment — handle race condition where two bots call check-user
    // simultaneously for the same user. The unique index on (telegramId, federationId)
    // causes one to fail with E11000. In that case, re-read the winning assignment
    // and redirect if necessary instead of returning a 500 (which triggers fail-open
    // on the bot side and lets the user proceed on the wrong bot).
    try {
      await createUserAssignment(telegramId, federationId, assignedBotId);
    } catch (err: any) {
      if (err?.code === 11000) {
        // Another bot won the race — re-read the actual assignment
        const raceWinner = await getUserAssignment(telegramId, federationId);
        if (raceWinner && raceWinner.assignedBotId !== botId) {
          const winnerBot = await BotModel.findById(raceWinner.assignedBotId)
            .select('telegramBotUsername')
            .lean();
          return res.json({
            status: 'assigned',
            assignedBotId: raceWinner.assignedBotId,
            botUsername: winnerBot?.telegramBotUsername,
          });
        }
        // Assigned to this bot by the other request — continue normally
        if (raceWinner) {
          assignedBotId = raceWinner.assignedBotId;
        }
      } else {
        throw err;
      }
    }

    // Check if user exists in any peer bot and copy their data over.
    // This must complete before we respond so the bot has the user data
    // ready when /start continues (otherwise they're treated as new).
    const peerBotIds = group.botIds.filter(id => id !== assignedBotId);
    if (peerBotIds.length > 0) {
      try {
        await copyUserFromPeerBot(peerBotIds, assignedBotId, telegramId);
      } catch (err: any) {
        console.warn('[Federation] peer copy failed (proceeding as new user):', err?.message || err);
      }
    }

    const assignedBot = await BotModel.findById(assignedBotId)
      .select('telegramBotUsername')
      .lean();

    res.json({
      status: 'assigned',
      assignedBotId,
      botUsername: assignedBot?.telegramBotUsername,
    });
  } catch (err: any) {
    console.error('[Federation] check-user failed:', err.message);
    res.status(500).json({ error: 'Failed to check user assignment' });
  }
});

/**
 * POST /api/federation/check-alias
 * Check if an alias is available across the federation (bot-facing).
 *
 * Body: { alias, telegramId, federationId }
 * Returns: { available: boolean }
 */
router.post('/check-alias', async (req: Request, res: Response) => {
  try {
    const auth = await authenticateBot(req);
    if (!auth.authenticated) {
      return res.status(401).json({ error: 'Authentication failed' });
    }

    const { alias, telegramId, federationId } = req.body;
    if (!alias || !telegramId || !federationId) {
      return res.status(400).json({ error: 'alias, telegramId, and federationId are required' });
    }

    const group = await getFederationGroup(federationId);
    if (!group || !group.settings.globalAliases) {
      return res.json({ available: true });
    }

    // Check alias across all federation bots
    const taken = await checkAliasAcrossFederation(alias, group.botIds, auth.botId!);
    res.json({ available: !taken });
  } catch (err: any) {
    console.error('[Federation] check-alias failed:', err.message);
    res.status(500).json({ error: 'Failed to check alias' });
  }
});

/**
 * POST /api/federation/ban-sync
 * Sync a ban to all peer bots in the federation (bot-facing, fire-and-forget).
 *
 * Body: { telegramId, federationId, reason, bannedBy, sourceBotId }
 */
router.post('/ban-sync', async (req: Request, res: Response) => {
  try {
    const auth = await authenticateBot(req);
    if (!auth.authenticated) {
      return res.status(401).json({ error: 'Authentication failed' });
    }

    const { telegramId, federationId, reason, bannedBy, sourceBotId } = req.body;
    if (!telegramId || !federationId || !sourceBotId) {
      return res.status(400).json({ error: 'telegramId, federationId, and sourceBotId are required' });
    }

    const group = await getFederationGroup(federationId);
    if (!group || !group.settings.autoSyncBans) {
      return res.json({ synced: false, reason: 'Auto-sync bans disabled' });
    }

    const peerBotIds = group.botIds.filter(id => id !== sourceBotId);
    const results = await syncBanToPeers(telegramId, peerBotIds, reason, bannedBy, federationId);

    await logAuditEvent({
      event: 'federation.ban.synced',
      data: { telegramId, sourceBotId, results },
      resourceType: 'federation_group',
      resourceId: federationId,
    });

    res.json({ synced: true, results });
  } catch (err: any) {
    console.error('[Federation] ban-sync failed:', err.message);
    res.status(500).json({ error: 'Failed to sync ban' });
  }
});

/**
 * POST /api/federation/role-sync
 * Sync a role change to all peer bots in the federation (bot-facing, fire-and-forget).
 * Only syncs system roles (user, mod, admin) since custom role IDs differ per bot.
 *
 * Body: { telegramId, federationId, roleName, changedBy, sourceBotId }
 */
router.post('/role-sync', async (req: Request, res: Response) => {
  try {
    const auth = await authenticateBot(req);
    if (!auth.authenticated) {
      return res.status(401).json({ error: 'Authentication failed' });
    }

    const { telegramId, federationId, roleName, changedBy, sourceBotId } = req.body;
    if (!telegramId || !federationId || !sourceBotId || !roleName) {
      return res.status(400).json({ error: 'telegramId, federationId, roleName, and sourceBotId are required' });
    }

    // Only allow syncing system roles
    const syncableRoles = ['user', 'mod', 'admin'];
    if (!syncableRoles.includes(roleName)) {
      return res.json({ synced: false, reason: `Role "${roleName}" is not a syncable system role` });
    }

    const group = await getFederationGroup(federationId);
    if (!group) {
      return res.json({ synced: false, reason: 'Federation not found' });
    }

    const peerBotIds = group.botIds.filter(id => id !== sourceBotId);
    const results = await syncRoleToPeers(telegramId, peerBotIds, roleName);

    await logAuditEvent({
      event: 'federation.role.synced',
      data: { telegramId, sourceBotId, roleName, changedBy, results },
      resourceType: 'federation_group',
      resourceId: federationId,
    });

    res.json({ synced: true, results });
  } catch (err: any) {
    console.error('[Federation] role-sync failed:', err.message);
    res.status(500).json({ error: 'Failed to sync role' });
  }
});

/**
 * POST /api/federation/announce-peers
 * Forward an announcement from a federation bot to all other bots in its
 * federation (bot-facing). Each peer bot's /api/system/announce endpoint is
 * invoked with the dashboard API key.
 *
 * Body: { message, federationId }
 * Returns: { forwarded: number, results: Array<{ botId, success, error? }> }
 */
router.post('/announce-peers', async (req: Request, res: Response) => {
  try {
    const auth = await authenticateBot(req);
    if (!auth.authenticated || !auth.botId) {
      return res.status(401).json({ error: 'Authentication failed' });
    }

    const { message, federationId } = req.body;
    if (!message || typeof message !== 'string' || !message.trim()) {
      return res.status(400).json({ error: 'message is required' });
    }
    if (message.length > 4000) {
      return res.status(400).json({ error: 'message too long (max 4000 characters)' });
    }
    if (!federationId) {
      return res.status(400).json({ error: 'federationId is required' });
    }

    const group = await getFederationGroup(federationId);
    if (!group) {
      return res.status(404).json({ error: 'Federation not found' });
    }

    // Sender must actually belong to the federation it claims
    if (!group.botIds.includes(auth.botId)) {
      return res.status(403).json({ error: 'Sender bot is not a member of this federation' });
    }

    const peerBotIds = group.botIds.filter(id => id !== auth.botId);
    if (peerBotIds.length === 0) {
      return res.json({ forwarded: 0, results: [] });
    }

    const results = await Promise.all(
      peerBotIds.map(async (botId) => {
        try {
          const apiKey = await getDecryptedApiKey(botId);
          const bot = await BotModel.findById(botId).select('apiUrl status').lean();
          if (!apiKey || !bot?.apiUrl) {
            return { botId, success: false, error: 'Bot not accessible' };
          }

          const controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), 15000);
          try {
            const response = await fetch(
              new URL('/api/system/announce', bot.apiUrl).toString(),
              {
                method: 'POST',
                headers: {
                  'X-Dashboard-API-Key': apiKey,
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({ message: message.trim() }),
                signal: controller.signal,
              },
            );

            if (response.ok) {
              return { botId, success: true };
            }

            const body = await response.json().catch(() => ({}));
            return {
              botId,
              success: false,
              error: (body as any)?.error || `HTTP ${response.status}`,
            };
          } finally {
            clearTimeout(timeout);
          }
        } catch (err: any) {
          return { botId, success: false, error: err?.message || 'Request failed' };
        }
      }),
    );

    const forwarded = results.filter(r => r.success).length;

    await logAuditEvent({
      event: 'federation.announcement.forwarded',
      data: {
        sourceBotId: auth.botId,
        forwarded,
        total: peerBotIds.length,
        results,
      },
      resourceType: 'federation_group',
      resourceId: federationId,
    });

    if (forwarded < peerBotIds.length) {
      console.warn('[Federation] Some peers failed to receive announcement', {
        sourceBotId: auth.botId,
        results,
      });
    }

    res.json({ forwarded, results });
  } catch (err: any) {
    console.error('[Federation] announce-peers failed:', err.message);
    res.status(500).json({ error: 'Failed to forward announcement' });
  }
});

/**
 * POST /api/federation/find-available-bot
 * Find an alternative bot with capacity when the current bot is full.
 * Reassigns the user if an alternative is found.
 *
 * Body: { telegramId, botId, federationId }
 * Returns: { found: boolean, botId?, botUsername? }
 */
router.post('/find-available-bot', async (req: Request, res: Response) => {
  try {
    const auth = await authenticateBot(req);
    if (!auth.authenticated) {
      return res.status(401).json({ error: 'Authentication failed' });
    }

    const { telegramId, botId, federationId } = req.body;
    if (!telegramId || !botId || !federationId) {
      return res.status(400).json({ error: 'telegramId, botId, and federationId are required' });
    }

    const group = await getFederationGroup(federationId);
    if (!group) {
      return res.status(404).json({ error: 'Federation not found' });
    }

    const result = await findAvailableBotWithCapacity(telegramId, federationId, botId);
    if (!result) {
      return res.json({ found: false });
    }

    res.json({ found: true, botId: result.botId, botUsername: result.botUsername });
  } catch (err: any) {
    console.error('[Federation] find-available-bot failed:', err.message);
    res.status(500).json({ error: 'Failed to find available bot' });
  }
});

export default router;
