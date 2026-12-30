// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Dashboard Authentication Routes
 * Multi-step auth flow: check-admin -> send-otp -> verify-otp -> register/login
 */

import { Router, Request, Response } from 'express';
import bcrypt from 'bcrypt';
import {
  createToken,
  createPreAuthToken,
  createMfaPendingToken,
  createMfaVerifiedToken,
  setSessionCookie,
  clearSessionCookie,
  verifyToken,
  createWsTicket,
  requireAuth,
  isDashboardAdmin,
} from '../middleware/auth.js';
import { config } from '../config.js';
import { authRateLimiter, apiRateLimiter, resetRateLimit } from '../middleware/rateLimit.js';
import { csrfProtection } from '../middleware/csrf.js';
import { logAuditEvent } from '../services/auditLogService.js';
import { findAdminBots } from '../services/botAdminVerificationService.js';
import { generateAndSendOtp, verifyOtp } from '../services/otpService.js';
import { DashboardAdminModel, AdminMfaModel } from '../db/models.js';

const router = Router();

const BCRYPT_ROUNDS = 12;
const USERNAME_REGEX = /^[a-zA-Z0-9_]{3,30}$/;

/**
 * POST /api/auth/check-admin
 * Check if a Telegram ID is an admin in any registered bot
 */
router.post('/check-admin', authRateLimiter, csrfProtection, async (req: Request, res: Response) => {
  try {
    const { telegramId } = req.body;

    if (!telegramId || typeof telegramId !== 'number') {
      res.status(400).json({ error: 'Valid telegramId (number) is required' });
      return;
    }

    const bots = await findAdminBots(telegramId);
    const existingAdmin = await DashboardAdminModel.findById(telegramId, { isActive: 1, passwordHash: 1 }).lean();

    // Super-admin can always proceed even without being admin in any bot
    const isSuperAdmin = config.superAdminId === telegramId;
    const found = bots.length > 0 || isSuperAdmin || existingAdmin?.isActive === true;

    // Only count as "registered" if they have a password set
    const isRegistered = existingAdmin?.isActive === true && !!existingAdmin.passwordHash;

    res.json({
      found,
      bots: bots.map(b => ({ botId: b.botId, botName: b.botName })),
      isRegistered,
    });
  } catch (error) {
    console.error('[Auth] check-admin error:', error);
    res.status(500).json({ error: 'Failed to check admin status' });
  }
});

/**
 * POST /api/auth/send-otp
 * Send a one-time password to a user via a specific bot
 */
router.post('/send-otp', authRateLimiter, csrfProtection, async (req: Request, res: Response) => {
  try {
    const { telegramId, botId } = req.body;

    if (!telegramId || typeof telegramId !== 'number') {
      res.status(400).json({ error: 'Valid telegramId (number) is required' });
      return;
    }

    if (!botId || typeof botId !== 'string') {
      res.status(400).json({ error: 'Valid botId (string) is required' });
      return;
    }

    const result = await generateAndSendOtp(telegramId, botId, 'registration');
    res.json({ sent: result.sent, error: result.error });
  } catch (error) {
    console.error('[Auth] send-otp error:', error);
    res.status(500).json({ error: 'Failed to send OTP' });
  }
});

/**
 * POST /api/auth/verify-otp
 * Verify an OTP code and issue a short-lived pre-auth cookie
 */
router.post('/verify-otp', authRateLimiter, csrfProtection, async (req: Request, res: Response) => {
  try {
    const { telegramId, code } = req.body;

    if (!telegramId || typeof telegramId !== 'number') {
      res.status(400).json({ error: 'Valid telegramId (number) is required' });
      return;
    }

    if (!code || typeof code !== 'string') {
      res.status(400).json({ error: 'Verification code is required' });
      return;
    }

    const result = await verifyOtp(telegramId, code, 'registration');

    if (!result.valid) {
      res.json({ verified: false, isRegistered: false, error: result.error });
      return;
    }

    // OTP verified - create short-lived pre-auth cookie (10 min)
    const preAuthToken = createPreAuthToken(telegramId);
    setSessionCookie(res, preAuthToken);

    // Check if already fully registered (has password set)
    const existingAdmin = await DashboardAdminModel.findById(telegramId, { isActive: 1, passwordHash: 1 }).lean();

    resetRateLimit('auth', req);

    res.json({
      verified: true,
      isRegistered: existingAdmin?.isActive === true && !!existingAdmin.passwordHash,
    });
  } catch (error) {
    console.error('[Auth] verify-otp error:', error);
    res.status(500).json({ error: 'Failed to verify OTP' });
  }
});

/**
 * POST /api/auth/register
 * Register a new dashboard admin (requires pre-auth cookie with otpVerified=true)
 */
