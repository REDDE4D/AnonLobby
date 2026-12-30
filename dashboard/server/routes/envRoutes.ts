// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Environment Management Routes
 * Manage environment variables for managed bots
 */

import { Router, Request, Response } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { csrfProtection } from '../middleware/csrf.js';
import { requireManagedBot } from '../middleware/botValidation.js';
import { requirePermission } from '../middleware/permissions.js';
import {
  getEnvSchema,
  getEnvValues,
  validateEnvChanges,
  updateEnvValues,
  getEnvChangesHistory,
} from '../services/envManagementService.js';

const router = Router();

// All routes require authentication + environment.manage permission
router.use(requireAuth);
router.use(requirePermission('environment.manage'));

/**
 * GET /api/bots/:id/environment-schema
 * Get full metadata for all environment variables
 */
router.get('/:id/environment-schema', (req: Request, res: Response) => {
  try {
    const schema = getEnvSchema();
    res.json({ schema });
  } catch (error: any) {
    console.error('[envRoutes] Error fetching schema:', error);
    res.status(500).json({ error: error.message || 'Failed to fetch schema' });
  }
});

/**
 * GET /api/bots/:id/environment
 * Get current environment variable values (sensitive values masked)
 * Requires bot to be managed
 */
router.get('/:id/environment', requireManagedBot, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const environment = await getEnvValues(id);
    res.json({ environment });
  } catch (error: any) {
    console.error('[envRoutes] Error fetching environment:', error);
    res.status(500).json({ error: error.message || 'Failed to fetch environment' });
  }
});

/**
 * POST /api/bots/:id/validate-environment
 * Pre-validate environment variable changes without applying
 */
router.post('/:id/validate-environment', csrfProtection, (req: Request, res: Response) => {
  try {
    const { updates } = req.body;

    if (!updates || typeof updates !== 'object') {
      return res.status(400).json({ error: 'Invalid updates object' });
    }

    const validation = validateEnvChanges(updates);
    res.json(validation);
  } catch (error: any) {
    console.error('[envRoutes] Error validating environment:', error);
    res.status(500).json({ error: error.message || 'Validation failed' });
  }
});

/**
 * PUT /api/bots/:id/environment
 * Update environment variables
 * Requires bot to be managed
 * CSRF protected - sensitive operation
 */
router.put('/:id/environment', requireManagedBot, csrfProtection, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { updates, performRestart = false } = req.body;

    if (!updates || typeof updates !== 'object') {
      return res.status(400).json({ error: 'Invalid updates object' });
    }

    // Get user's Telegram ID from session
    const telegramId = (req as any).dashboardUser?.telegramId;
    if (!telegramId) {
      return res.status(401).json({ error: 'User not authenticated' });
    }

    const result = await updateEnvValues(id, updates, performRestart, telegramId);

    if (!result.success) {
      return res.status(400).json(result);
    }

    res.json(result);
  } catch (error: any) {
    console.error('[envRoutes] Error updating environment:', error);
    res.status(500).json({ error: error.message || 'Failed to update environment' });
  }
});

/**
 * GET /api/bots/:id/env-changes-history
 * Get environment change audit log
 */
router.get('/:id/env-changes-history', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const limit = parseInt(req.query.limit as string) || 50;

    const history = await getEnvChangesHistory(id, limit);
    res.json({ history });
  } catch (error: any) {
    console.error('[envRoutes] Error fetching history:', error);
    res.status(500).json({ error: error.message || 'Failed to fetch history' });
  }
});

export default router;
