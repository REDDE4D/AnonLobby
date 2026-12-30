// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Dashboard Session Routes
 * Handles session listing and revocation
 */

import { Router, Request, Response } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { csrfProtection } from '../middleware/csrf.js';
import { hash } from '../services/encryptionService.js';
import {
  getActiveSessions,
  revokeSession,
  revokeAllSessions,
} from '../services/sessionService.js';

const router = Router();

// All session routes require authentication
router.use(requireAuth);

/**
 * GET /api/sessions
 * Get all active sessions for the current user
 */
router.get('/', async (req: Request, res: Response) => {
  const telegramId = req.dashboardUser!.telegramId;
  const currentToken = req.cookies?.dashboard_session;
  const currentTokenHash = currentToken ? hash(currentToken) : undefined;

  const sessions = await getActiveSessions(telegramId, currentTokenHash);

  res.json({ sessions });
});

/**
 * DELETE /api/sessions/:sessionId
 * Revoke a specific session
 */
router.delete('/:sessionId', csrfProtection, async (req: Request, res: Response) => {
  const telegramId = req.dashboardUser!.telegramId;
  const { sessionId } = req.params;

  // Don't allow revoking current session through this endpoint
  const currentToken = req.cookies?.dashboard_session;
  const currentTokenHash = currentToken ? hash(currentToken) : undefined;
  const sessions = await getActiveSessions(telegramId, currentTokenHash);
  const targetSession = sessions.find(s => s.id === sessionId);

  if (targetSession?.isCurrent) {
    res.status(400).json({ error: 'Cannot revoke current session. Use logout instead.' });
    return;
  }

  const revoked = await revokeSession(telegramId, sessionId);

  if (!revoked) {
    res.status(404).json({ error: 'Session not found' });
    return;
  }

  res.json({ success: true });
});

/**
 * POST /api/sessions/revoke-all
 * Revoke all sessions except the current one
 */
router.post('/revoke-all', csrfProtection, async (req: Request, res: Response) => {
  const telegramId = req.dashboardUser!.telegramId;
  const currentToken = req.cookies?.dashboard_session;
  const currentTokenHash = currentToken ? hash(currentToken) : undefined;

  const revokedCount = await revokeAllSessions(telegramId, currentTokenHash);

  res.json({
    success: true,
    revokedCount,
  });
});

export default router;