router.post('/register', authRateLimiter, csrfProtection, async (req: Request, res: Response) => {
  try {
    // Verify pre-auth token
    const token = req.cookies?.dashboard_session;
    if (!token) {
      res.status(401).json({ error: 'OTP verification required first' });
      return;
    }

    const payload = verifyToken(token);
    if (!payload || !payload.otpVerified) {
      clearSessionCookie(res);
      res.status(401).json({ error: 'Invalid or expired pre-auth session. Please verify OTP again.' });
      return;
    }

    const telegramId = payload.telegramId;
    const { username, password } = req.body;

    // Validate username
    if (!username || typeof username !== 'string' || !USERNAME_REGEX.test(username)) {
      res.status(400).json({ error: 'Username must be 3-30 characters, alphanumeric and underscores only' });
      return;
    }

    // Validate password
    if (!password || typeof password !== 'string' || password.length < 8) {
      res.status(400).json({ error: 'Password must be at least 8 characters' });
      return;
    }

    // Check if already fully registered (has password)
    const existing = await DashboardAdminModel.findById(telegramId).lean();
    if (existing && existing.passwordHash) {
      res.status(409).json({ error: 'Account already registered. Please login instead.' });
      return;
    }

    // Check username uniqueness (exclude the user's own bootstrapped record)
    const usernameExists = await DashboardAdminModel.findOne({
      username: username.toLowerCase(),
      _id: { $ne: telegramId },
    }).lean();
    if (usernameExists) {
      res.status(409).json({ error: 'Username is already taken' });
      return;
    }

    // Hash password
    const passwordHash = await bcrypt.hash(password, BCRYPT_ROUNDS);

    // Determine super admin status
    const isSuperAdmin = config.superAdminId === telegramId;

    // Create or update admin record (may exist from bootstrap)
    const now = Date.now();
    let admin;
    if (existing) {
      // Update bootstrapped record with credentials
      await DashboardAdminModel.updateOne({ _id: telegramId }, {
        $set: {
          username: username.toLowerCase(),
          displayName: username,
          passwordHash,
          registeredAt: now,
        },
      });
      admin = await DashboardAdminModel.findById(telegramId).lean();
    } else {
      admin = await DashboardAdminModel.create({
        _id: telegramId,
        username: username.toLowerCase(),
        displayName: username,
        passwordHash,
        isSuperAdmin,
        isActive: true,
        registeredAt: now,
        botPermissions: [],
      });
    }

    // Create full session token (24h) - minimal payload to stay under cookie size limit
    const sessionPayload = {
      telegramId,
      username: admin.username,
      displayName: admin.displayName,
      isSuperAdmin: admin.isSuperAdmin,
    };

    const sessionToken = createToken(sessionPayload);
    setSessionCookie(res, sessionToken);

    resetRateLimit('auth', req);

    await logAuditEvent({
      event: 'admin_registered',
      userTelegramId: telegramId,
      ipAddress: req.ip,
      severity: 'info',
      data: { username: admin.username, isSuperAdmin },
    });

    res.json({
      success: true,
      user: {
        telegramId,
        username: admin.username,
        displayName: admin.displayName,
        isSuperAdmin: admin.isSuperAdmin,
        botPermissions: admin.botPermissions?.map(bp => ({ botId: bp.botId, permissions: bp.permissions })) || [],
      },
    });
  } catch (error) {
    console.error('[Auth] register error:', error);
    res.status(500).json({ error: 'Registration failed' });
  }
});

/**
 * POST /api/auth/login
 * Login with username and password
 */
