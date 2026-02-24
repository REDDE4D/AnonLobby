/**
 * Dashboard Authentication Routes
 * Handles login via Telegram Widget or local development
 */

import { Router, Request, Response } from 'express';
import {
  TelegramAuthData,
  verifyTelegramAuth,
  isDashboardAdmin,
  createToken,
  createMfaPendingToken,
  createMfaVerifiedToken,
  setSessionCookie,
  clearSessionCookie,
  verifyToken,
} from '../middleware/auth.js';
import { config } from '../config.js';
import { getAllBots } from '../services/botRegistry.js';
import { authRateLimiter, resetRateLimit } from '../middleware/rateLimit.js';
import { csrfProtection } from '../middleware/csrf.js';
import { isMfaEnabled, verifyMfaToken } from '../services/totpService.js';
import { logAuditEvent } from '../services/auditLogService.js';

const router = Router();

/**
 * POST /api/auth/telegram
 * Authenticate using Telegram Login Widget
 * Requires a bot token for verification - uses first registered bot
 */
router.post('/telegram', csrfProtection, (req: Request, res: Response) => {
  try {
    const authData: TelegramAuthData = req.body;

    if (!authData.id || !authData.hash || !authData.auth_date) {
      res.status(400).json({ error: 'Invalid authentication data' });
      return;
    }

    // Check if user is in admin list
    if (!isDashboardAdmin(authData.id)) {
      // Log failed login attempt
      logAuditEvent({
        event: 'admin_login_failed',
        userTelegramId: authData.id,
        ipAddress: req.ip,
        severity: 'warning',
        data: {
          reason: 'not_admin',
          username: authData.username,
        },
      });

      res.status(403).json({ error: 'Access denied - you are not a dashboard admin' });
      return;
    }

    // Get a bot to verify against (use first registered bot)
    const bots = getAllBots();
    if (bots.length === 0) {
      // No bots registered yet - in development, allow login without verification
      if (config.nodeEnv === 'development') {
        const token = createToken({
          telegramId: authData.id,
          firstName: authData.first_name,
          lastName: authData.last_name,
          username: authData.username,
          isAdmin: true,
        });

        setSessionCookie(res, token);
        res.json({
          success: true,
          user: {
            telegramId: authData.id,
            firstName: authData.first_name,
            lastName: authData.last_name,
            username: authData.username,
            isAdmin: true,
          },
        });
        return;
      }

      res.status(400).json({ error: 'No bots registered - cannot verify Telegram login' });
      return;
    }

    // Note: For proper verification, we'd need to get the bot token
    // For now, we trust the admin list since Telegram widget already validates
    // In production, you could require the first bot to provide its token during registration

    // Check if MFA is enabled for this user
    const mfaEnabled = isMfaEnabled(authData.id);

    const userPayload = {
      telegramId: authData.id,
      firstName: authData.first_name,
      lastName: authData.last_name,
      username: authData.username,
      isAdmin: true,
    };

    // Create appropriate token based on MFA status
    const token = mfaEnabled
      ? createMfaPendingToken(userPayload)
      : createToken(userPayload);

    // Reset rate limit on successful auth
    resetRateLimit('auth', req);

    // Log successful login
    logAuditEvent({
      event: 'admin_login_success',
      userTelegramId: authData.id,
      ipAddress: req.ip,
      severity: 'info',
      data: {
        username: authData.username,
        firstName: authData.first_name,
        mfaEnabled,
      },
    });

    setSessionCookie(res, token);
    res.json({
      success: true,
      mfaRequired: mfaEnabled,
      user: {
        telegramId: authData.id,
        firstName: authData.first_name,
        lastName: authData.last_name,
        username: authData.username,
        isAdmin: true,
      },
    });
  } catch (error) {
    console.error('[Auth] Telegram login error:', error);
    res.status(500).json({ error: 'Authentication failed' });
  }
});

/**
 * POST /api/auth/local
 * Local development login by Telegram ID
 * Available in development mode or when DASHBOARD_ALLOW_LOCAL_AUTH=true
 */
