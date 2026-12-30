// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Cross-Bot Content Copy Routes
 * Copy rules and rejection reasons between bots
 */

import { Router, Request, Response } from 'express';
import axios from 'axios';
import { requireAuth } from '../middleware/auth.js';
import { requirePermission } from '../middleware/permissions.js';
import { csrfProtection } from '../middleware/csrf.js';
import { getBotById, getDecryptedApiKey } from '../services/botRegistry.js';
import { DashboardAdminModel } from '../db/models.js';

const router = Router();

router.use(requireAuth);

/**
 * POST /api/cross-bot-rules/copy
 * Copy rules from one bot to another
 * Body: { sourceBotId, targetBotId, replaceExisting?: boolean }
 */
router.post('/copy', csrfProtection, async (req: Request, res: Response) => {
  try {
    const { sourceBotId, targetBotId, replaceExisting } = req.body;

    if (!sourceBotId || typeof sourceBotId !== 'string') {
      res.status(400).json({ error: 'sourceBotId is required' });
      return;
    }
    if (!targetBotId || typeof targetBotId !== 'string') {
      res.status(400).json({ error: 'targetBotId is required' });
      return;
    }
    if (sourceBotId === targetBotId) {
      res.status(400).json({ error: 'Source and target bots must be different' });
      return;
    }

    // Verify user has rules.manage permission on both bots
    const user = req.dashboardUser;
    if (user && !user.isSuperAdmin) {
      const admin = await DashboardAdminModel.findById(user.telegramId, { botPermissions: 1 }).lean();
      const perms = admin?.botPermissions || [];

      const hasSourcePerm = perms.some(bp => bp.botId === sourceBotId && bp.permissions.includes('rules.manage'));
      const hasTargetPerm = perms.some(bp => bp.botId === targetBotId && bp.permissions.includes('rules.manage'));

      if (!hasSourcePerm || !hasTargetPerm) {
        res.status(403).json({ error: 'You need rules.manage permission on both bots' });
        return;
      }
    }

    // Verify both bots exist and are connected
    const sourcBot = await getBotById(sourceBotId);
    const targetBot = await getBotById(targetBotId);
    if (!sourcBot) {
      res.status(404).json({ error: 'Source bot not found' });
      return;
    }
    if (!targetBot) {
      res.status(404).json({ error: 'Target bot not found' });
      return;
    }

    const sourceApiKey = await getDecryptedApiKey(sourceBotId);
    const targetApiKey = await getDecryptedApiKey(targetBotId);
    if (!sourceApiKey || !targetApiKey) {
      res.status(400).json({ error: 'Missing API key for one or both bots' });
      return;
    }

    // 1. Fetch rules from source bot
    const sourceUrl = new URL('/api/rules', sourcBot.apiUrl).toString();
    const sourceResponse = await axios.get(sourceUrl, {
      headers: { 'X-Dashboard-API-Key': sourceApiKey },
      timeout: 10000,
    });

    const sourceRules: { ruleNumber: number; icon: string; title: string; description: string; isActive: boolean }[] =
      (sourceResponse.data.rules || []).sort((a: any, b: any) => a.ruleNumber - b.ruleNumber);

    if (sourceRules.length === 0) {
      res.status(400).json({ error: 'Source bot has no rules to copy' });
      return;
    }

    // 2. If replaceExisting, delete existing rules on target bot first
    if (replaceExisting) {
      const targetRulesUrl = new URL('/api/rules', targetBot.apiUrl).toString();
      const targetResponse = await axios.get(targetRulesUrl, {
        headers: { 'X-Dashboard-API-Key': targetApiKey },
        timeout: 10000,
      });
      const existingRules = targetResponse.data.rules || [];

      for (const rule of existingRules) {
        const deleteUrl = new URL(`/api/rules/${rule.id}`, targetBot.apiUrl).toString();
        await axios.delete(deleteUrl, {
          headers: { 'X-Dashboard-API-Key': targetApiKey },
          timeout: 10000,
        });
      }
    }

    // 3. Create rules on target bot
    const results: { ruleNumber: number; title: string; success: boolean; error?: string }[] = [];

    for (const rule of sourceRules) {
      try {
        const createUrl = new URL('/api/rules', targetBot.apiUrl).toString();
        await axios.post(createUrl, {
          ruleNumber: rule.ruleNumber,
          icon: rule.icon,
          title: rule.title,
          description: rule.description,
        }, {
          headers: { 'X-Dashboard-API-Key': targetApiKey },
          timeout: 10000,
        });
        results.push({ ruleNumber: rule.ruleNumber, title: rule.title, success: true });
      } catch (err: any) {
        const errorMsg = err.response?.data?.error || err.message || 'Failed';
        results.push({ ruleNumber: rule.ruleNumber, title: rule.title, success: false, error: errorMsg });
      }
    }

    const succeeded = results.filter(r => r.success).length;
    const failed = results.filter(r => !r.success).length;

    res.json({
      success: true,
      results,
      summary: { total: sourceRules.length, succeeded, failed },
      sourceBotName: sourcBot.lobbyName || sourcBot.name,
      targetBotName: targetBot.lobbyName || targetBot.name,
    });
  } catch (error: any) {
    console.error('[CrossBotRules] Error copying rules:', error);
    res.status(500).json({ error: error.message || 'Failed to copy rules' });
  }
});