router.post('/login', authRateLimiter, csrfProtection, async (req: Request, res: Response) => {
  try {
    const { username, password } = req.body;

    if (!username || typeof username !== 'string') {
      res.status(400).json({ error: 'Username is required' });
      return;
    }

    if (!password || typeof password !== 'string') {
      res.status(400).json({ error: 'Password is required' });
      return;
    }

    // Find admin by username
    const admin = await DashboardAdminModel.findOne({ username: username.toLowerCase() }).lean();
    if (!admin) {
      res.status(401).json({ error: 'Invalid username or password' });
      return;
    }

    // Check if active
    if (!admin.isActive) {
      await logAuditEvent({
        event: 'admin_login_failed',
        userTelegramId: admin._id,
        ipAddress: req.ip,
        severity: 'warning',
        data: { reason: 'account_inactive', username: admin.username },
      });
      res.status(403).json({ error: 'Account is deactivated' });
      return;
    }

    // Verify password
    const passwordValid = await bcrypt.compare(password, admin.passwordHash);
    if (!passwordValid) {
      await logAuditEvent({
        event: 'admin_login_failed',
        userTelegramId: admin._id,
        ipAddress: req.ip,
        severity: 'warning',
        data: { reason: 'invalid_password', username: admin.username },
      });
      res.status(401).json({ error: 'Invalid username or password' });
      return;
    }

    // JWT payload: keep it minimal to stay under 4KB cookie limit
    // Permissions are looked up server-side, returned in session/login response only
    const tokenPayload = {
      telegramId: admin._id,
      username: admin.username,
      displayName: admin.displayName,
      isSuperAdmin: admin.isSuperAdmin,
    };

    const fullBotPermissions = admin.botPermissions.map(bp => ({
      botId: bp.botId,
      permissions: bp.permissions,
    }));

    // Check if MFA is enabled (TOTP or WebAuthn)
    const mfaRecord = await AdminMfaModel.findById(admin._id, { totpEnabled: 1, webauthnEnabled: 1 }).lean();
    const mfaEnabled = mfaRecord?.totpEnabled === true || mfaRecord?.webauthnEnabled === true;

    if (mfaEnabled) {
      // Create short-lived MFA pending token
      const mfaToken = createMfaPendingToken(tokenPayload);
      setSessionCookie(res, mfaToken);

      res.json({
        success: true,
        mfaRequired: true,
        mfaMethods: {
          totp: mfaRecord?.totpEnabled === true,
          webauthn: mfaRecord?.webauthnEnabled === true,
        },
        user: {
          telegramId: admin._id,
          username: admin.username,
          displayName: admin.displayName,
          isSuperAdmin: admin.isSuperAdmin,
          botPermissions: fullBotPermissions,
        },
      });
      return;
    }

    // No MFA - create full session
    const sessionToken = createToken(tokenPayload);
    setSessionCookie(res, sessionToken);

    resetRateLimit('auth', req);

    // Update last login
    await DashboardAdminModel.updateOne({ _id: admin._id }, { $set: { lastLoginAt: Date.now() } });

    await logAuditEvent({
      event: 'admin_login_success',
      userTelegramId: admin._id,
      ipAddress: req.ip,
      severity: 'info',
      data: { username: admin.username },
    });

    res.json({
      success: true,
      user: {
        telegramId: admin._id,
        username: admin.username,
        displayName: admin.displayName,
        isSuperAdmin: admin.isSuperAdmin,
        botPermissions: fullBotPermissions,
      },
    });
  } catch (error) {
    console.error('[Auth] login error:', error);
    res.status(500).json({ error: 'Login failed' });
  }
});

/**
 * POST /api/auth/mfa-verify
 * Verify MFA code and upgrade token to full access
 */
