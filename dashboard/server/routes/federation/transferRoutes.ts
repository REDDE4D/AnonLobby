// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Federation user transfer route.
 *
 * Auth: dashboard session + CSRF + super-admin (same as all other admin
 * federation routes). The parent index.ts applies those middlewares before
 * mounting this router.
 *
 * History: the original monolithic federationRoutes.ts mounted this route
 * before the session-auth middleware and attempted a hybrid bot-API-key /
 * session-auth check that was dead on arrival — bot auth was checked but
 * not enforced on failure, and session auth was never applied. In practice
 * only the dashboard UI calls this endpoint (see federationApi.transferUser),
 * so the fix is to require dashboard admin auth unconditionally.
 */

import { Router, Request, Response } from 'express';
import { BotModel } from '../../db/models.js';
import { getDecryptedApiKey } from '../../services/botRegistry.js';
import {
  getFederationGroup,
  getUserAssignment,
  createUserAssignment,
  updateUserAssignment,
} from '../../services/federationService.js';
import { logAuditEvent } from '../../services/auditLogService.js';
import {
  transferUserData,
  clearTransferOnBot,
  notifyBotOfTransfer,
} from './helpers.js';

const router = Router();

/**
 * POST /api/federation/:id/transfers
 * Transfer a user between federation bots.
 */
router.post('/:id/transfers', async (req: Request, res: Response) => {
  try {
    const { telegramId, targetBotId, sourceBotId: requestedSourceBotId } = req.body;
    if (!telegramId || !targetBotId) {
      return res.status(400).json({ error: 'telegramId and targetBotId are required' });
    }

    const group = await getFederationGroup(req.params.id);
    if (!group) {
      return res.status(404).json({ error: 'Federation not found' });
    }

    if (!group.botIds.includes(targetBotId)) {
      return res.status(400).json({ error: 'Target bot is not in this federation' });
    }

    let existing = await getUserAssignment(telegramId, group._id);

    // Auto-create assignment for users who existed before the federation was set up
    if (!existing && requestedSourceBotId && group.botIds.includes(requestedSourceBotId)) {
      existing = await createUserAssignment(telegramId, group._id, requestedSourceBotId);
    }

    // If still no assignment, try to find which bot actually has this user
    if (!existing) {
      for (const botId of group.botIds) {
        if (botId === targetBotId) continue;
        try {
          const apiKey = await getDecryptedApiKey(botId);
          const bot = await BotModel.findById(botId).select('apiUrl').lean();
          if (!apiKey || !bot) continue;

          const resp = await fetch(`${bot.apiUrl}/api/federation/transfer-data/${telegramId}`, {
            headers: { 'X-Dashboard-API-Key': apiKey },
            signal: AbortSignal.timeout(5000),
          });
          if (resp.ok) {
            existing = await createUserAssignment(telegramId, group._id, botId);
            break;
          }
        } catch { continue; }
      }
    }

    if (!existing) {
      return res.status(404).json({ error: 'User not found in any federation bot' });
    }

    const sourceBotId = existing.assignedBotId;
    const updated = await updateUserAssignment(telegramId, group._id, targetBotId, sourceBotId);
    if (!updated) {
      return res.status(500).json({ error: 'Failed to update assignment' });
    }

    // Transfer user data: fetch from source, send to target
    await transferUserData(sourceBotId, targetBotId, telegramId);

    // Clear transfer flag on target bot (they may have been transferred out previously)
    await clearTransferOnBot(targetBotId, telegramId);

    // Notify source bot to inform the user and stop relaying
    await notifyBotOfTransfer(sourceBotId, telegramId, targetBotId);

    await logAuditEvent({
      event: 'federation.user.transferred',
      data: { telegramId, from: sourceBotId, to: targetBotId },
      userTelegramId: (req as any).dashboardUser?.telegramId,
      resourceType: 'federation_group',
      resourceId: group._id,
    });

    res.json({ success: true, from: sourceBotId, to: targetBotId });
  } catch (err: any) {
    console.error('[Federation] transfer failed:', err.message);
    res.status(500).json({ error: 'Failed to transfer user' });
  }
});

export default router;
