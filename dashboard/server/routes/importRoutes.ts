// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Bot Import Routes
 * Handle bot conversion and import operations
 */

import { Router, Request, Response } from 'express';
import path from 'path';
import { requireAuth, requireAdmin } from '../middleware/auth.js';
import { csrfProtection } from '../middleware/csrf.js';
import {
  validateBotDirectory,
  detectPm2Processes,
  convertToManaged,
} from '../services/botImportService.js';
import {
  scanServer,
  getScanResults,
  bulkRegister,
} from '../services/serverScanService.js';

const router = Router();

/**
 * Validate an install directory path for safety.
 * Rejects path traversal sequences, non-absolute paths, and null bytes.
 */
function isValidInstallDir(dir: string): { valid: boolean; error?: string } {
  if (!dir || typeof dir !== 'string') {
    return { valid: false, error: 'installDir is required' };
  }
  if (dir.includes('\0')) {
    return { valid: false, error: 'installDir contains invalid characters' };
  }
  if (!path.isAbsolute(dir)) {
    return { valid: false, error: 'installDir must be an absolute path' };
  }
  // Normalize and compare to detect traversal (e.g. /foo/../bar)
  const normalized = path.resolve(dir);
  if (normalized !== path.normalize(dir)) {
    return { valid: false, error: 'installDir contains path traversal sequences' };
  }
  if (/\.\.([/\\]|$)/.test(dir)) {
    return { valid: false, error: 'installDir must not contain ".." segments' };
  }
  if (dir.includes('//')) {
    return { valid: false, error: 'installDir must not contain "//" sequences' };
  }
  return { valid: true };
}

// All routes require authentication + super-admin
router.use(requireAuth);
router.use(requireAdmin);

/**
 * POST /api/bots/:id/validate-directory
 * Pre-validate a bot installation directory before conversion
 */
router.post('/:id/validate-directory', csrfProtection, (req: Request, res: Response) => {
  try {
    const { installDir } = req.body;

    const dirCheck = isValidInstallDir(installDir);
    if (!dirCheck.valid) {
      return res.status(400).json({ error: dirCheck.error });
    }

    const validation = validateBotDirectory(installDir);

    // Also detect PM2 processes if validation passes
    let pm2Processes: any[] = [];
    if (validation.valid) {
      pm2Processes = detectPm2Processes(installDir);
    }

    res.json({
      ...validation,
      pm2Processes,
    });
  } catch (error: any) {
    console.error('[importRoutes] Error validating directory:', error);
    res.status(500).json({ error: error.message || 'Failed to validate directory' });
  }
});

/**
 * POST /api/bots/:id/convert-to-managed
 * Convert an unmanaged bot to managed status
 * CSRF protected - sensitive operation
 */
router.post('/:id/convert-to-managed', csrfProtection, async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const { installDir } = req.body;

    const dirCheck = isValidInstallDir(installDir);
    if (!dirCheck.valid) {
      return res.status(400).json({ error: dirCheck.error });
    }

    // Get user's Telegram ID from session
    const telegramId = (req as any).dashboardUser?.telegramId;
    if (!telegramId) {
      return res.status(401).json({ error: 'User not authenticated' });
    }

    const result = await convertToManaged(id, installDir, telegramId);

    if (!result.success) {
      return res.status(400).json({ error: result.message });
    }

    res.json(result);
  } catch (error: any) {
    console.error('[importRoutes] Error converting bot:', error);
    res.status(500).json({ error: error.message || 'Failed to convert bot' });
  }
});

/**
 * POST /api/bots/scan-server
 * Scan server for bot instances via PM2
 * CSRF protected
 */
router.post('/scan-server', csrfProtection, async (req: Request, res: Response) => {
  try {
    // Get user's Telegram ID from session
    const telegramId = (req as any).dashboardUser?.telegramId;
    if (!telegramId) {
      return res.status(401).json({ error: 'User not authenticated' });
    }

    const results = await scanServer(telegramId);
    res.json(results);
  } catch (error: any) {
    console.error('[importRoutes] Error scanning server:', error);
    res.status(500).json({ error: error.message || 'Failed to scan server' });
  }
});

/**
 * GET /api/bots/scan-results/:scanId
 * Get cached scan results
 */
router.get('/scan-results/:scanId', async (req: Request, res: Response) => {
  try {
    const { scanId } = req.params;

    const results = await getScanResults(scanId);
    if (!results) {
      return res.status(404).json({ error: 'Scan results not found or expired' });
    }

    res.json(results);
  } catch (error: any) {
    console.error('[importRoutes] Error fetching scan results:', error);
    res.status(500).json({ error: error.message || 'Failed to fetch scan results' });
  }
});

/**
 * POST /api/bots/bulk-register
 * Register multiple bots from scan results
 * CSRF protected - sensitive operation
 */
router.post('/bulk-register', csrfProtection, async (req: Request, res: Response) => {
  try {
    const { scanId, selectedBotIds } = req.body;

    if (!scanId || typeof scanId !== 'string') {
      return res.status(400).json({ error: 'scanId is required' });
    }

    if (!Array.isArray(selectedBotIds) || selectedBotIds.length === 0) {
      return res.status(400).json({ error: 'selectedBotIds must be a non-empty array' });
    }

    // Get user's Telegram ID from session
    const telegramId = (req as any).dashboardUser?.telegramId;
    if (!telegramId) {
      return res.status(401).json({ error: 'User not authenticated' });
    }

    const result = await bulkRegister(scanId, selectedBotIds, telegramId);
    res.json(result);
  } catch (error: any) {
    console.error('[importRoutes] Error bulk registering bots:', error);
    res.status(500).json({ error: error.message || 'Failed to bulk register bots' });
  }
});

export default router;