router.post('/mfa-verify', authRateLimiter, csrfProtection, async (req: Request, res: Response) => {
  const token = req.cookies?.dashboard_session;

  if (!token) {
    res.status(401).json({ error: 'No session' });
    return;
  }

  const payload = verifyToken(token);
  if (!payload) {
    clearSessionCookie(res);
    res.status(401).json({ error: 'Invalid session' });
    return;
  }

  // Confirm user is still active
  const isActive = await isDashboardAdmin(payload.telegramId);
  if (!isActive) {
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

  const { token: mfaToken, recoveryCode, webauthnResponse } = req.body;

  // Helper to issue verified token on success
  const issueVerifiedToken = async (extra?: Record<string, any>) => {
    const verifiedToken = createMfaVerifiedToken({
      telegramId: payload.telegramId,
      username: payload.username,
      displayName: payload.displayName,
      isSuperAdmin: payload.isSuperAdmin,
    });

    resetRateLimit('auth', req);
    setSessionCookie(res, verifiedToken);
    await DashboardAdminModel.updateOne({ _id: payload.telegramId }, { $set: { lastLoginAt: Date.now() } });
    res.json({ success: true, ...extra });
  };

  // Try WebAuthn passkey if provided
  if (webauthnResponse && typeof webauthnResponse === 'object') {
    const { completeAuthentication } = await import('../services/webauthnService.js');
    const result = await completeAuthentication(payload.telegramId, webauthnResponse);
    if (result.verified) {
      await issueVerifiedToken();
      return;
    }
  }

  // Try TOTP
  if (mfaToken && typeof mfaToken === 'string' && /^\d{6}$/.test(mfaToken)) {
    const { verifyMfaToken } = await import('../services/totpService.js');
    if (await verifyMfaToken(payload.telegramId, mfaToken)) {
      await issueVerifiedToken();
      return;
    }
  }

  // Try recovery code if provided
  if (recoveryCode && typeof recoveryCode === 'string') {
    const { useRecoveryCode } = await import('../services/totpService.js');
    if (await useRecoveryCode(payload.telegramId, recoveryCode)) {
      await issueVerifiedToken({ usedRecoveryCode: true });
      return;
    }
  }

  res.status(401).json({ error: 'Invalid verification code' });
});

/**
 * GET /api/auth/session
 * Get current session information
 */
router.get('/session', apiRateLimiter, async (req: Request, res: Response) => {
  const token = req.cookies?.dashboard_session;

  if (!token) {
    res.json({ authenticated: false });
    return;
  }

  const payload = verifyToken(token);
  if (!payload) {
    clearSessionCookie(res);
    res.json({ authenticated: false });
    return;
  }

  // Pre-auth tokens (otpVerified) are not full sessions
  if (payload.otpVerified && !payload.username) {
    res.json({ authenticated: false, otpVerified: true });
    return;
  }

  // Verify user is still active
  const isActive = await isDashboardAdmin(payload.telegramId);
  if (!isActive) {
    clearSessionCookie(res);
    res.json({ authenticated: false });
    return;
  }

  // Fetch full admin record for permissions (not stored in JWT to keep cookie small)
  const adminRecord = await DashboardAdminModel.findById(payload.telegramId, {
    botPermissions: 1, isSuperAdmin: 1, displayName: 1, username: 1,
  }).lean();

  // Check which MFA methods are enabled (for MFA modal method selection)
  let mfaMethods: { totp: boolean; webauthn: boolean } | undefined;
  if (payload.mfaRequired && !payload.mfaVerified) {
    const mfaRecord = await AdminMfaModel.findById(payload.telegramId, { totpEnabled: 1, webauthnEnabled: 1 }).lean();
    mfaMethods = {
      totp: mfaRecord?.totpEnabled === true,
      webauthn: mfaRecord?.webauthnEnabled === true,
    };
  }

  res.json({
    authenticated: true,
    mfaRequired: payload.mfaRequired || false,
    mfaVerified: payload.mfaVerified || !payload.mfaRequired,
    mfaMethods,
    user: {
      telegramId: payload.telegramId,
      username: adminRecord?.username || payload.username,
      displayName: adminRecord?.displayName || payload.displayName,
      isSuperAdmin: adminRecord?.isSuperAdmin ?? payload.isSuperAdmin,
      botPermissions: adminRecord?.botPermissions?.map(bp => ({
        botId: bp.botId,
        permissions: bp.permissions,
      })) || [],
    },
  });
});

/**
 * POST /api/auth/ws-ticket
 * Get a short-lived ticket for WebSocket authentication
 * Replaces non-httpOnly cookie approach
 */
router.post('/ws-ticket', requireAuth, (_req: Request, res: Response) => {
  const ticket = createWsTicket(_req.dashboardUser!.telegramId);
  res.json({ ticket });
});

/**
 * POST /api/auth/change-password
 * Change the current user's password
 */
router.post('/change-password', requireAuth, csrfProtection, async (req: Request, res: Response) => {
  try {
    const { currentPassword, newPassword } = req.body;
    const telegramId = req.dashboardUser!.telegramId;

    if (!currentPassword || typeof currentPassword !== 'string') {
      res.status(400).json({ error: 'Current password is required' });
      return;
    }

    if (!newPassword || typeof newPassword !== 'string' || newPassword.length < 8) {
      res.status(400).json({ error: 'New password must be at least 8 characters' });
      return;
    }

    const admin = await DashboardAdminModel.findById(telegramId).lean();
    if (!admin) {
      res.status(404).json({ error: 'Account not found' });
      return;
    }

    // Verify current password
    const valid = await bcrypt.compare(currentPassword, admin.passwordHash);
    if (!valid) {
      res.status(401).json({ error: 'Current password is incorrect' });
      return;
    }

    // Hash and update
    const passwordHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
    await DashboardAdminModel.updateOne({ _id: telegramId }, { $set: { passwordHash } });

    await logAuditEvent({
      event: 'admin_password_changed',
      userTelegramId: telegramId,
      ipAddress: req.ip,
      severity: 'info',
    });

    res.json({ success: true });
  } catch (error) {
    console.error('[Auth] change-password error:', error);
    res.status(500).json({ error: 'Failed to change password' });
  }
});

/**
 * PUT /api/auth/profile
 * Update the current user's display name
 */
router.put('/profile', requireAuth, csrfProtection, async (req: Request, res: Response) => {
  try {
    const { displayName } = req.body;
    const telegramId = req.dashboardUser!.telegramId;

    if (!displayName || typeof displayName !== 'string' || displayName.length < 1 || displayName.length > 50) {
      res.status(400).json({ error: 'Display name must be 1-50 characters' });
      return;
    }

    await DashboardAdminModel.updateOne({ _id: telegramId }, { $set: { displayName } });

    res.json({ success: true });
  } catch (error) {
    console.error('[Auth] profile error:', error);
    res.status(500).json({ error: 'Failed to update profile' });
  }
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
