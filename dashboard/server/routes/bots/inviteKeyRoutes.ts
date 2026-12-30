// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Invite key management routes for bot self-registration.
 * Admin-only; called by dashboard UI to generate/list/delete invite keys.
 */

import { Router, Request, Response } from 'express';
import { requireAdmin } from '../../middleware/auth.js';
import {
  generateInviteKey,
  getAllInviteKeys,
  deleteInviteKey,
} from '../../services/inviteKeyService.js';

const router = Router();

/**
 * POST /api/bots/invite-key
 * Generate a new invite key for bot self-registration
 */
router.post('/invite-key', requireAdmin, async (req: Request, res: Response) => {
  try {
    const { expiresInHours = 24 } = req.body;

    // Validate expiration hours (1-168 hours, i.e., 1 hour to 7 days)
    const hours = Math.max(1, Math.min(168, Number(expiresInHours) || 24));

    const inviteKey = await generateInviteKey(req.dashboardUser?.telegramId, hours);

    res.status(201).json({
      key: inviteKey.key,
      expiresAt: inviteKey.expiresAt,
      expiresIn: hours * 60 * 60, // seconds
    });
  } catch (error) {
    console.error('[Bots] Error generating invite key:', error);
    res.status(500).json({ error: 'Failed to generate invite key' });
  }
});

/**
 * GET /api/bots/invite-keys
 * List all invite keys (for admin view)
 */
router.get('/invite-keys', requireAdmin, async (_req: Request, res: Response) => {
  try {
    const keys = await getAllInviteKeys();

    // Don't expose full keys in list, just show prefix
    const safeKeys = keys.map(k => ({
      keyPrefix: k.key.substring(0, 8) + '...',
      createdAt: k.createdAt,
      createdBy: k.createdBy,
      expiresAt: k.expiresAt,
      used: !!k.usedAt,
      usedAt: k.usedAt,
      usedByBotId: k.usedByBotId,
    }));

    res.json({ keys: safeKeys });
  } catch (error) {
    console.error('[Bots] Error listing invite keys:', error);
    res.status(500).json({ error: 'Failed to list invite keys' });
  }
});

/**
 * DELETE /api/bots/invite-key/:key
 * Delete an invite key
 */
router.delete('/invite-key/:key', requireAdmin, async (req: Request, res: Response) => {
  try {
    const deleted = await deleteInviteKey(req.params.key);

    if (!deleted) {
      res.status(404).json({ error: 'Invite key not found' });
      return;
    }

    res.json({ success: true });
  } catch (error) {
    console.error('[Bots] Error deleting invite key:', error);
    res.status(500).json({ error: 'Failed to delete invite key' });
  }
});

export default router;
