// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Cross-Bot User Management Routes
 * Copy a user profile between bots and permanently delete a user across multiple bots
 */

import { Router, Request, Response } from 'express';
import axios from 'axios';
import { requireAuth } from '../middleware/auth.js';
import { requirePermission } from '../middleware/permissions.js';
import { getAllBots, getDecryptedApiKey } from '../services/botRegistry.js';
import { DashboardAdminModel } from '../db/models.js';
import { logAuditEvent } from '../services/auditLogService.js';

const router = Router();

router.use(requireAuth);
router.use(requirePermission('users.management'));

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
 * POST /api/cross-bot-users/copy
 * Copy a user profile from one bot to another
 */
router.post('/copy', async (req: Request, res: Response) => {
  try {
    const { telegramId, sourceBotId, targetBotId, overwrite } = req.body;

    if (!telegramId) {
      return res.status(400).json({ error: 'telegramId is required' });
    }
    if (!sourceBotId) {
      return res.status(400).json({ error: 'sourceBotId is required' });
    }
    if (!targetBotId) {
      return res.status(400).json({ error: 'targetBotId is required' });
    }
    if (sourceBotId === targetBotId) {
      return res.status(400).json({ error: 'sourceBotId and targetBotId must be different' });
    }

    const allBots = await getAllBots();
    const connectedBots = allBots.filter(b => b.status === 'connected');

    const sourceBot = connectedBots.find(b => b.id === sourceBotId);
    const targetBot = connectedBots.find(b => b.id === targetBotId);

    if (!sourceBot) {
      return res.status(400).json({ error: 'Source bot not found or not connected' });
    }
    if (!targetBot) {
      return res.status(400).json({ error: 'Target bot not found or not connected' });
    }

    // Non-superadmin: verify user has users.management on both bots
    const dashUser = req.dashboardUser;
    if (dashUser && !dashUser.isSuperAdmin) {
      const admin = await DashboardAdminModel.findById(dashUser.telegramId, { botPermissions: 1 }).lean();
      const allowedBotIds = new Set(
        (admin?.botPermissions || [])
          .filter(bp => bp.permissions.includes('users.management'))
          .map(bp => bp.botId)
      );
      if (!allowedBotIds.has(sourceBotId)) {
        return res.status(403).json({ error: 'You do not have users.management permission on the source bot' });
      }
      if (!allowedBotIds.has(targetBotId)) {
        return res.status(403).json({ error: 'You do not have users.management permission on the target bot' });
      }
    }

    const userTelegramId = dashUser?.telegramId;

    // Fetch user profile from source bot
    const sourceApiKey = await getDecryptedApiKey(sourceBotId);
    if (!sourceApiKey) {
      return res.status(500).json({ error: 'Missing API key for source bot' });
    }

    const sourceHeaders: Record<string, string> = {
      'X-Dashboard-API-Key': sourceApiKey,
      ...(userTelegramId ? { 'X-Dashboard-User-Id': String(userTelegramId) } : {}),
    };

    let profileData: any;
    try {
      const fetchUrl = new URL(`/api/users/by-telegram-id/${telegramId}`, sourceBot.apiUrl).toString();
      const fetchResponse = await axios.get(fetchUrl, { headers: sourceHeaders, timeout: 10000 });
      profileData = fetchResponse.data;
    } catch (fetchError: any) {
      const errMsg = extractErrorMessage(fetchError);
      return res.status(400).json({ error: `Failed to fetch user from source bot: ${errMsg}` });
    }

    // Post profile to target bot
    const targetApiKey = await getDecryptedApiKey(targetBotId);
    if (!targetApiKey) {
      return res.status(500).json({ error: 'Missing API key for target bot' });
    }

    const targetHeaders: Record<string, string> = {
      'X-Dashboard-API-Key': targetApiKey,
      ...(userTelegramId ? { 'X-Dashboard-User-Id': String(userTelegramId) } : {}),
    };

    try {
      const importUrl = new URL('/api/users/import-profile', targetBot.apiUrl).toString();
      const importResponse = await axios.post(
        importUrl,
        { ...profileData, overwrite: overwrite || false },
        { headers: targetHeaders, timeout: 10000 }
      );

      await logAuditEvent({
        event: 'cross_bot.user_copy',
        data: {
          telegramId,
          sourceBotId,
          sourceBotName: sourceBot.name,
          targetBotId,
          targetBotName: targetBot.name,
          overwrite: overwrite || false,
        },
        userTelegramId: userTelegramId ?? undefined,
        resourceType: 'user',
        resourceId: String(telegramId),
        severity: 'info',
      });

      return res.json(importResponse.data);
    } catch (importError: any) {
      // Pass through user_exists and alias_taken responses
      if (importError?.response?.data) {
        const responseData = importError.response.data;
        if (responseData.code === 'user_exists' || responseData.code === 'alias_taken') {
          return res.status(importError.response.status || 409).json(responseData);
        }
      }
      const errMsg = extractErrorMessage(importError);
      return res.status(400).json({ error: `Failed to import user to target bot: ${errMsg}` });
    }
  } catch (error) {
    console.error('[CrossBotUserManagement] Copy error:', error);
    res.status(500).json({ error: 'Failed to copy user between bots' });
  }
});