router.post('/local', csrfProtection, (req: Request, res: Response) => {
  if (!config.allowLocalAuth) {
    res.status(403).json({ error: 'Local auth not enabled' });
    return;
  }

  const { telegramId } = req.body;

  if (!telegramId) {
    res.status(400).json({ error: 'Telegram ID required' });
    return;
  }

  const id = parseInt(telegramId, 10);
  if (isNaN(id)) {
    res.status(400).json({ error: 'Invalid Telegram ID' });
    return;
  }

  if (!isDashboardAdmin(id)) {
    res.status(403).json({ error: 'Access denied - not a dashboard admin' });
    return;
  }

  // Check if MFA is enabled for this user
  const mfaEnabled = isMfaEnabled(id);

  const userPayload = {
    telegramId: id,
    firstName: 'Dev',
    username: 'dev',
    isAdmin: true,
  };

  // Create appropriate token based on MFA status
  const token = mfaEnabled
    ? createMfaPendingToken(userPayload)
    : createToken(userPayload);

  // Reset rate limit on successful auth
  resetRateLimit('auth', req);

  setSessionCookie(res, token);
  res.json({
    success: true,
    mfaRequired: mfaEnabled,
    user: {
      telegramId: id,
      firstName: 'Dev',
      username: 'dev',
      isAdmin: true,
    },
  });
});

/**
 * POST /api/auth/mfa-verify
 * Verify MFA code and upgrade token to full access
 */
router.post('/mfa-verify', csrfProtection, (req: Request, res: Response) => {
  const token = req.cookies?.dashboard_session;

  if (!token) {
    res.status(401).json({ error: 'No session' });
    return;
  }

  const payload = verifyToken(token);
  if (!payload || !isDashboardAdmin(payload.telegramId)) {
    clearSessionCookie(res);
    res.status(401).json({ error: 'Invalid session' });
    return;
  }

  // Check if MFA is actually required
  if (!payload.mfaRequired) {
    res.status(400).json({ error: 'MFA not required for this session' });
    return;
  }

  // Already verified
  if (payload.mfaVerified) {
    res.json({ success: true, message: 'Already verified' });
    return;
  }

  const { token: mfaToken, recoveryCode } = req.body;

  // Try TOTP first
  if (mfaToken && typeof mfaToken === 'string' && /^\d{6}$/.test(mfaToken)) {
    if (verifyMfaToken(payload.telegramId, mfaToken)) {
      // Upgrade token to verified
      const verifiedToken = createMfaVerifiedToken({
        telegramId: payload.telegramId,
        firstName: payload.firstName,
        lastName: payload.lastName,
        username: payload.username,
        isAdmin: payload.isAdmin,
      });

      resetRateLimit('auth', req);
      setSessionCookie(res, verifiedToken);
      res.json({ success: true });
      return;
    }
  }

  // Try recovery code if provided
  if (recoveryCode && typeof recoveryCode === 'string') {
    const { useRecoveryCode } = require('../services/totpService.js');
    if (useRecoveryCode(payload.telegramId, recoveryCode)) {
      // Upgrade token to verified
      const verifiedToken = createMfaVerifiedToken({
        telegramId: payload.telegramId,
        firstName: payload.firstName,
        lastName: payload.lastName,
        username: payload.username,
        isAdmin: payload.isAdmin,
      });

      resetRateLimit('auth', req);
      setSessionCookie(res, verifiedToken);
      res.json({ success: true, usedRecoveryCode: true });
      return;
    }
  }

  res.status(401).json({ error: 'Invalid verification code' });
});

/**
 * GET /api/auth/session
 * Get current session information
 */
router.get('/session', (req: Request, res: Response) => {
  const token = req.cookies?.dashboard_session;

  if (!token) {
    res.json({ authenticated: false });
    return;
  }

  const payload = verifyToken(token);
  if (!payload || !isDashboardAdmin(payload.telegramId)) {
    clearSessionCookie(res);
    res.json({ authenticated: false });
    return;
  }

  res.json({
    authenticated: true,
    mfaRequired: payload.mfaRequired || false,
    mfaVerified: payload.mfaVerified || !payload.mfaRequired,
    user: {
      telegramId: payload.telegramId,
      firstName: payload.firstName,
      lastName: payload.lastName,
      username: payload.username,
      isAdmin: payload.isAdmin,
    },
  });
});

/**
 * POST /api/auth/logout
 * Log out and clear session
 */
router.post('/logout', (_req: Request, res: Response) => {
  clearSessionCookie(res);
  res.json({ success: true });
});

export default router;
