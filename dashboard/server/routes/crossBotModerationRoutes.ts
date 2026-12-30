// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Cross-Bot Moderation Routes
 * Ban or preban a user across multiple connected bots simultaneously
 */

import { Router, Request, Response } from 'express';
import axios from 'axios';
import { requireAuth } from '../middleware/auth.js';
import { requirePermission } from '../middleware/permissions.js';
import { getAllBots, getDecryptedApiKey } from '../services/botRegistry.js';
import { DashboardAdminModel } from '../db/models.js';

const router = Router();

router.use(requireAuth);
router.use(requirePermission('moderation.actions'));

interface PerBotBanResult {
  botId: string;
  botName: string;
  lobbyName: string | undefined;
  success: boolean;
  user?: { id: number; alias: string; telegramId: number; username?: string };
  error?: string;
  note?: string;
}

interface PerBotPrebanResult {
  botId: string;
  botName: string;
  lobbyName: string | undefined;
  success: boolean;
  archiveId?: number;
  alias?: string;
  error?: string;
  note?: string;
}

/** Error messages that mean the user is effectively banned — treat as success */
const ALREADY_BANNED_PATTERNS = [
  'already banned',
  'already prebanned',
];

/** Error messages that mean the user doesn't exist on this bot — not a real failure */
const USER_NOT_FOUND_PATTERNS = [
  'user not found',
  'no user found',
];

function isAlreadyBanned(errMsg: string): boolean {
  const lower = errMsg.toLowerCase();
  return ALREADY_BANNED_PATTERNS.some(p => lower.includes(p));
}

function isUserNotFound(errMsg: string): boolean {
  const lower = errMsg.toLowerCase();
  return USER_NOT_FOUND_PATTERNS.some(p => lower.includes(p));
}

/** Extract the most useful error message from an axios error */
function extractErrorMessage(err: any): string {
  // Bot API returned a JSON error
  if (err?.response?.data?.error) return err.response.data.error;
  if (err?.response?.data?.message) return err.response.data.message;
  // HTTP status but no body
  if (err?.response?.status) return `HTTP ${err.response.status}: ${err.response.statusText || 'Unknown error'}`;
  // Network/timeout error
  if (err?.code === 'ECONNABORTED') return 'Request timed out';
  if (err?.code === 'ECONNREFUSED') return 'Connection refused';
  if (err?.message) return err.message;
  return 'Unknown error';
}

/**
 * POST /api/cross-bot-moderation/ban
 * Ban a user by Telegram ID across multiple bots
 */
router.post('/ban', async (req: Request, res: Response) => {
  try {
    const { telegramId, reason, durationHours, botIds } = req.body;

    if (!telegramId || isNaN(Number(telegramId))) {
      return res.status(400).json({ error: 'Valid telegramId is required' });
    }

    const allBots = await getAllBots();
    let targetBots = allBots.filter(b => b.status === 'connected');

    if (botIds && Array.isArray(botIds) && botIds.length > 0) {
      targetBots = targetBots.filter(b => botIds.includes(b.id));
    }

    // Filter to only bots the user has moderation.actions permission for
    const user = req.dashboardUser;
    if (user && !user.isSuperAdmin) {
      const admin = await DashboardAdminModel.findById(user.telegramId, { botPermissions: 1 }).lean();
      const allowedBotIds = new Set(
        (admin?.botPermissions || [])
          .filter(bp => bp.permissions.includes('moderation.actions'))
          .map(bp => bp.botId)
      );
      targetBots = targetBots.filter(b => allowedBotIds.has(b.id));
    }

    if (targetBots.length === 0) {
      return res.status(400).json({ error: 'No connected bots available' });
    }

    const banReason = reason || undefined;
    const userTelegramId = req.dashboardUser?.telegramId;

    const perBot: PerBotBanResult[] = await Promise.all(
      targetBots.map(async (bot): Promise<PerBotBanResult> => {
        const apiKey = await getDecryptedApiKey(bot.id);
        if (!apiKey) {
          return {
            botId: bot.id,
            botName: bot.name,
            lobbyName: bot.lobbyName,
            success: false,
            error: 'Missing API key',
          };
        }

        const headers: Record<string, string> = {
          'X-Dashboard-API-Key': apiKey,
          ...(userTelegramId ? { 'X-Dashboard-User-Id': String(userTelegramId) } : {}),
        };

        // Try to ban the existing user first
        try {
          const banUrl = new URL('/api/moderation/ban-by-identifier', bot.apiUrl).toString();
          const response = await axios.post(
            banUrl,
            {
              identifier: String(telegramId),
              reason: banReason,
              durationHours: durationHours || undefined,
            },
            { headers, timeout: 10000 }
          );

          return {
            botId: bot.id,
            botName: bot.name,
            lobbyName: bot.lobbyName,
            success: true,
            user: response.data.user,
          };
        } catch (banError: any) {
          const errMsg = extractErrorMessage(banError);

          // Already banned — desired state achieved
          if (isAlreadyBanned(errMsg)) {
            return {
              botId: bot.id,
              botName: bot.name,
              lobbyName: bot.lobbyName,
              success: true,
              note: 'Already banned',
            };
          }

          // User not found — fall back to preban so they're blocked if they ever join
          if (isUserNotFound(errMsg)) {
            try {
              const prebanUrl = new URL('/api/moderation/preban', bot.apiUrl).toString();
              await axios.post(
                prebanUrl,
                {
                  telegramId: Number(telegramId),
                  reason: banReason || 'Multiban — user not found, prebanned',
                },
                { headers, timeout: 10000 }
              );

              return {
                botId: bot.id,
                botName: bot.name,
                lobbyName: bot.lobbyName,
                success: true,
                note: 'User not found — prebanned',
              };
            } catch (prebanError: any) {
              const prebanErr = extractErrorMessage(prebanError);

              // Already prebanned is still success
              if (isAlreadyBanned(prebanErr)) {
                return {
                  botId: bot.id,
                  botName: bot.name,
                  lobbyName: bot.lobbyName,
                  success: true,
                  note: 'Already prebanned',
                };
              }

              return {
                botId: bot.id,
                botName: bot.name,
                lobbyName: bot.lobbyName,
                success: false,
                error: `User not found, preban failed: ${prebanErr}`,
              };
            }
          }

          return {
            botId: bot.id,
            botName: bot.name,
            lobbyName: bot.lobbyName,
            success: false,
            error: errMsg,
          };
        }
      })
    );

    const succeeded = perBot.filter(r => r.success).length;

    res.json({
      results: perBot,
      summary: {
        total: perBot.length,
        succeeded,
        failed: perBot.length - succeeded,
      },
    });
  } catch (error) {
    console.error('[CrossBotModeration] Ban error:', error);
    res.status(500).json({ error: 'Failed to execute cross-bot ban' });
  }
});