/**
 * DELETE /api/cross-bot-users/permanent-delete
 * Permanently delete a user by Telegram ID across multiple bots
 */
router.delete('/permanent-delete', async (req: Request, res: Response) => {
  try {
    const { telegramId, botIds } = req.body;

    if (!telegramId) {
      return res.status(400).json({ error: 'telegramId is required' });
    }
    if (!botIds || !Array.isArray(botIds) || botIds.length === 0) {
      return res.status(400).json({ error: 'botIds array is required and must not be empty' });
    }

    const allBots = await getAllBots();
    let targetBots = allBots.filter(b => b.status === 'connected' && botIds.includes(b.id));

    // Non-superadmin: filter to bots user has users.management on
    const dashUser = req.dashboardUser;
    if (dashUser && !dashUser.isSuperAdmin) {
      const admin = await DashboardAdminModel.findById(dashUser.telegramId, { botPermissions: 1 }).lean();
      const allowedBotIds = new Set(
        (admin?.botPermissions || [])
          .filter(bp => bp.permissions.includes('users.management'))
          .map(bp => bp.botId)
      );
      targetBots = targetBots.filter(b => allowedBotIds.has(b.id));
    }

    if (targetBots.length === 0) {
      return res.status(400).json({ error: 'No connected bots available with required permissions' });
    }

    const userTelegramId = dashUser?.telegramId;

    interface PerBotDeleteResult {
      botId: string;
      botName: string;
      lobbyName: string | undefined;
      success: boolean;
      error?: string;
      note?: string;
    }

    const perBot: PerBotDeleteResult[] = await Promise.all(
      targetBots.map(async (bot): Promise<PerBotDeleteResult> => {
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

        try {
          // Search for user by Telegram ID
          const searchUrl = new URL('/api/users/search-all', bot.apiUrl).toString();
          const searchResponse = await axios.get(searchUrl, {
            headers,
            params: { search: String(telegramId), limit: 1 },
            timeout: 10000,
          });

          const activeUsers: any[] = searchResponse.data.active || [];
          const matchedUser = activeUsers.find(u => u.telegramId === Number(telegramId) || String(u.telegramId) === String(telegramId));

          if (!matchedUser) {
            return {
              botId: bot.id,
              botName: bot.name,
              lobbyName: bot.lobbyName,
              success: false,
              note: 'User not found on this bot',
              error: 'User not found',
            };
          }

          // Permanently delete the user
          const deleteUrl = new URL(`/api/users/${matchedUser.id}/permanent-delete`, bot.apiUrl).toString();
          await axios.delete(deleteUrl, { headers, timeout: 10000 });

          return {
            botId: bot.id,
            botName: bot.name,
            lobbyName: bot.lobbyName,
            success: true,
          };
        } catch (err: any) {
          const errMsg = extractErrorMessage(err);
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

    await logAuditEvent({
      event: 'cross_bot.user_permanent_delete',
      data: {
        telegramId,
        botIds,
        results: perBot.map(r => ({ botId: r.botId, success: r.success, error: r.error })),
        succeeded,
        failed: perBot.length - succeeded,
      },
      userTelegramId: userTelegramId ?? undefined,
      resourceType: 'user',
      resourceId: String(telegramId),
      severity: 'critical',
    });

    res.json({
      results: perBot,
      summary: {
        total: perBot.length,
        succeeded,
        failed: perBot.length - succeeded,
      },
    });
  } catch (error) {
    console.error('[CrossBotUserManagement] Permanent delete error:', error);
    res.status(500).json({ error: 'Failed to permanently delete user across bots' });
  }
});

export default router;