/**
 * POST /api/cross-bot-rules/copy-rejection-reasons
 * Copy rejection reasons from one bot to another
 * Body: { sourceBotId, targetBotId, replaceExisting?: boolean }
 */
router.post('/copy-rejection-reasons', csrfProtection, async (req: Request, res: Response) => {
  try {
    const { sourceBotId, targetBotId, replaceExisting } = req.body;

    if (!sourceBotId || typeof sourceBotId !== 'string') {
      res.status(400).json({ error: 'sourceBotId is required' });
      return;
    }
    if (!targetBotId || typeof targetBotId !== 'string') {
      res.status(400).json({ error: 'targetBotId is required' });
      return;
    }
    if (sourceBotId === targetBotId) {
      res.status(400).json({ error: 'Source and target bots must be different' });
      return;
    }

    // Verify user has rejection_reasons.manage permission on both bots
    const user = req.dashboardUser;
    if (user && !user.isSuperAdmin) {
      const admin = await DashboardAdminModel.findById(user.telegramId, { botPermissions: 1 }).lean();
      const perms = admin?.botPermissions || [];
      const perm = 'rejection_reasons.manage';

      const hasSourcePerm = perms.some(bp => bp.botId === sourceBotId && bp.permissions.includes(perm));
      const hasTargetPerm = perms.some(bp => bp.botId === targetBotId && bp.permissions.includes(perm));

      if (!hasSourcePerm || !hasTargetPerm) {
        res.status(403).json({ error: 'You need rejection_reasons.manage permission on both bots' });
        return;
      }
    }

    const sourceBot = await getBotById(sourceBotId);
    const targetBot = await getBotById(targetBotId);
    if (!sourceBot || !targetBot) {
      res.status(404).json({ error: 'One or both bots not found' });
      return;
    }

    const sourceApiKey = await getDecryptedApiKey(sourceBotId);
    const targetApiKey = await getDecryptedApiKey(targetBotId);
    if (!sourceApiKey || !targetApiKey) {
      res.status(400).json({ error: 'Missing API key for one or both bots' });
      return;
    }

    // 1. Fetch rejection reasons from source bot
    const sourceUrl = new URL('/api/moderation/rejection-reasons?all=true', sourceBot.apiUrl).toString();
    const sourceResponse = await axios.get(sourceUrl, {
      headers: { 'X-Dashboard-API-Key': sourceApiKey },
      timeout: 10000,
    });

    const sourceReasons: { id: number; text: string; isActive: boolean }[] = sourceResponse.data.reasons || [];
    if (sourceReasons.length === 0) {
      res.status(400).json({ error: 'Source bot has no rejection reasons to copy' });
      return;
    }

    // 2. If replaceExisting, delete existing reasons on target bot first
    if (replaceExisting) {
      const targetUrl = new URL('/api/moderation/rejection-reasons?all=true', targetBot.apiUrl).toString();
      const targetResponse = await axios.get(targetUrl, {
        headers: { 'X-Dashboard-API-Key': targetApiKey },
        timeout: 10000,
      });
      const existingReasons = targetResponse.data.reasons || [];

      for (const reason of existingReasons) {
        try {
          const deleteUrl = new URL(`/api/moderation/rejection-reasons/${reason.id}`, targetBot.apiUrl).toString();
          await axios.delete(deleteUrl, {
            headers: { 'X-Dashboard-API-Key': targetApiKey },
            timeout: 10000,
          });
        } catch {
          // Some reasons may not be deletable (in use) — skip
        }
      }
    }

    // 3. Create reasons on target bot (only active ones)
    const activeReasons = sourceReasons.filter(r => r.isActive);
    const results: { text: string; success: boolean; error?: string }[] = [];

    for (const reason of activeReasons) {
      try {
        const createUrl = new URL('/api/moderation/rejection-reasons', targetBot.apiUrl).toString();
        await axios.post(createUrl, { text: reason.text }, {
          headers: { 'X-Dashboard-API-Key': targetApiKey },
          timeout: 10000,
        });
        results.push({ text: reason.text, success: true });
      } catch (err: any) {
        const errorMsg = err.response?.data?.error || err.message || 'Failed';
        results.push({ text: reason.text, success: false, error: errorMsg });
      }
    }

    const succeeded = results.filter(r => r.success).length;
    const failed = results.filter(r => !r.success).length;

    res.json({
      success: true,
      results,
      summary: { total: activeReasons.length, succeeded, failed },
      sourceBotName: sourceBot.lobbyName || sourceBot.name,
      targetBotName: targetBot.lobbyName || targetBot.name,
    });
  } catch (error: any) {
    console.error('[CrossBotRules] Error copying rejection reasons:', error);
    res.status(500).json({ error: error.message || 'Failed to copy rejection reasons' });
  }
});

export default router;