/**
 * POST /api/cross-bot-moderation/preban
 * Preban a user by Telegram ID across multiple bots
 */
router.post('/preban', async (req: Request, res: Response) => {
  try {
    const { telegramId, reason, botIds } = req.body;

    if (!telegramId || isNaN(Number(telegramId))) {
      return res.status(400).json({ error: 'Valid telegramId is required' });
    }

    if (!reason || !reason.trim()) {
      return res.status(400).json({ error: 'Reason is required for preban' });
    }

    const allBots = await getAllBots();
    let targetBots = allBots.filter(b => b.status === 'connected');

    if (botIds && Array.isArray(botIds) && botIds.length > 0) {
      targetBots = targetBots.filter(b => botIds.includes(b.id));
    }

    // Filter to only bots the user has moderation.actions permission for
    const user = req.dashboardUser;
    if (user && !user.isSuperAdmin) {
      const admin = await DashboardAdminModel.findById(user.telegramId, { botPermissions: 1 }).lean();
      const allowedBotIds = new Set(
        (admin?.botPermissions || [])
          .filter(bp => bp.permissions.includes('moderation.actions'))
          .map(bp => bp.botId)
      );
      targetBots = targetBots.filter(b => allowedBotIds.has(b.id));
    }

    if (targetBots.length === 0) {
      return res.status(400).json({ error: 'No connected bots available' });
    }

    const userTelegramId = req.dashboardUser?.telegramId;

    const results = await Promise.allSettled(
      targetBots.map(async (bot): Promise<PerBotPrebanResult> => {
        const apiKey = await getDecryptedApiKey(bot.id);
        if (!apiKey) {
          return {
            botId: bot.id,
            botName: bot.name,
            lobbyName: bot.lobbyName,
            success: false,
            error: 'Missing API key',
          };
        }

        const url = new URL('/api/moderation/preban', bot.apiUrl).toString();
        const response = await axios.post(
          url,
          {
            telegramId: Number(telegramId),
            reason: reason.trim(),
          },
          {
            headers: {
              'X-Dashboard-API-Key': apiKey,
              ...(userTelegramId ? { 'X-Dashboard-User-Id': String(userTelegramId) } : {}),
            },
            timeout: 10000,
          }
        );

        return {
          botId: bot.id,
          botName: bot.name,
          lobbyName: bot.lobbyName,
          success: true,
          archiveId: response.data.archiveId,
          alias: response.data.alias,
        };
      })
    );

    const perBot: PerBotPrebanResult[] = results.map((result, index) => {
      if (result.status === 'fulfilled') {
        return result.value;
      }
      const bot = targetBots[index];
      const errMsg = extractErrorMessage(result.reason);

      // "Already prebanned" means the desired state is achieved
      if (isAlreadyBanned(errMsg)) {
        return {
          botId: bot.id,
          botName: bot.name,
          lobbyName: bot.lobbyName,
          success: true,
          note: 'Already prebanned',
        };
      }

      return {
        botId: bot.id,
        botName: bot.name,
        lobbyName: bot.lobbyName,
        success: false,
        error: errMsg,
      };
    });

    const succeeded = perBot.filter(r => r.success).length;

    res.json({
      results: perBot,
      summary: {
        total: perBot.length,
        succeeded,
        failed: perBot.length - succeeded,
      },
    });
  } catch (error) {
    console.error('[CrossBotModeration] Preban error:', error);
    res.status(500).json({ error: 'Failed to execute cross-bot preban' });
  }
});

export default router;
