// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Dashboard MFA Routes
 * Handles 2FA setup, verification, and recovery
 */

import { Router, Request, Response } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { csrfProtection } from '../middleware/csrf.js';
import { sensitiveRateLimiter } from '../middleware/rateLimit.js';
import {
  startMfaSetup,
  completeMfaSetup,
  verifyMfaToken,
  useRecoveryCode,
  isMfaEnabled,
  disableMfa,
  getRecoveryCodeCount,
  regenerateRecoveryCodes,
} from '../services/totpService.js';
import {
  getRegistrationOptions,
  completeRegistration,
  getAuthenticationOptions,
  completeAuthentication,
  getCredentials,
  deleteCredential,
  renameCredential,
  isWebAuthnEnabled,
} from '../services/webauthnService.js';

const router = Router();

// All MFA routes require authentication
router.use(requireAuth);

// In-memory storage for pending MFA setup secrets (expires after 10 minutes)
const pendingSetups = new Map<number, { secret: string; expiresAt: number }>();

// Cleanup expired pending setups
setInterval(() => {
  const now = Date.now();
  for (const [telegramId, setup] of pendingSetups.entries()) {
    if (setup.expiresAt < now) {
      pendingSetups.delete(telegramId);
    }
  }
}, 60000); // Check every minute

/**
 * GET /api/mfa/status
 * Check MFA status for current user
 */
router.get('/status', async (req: Request, res: Response) => {
  const telegramId = req.dashboardUser!.telegramId;

  const totpEnabled = await isMfaEnabled(telegramId);
  const webauthnEnabled = await isWebAuthnEnabled(telegramId);
  const recoveryCodeCount = totpEnabled ? await getRecoveryCodeCount(telegramId) : 0;
  const credentials = webauthnEnabled ? await getCredentials(telegramId) : [];

  res.json({
    enabled: totpEnabled || webauthnEnabled,
    totpEnabled,
    webauthnEnabled,
    webauthnCredentialCount: credentials.length,
    recoveryCodeCount,
  });
});

/**
 * POST /api/mfa/setup
 * Start MFA setup - returns QR code and manual entry key
 */
router.post('/setup', csrfProtection, sensitiveRateLimiter, async (req: Request, res: Response) => {
  const telegramId = req.dashboardUser!.telegramId;

  // Check if MFA is already enabled
  if (await isMfaEnabled(telegramId)) {
    res.status(400).json({ error: 'MFA is already enabled' });
    return;
  }

  try {
    const setup = await startMfaSetup(telegramId);

    // Store the secret temporarily (expires in 10 minutes)
    pendingSetups.set(telegramId, {
      secret: setup.secret,
      expiresAt: Date.now() + 10 * 60 * 1000,
    });

    res.json({
      qrCode: setup.qrCode,
      manualEntry: setup.manualEntry,
    });
  } catch (error) {
    console.error('[MFA] Setup error:', error);
    res.status(500).json({ error: 'Failed to start MFA setup' });
  }
});

/**
 * POST /api/mfa/verify-setup
 * Complete MFA setup by verifying a TOTP code
 */
router.post('/verify-setup', csrfProtection, sensitiveRateLimiter, async (req: Request, res: Response) => {
  const telegramId = req.dashboardUser!.telegramId;
  const { token } = req.body;

  if (!token || typeof token !== 'string' || !/^\d{6}$/.test(token)) {
    res.status(400).json({ error: 'Invalid verification code format' });
    return;
  }

  // Get pending setup
  const pendingSetup = pendingSetups.get(telegramId);
  if (!pendingSetup || pendingSetup.expiresAt < Date.now()) {
    pendingSetups.delete(telegramId);
    res.status(400).json({ error: 'MFA setup expired. Please start again.' });
    return;
  }

  try {
    const result = await completeMfaSetup(telegramId, pendingSetup.secret, token);

    if (!result.success) {
      res.status(400).json({ error: result.error || 'Verification failed' });
      return;
    }

    // Clear pending setup
    pendingSetups.delete(telegramId);

    res.json({
      success: true,
      recoveryCodes: result.recoveryCodes,
      message: 'MFA enabled successfully. Save your recovery codes securely.',
    });
  } catch (error) {
    console.error('[MFA] Verify setup error:', error);
    res.status(500).json({ error: 'Failed to complete MFA setup' });
  }
});

/**
 * POST /api/mfa/verify
 * Verify MFA token during login
 * Note: This is typically called after initial auth but before full session
 */
router.post('/verify', csrfProtection, sensitiveRateLimiter, async (req: Request, res: Response) => {
  const telegramId = req.dashboardUser!.telegramId;
  const { token } = req.body;

  if (!token || typeof token !== 'string' || !/^\d{6}$/.test(token)) {
    res.status(400).json({ error: 'Invalid verification code format' });
    return;
  }

  const isValid = await verifyMfaToken(telegramId, token);

  if (!isValid) {
    res.status(401).json({ error: 'Invalid verification code' });
    return;
  }

  res.json({ success: true });
});

/**
 * POST /api/mfa/recovery
 * Use a recovery code for login
 */
router.post('/recovery', csrfProtection, sensitiveRateLimiter, async (req: Request, res: Response) => {
  const telegramId = req.dashboardUser!.telegramId;
  const { code } = req.body;

  if (!code || typeof code !== 'string') {
    res.status(400).json({ error: 'Recovery code required' });
    return;
  }

  const isValid = await useRecoveryCode(telegramId, code);

  if (!isValid) {
    res.status(401).json({ error: 'Invalid recovery code' });
    return;
  }

  const remainingCodes = await getRecoveryCodeCount(telegramId);

  res.json({
    success: true,
    remainingRecoveryCodes: remainingCodes,
    warning: remainingCodes < 3 ? 'You have few recovery codes remaining. Consider regenerating them.' : undefined,
  });
});

/**
 * POST /api/mfa/regenerate-codes
 * Regenerate recovery codes (requires current TOTP verification)
 */
router.post('/regenerate-codes', csrfProtection, sensitiveRateLimiter, async (req: Request, res: Response) => {
  const telegramId = req.dashboardUser!.telegramId;
  const { token } = req.body;

  if (!token || typeof token !== 'string' || !/^\d{6}$/.test(token)) {
    res.status(400).json({ error: 'Current TOTP code required to regenerate recovery codes' });
    return;
  }

  // Verify current TOTP first
  if (!await verifyMfaToken(telegramId, token)) {
    res.status(401).json({ error: 'Invalid verification code' });
    return;
  }

  const newCodes = await regenerateRecoveryCodes(telegramId);

  if (!newCodes) {
    res.status(400).json({ error: 'MFA is not enabled' });
    return;
  }

  res.json({
    success: true,
    recoveryCodes: newCodes,
    message: 'Recovery codes regenerated. Old codes are no longer valid.',
  });
});

/**
 * DELETE /api/mfa
 * Disable MFA (requires current TOTP verification)
 */
router.delete('/', csrfProtection, sensitiveRateLimiter, async (req: Request, res: Response) => {
  const telegramId = req.dashboardUser!.telegramId;
  const { token } = req.body;

  if (!token || typeof token !== 'string' || !/^\d{6}$/.test(token)) {
    res.status(400).json({ error: 'Current TOTP code required to disable MFA' });
    return;
  }

  // Verify current TOTP first
  if (!await verifyMfaToken(telegramId, token)) {
    res.status(401).json({ error: 'Invalid verification code' });
    return;
  }

  const disabled = await disableMfa(telegramId);

  if (!disabled) {
    res.status(400).json({ error: 'MFA is not enabled or could not be disabled' });
    return;
  }

  res.json({
    success: true,
    message: 'MFA has been disabled',
  });
});

// ============================================================================
// WebAuthn / Passkey Routes
// ============================================================================

/**
 * GET /api/mfa/webauthn/credentials
 * List registered passkeys
 */
router.get('/webauthn/credentials', async (req: Request, res: Response) => {
  const telegramId = req.dashboardUser!.telegramId;
  const credentials = await getCredentials(telegramId);
  res.json({ credentials });
});

/**
 * POST /api/mfa/webauthn/register-options
 * Generate registration challenge for a new passkey
 */
router.post('/webauthn/register-options', csrfProtection, sensitiveRateLimiter, async (req: Request, res: Response) => {
  try {
    const telegramId = req.dashboardUser!.telegramId;
    const username = req.dashboardUser!.username || `user_${telegramId}`;
    const options = await getRegistrationOptions(telegramId, username);
    res.json(options);
  } catch (error) {
    console.error('[MFA] WebAuthn register-options error:', error);
    res.status(500).json({ error: 'Failed to generate registration options' });
  }
});

/**
 * POST /api/mfa/webauthn/register-verify
 * Complete passkey registration
 */
router.post('/webauthn/register-verify', csrfProtection, sensitiveRateLimiter, async (req: Request, res: Response) => {
  try {
    const telegramId = req.dashboardUser!.telegramId;
    const { response, friendlyName } = req.body;

    if (!response) {
      res.status(400).json({ error: 'Registration response required' });
      return;
    }

    const name = typeof friendlyName === 'string' && friendlyName.trim()
      ? friendlyName.trim().slice(0, 50)
      : 'Passkey';

    const result = await completeRegistration(telegramId, response, name);

    if (!result.verified) {
      res.status(400).json({ error: result.error || 'Registration failed' });
      return;
    }

    res.json({ verified: true });
  } catch (error) {
    console.error('[MFA] WebAuthn register-verify error:', error);
    res.status(500).json({ error: 'Failed to complete registration' });
  }
});

/**
 * POST /api/mfa/webauthn/auth-options
 * Generate authentication challenge (used during MFA login)
 */
router.post('/webauthn/auth-options', csrfProtection, async (req: Request, res: Response) => {
  try {
    const telegramId = req.dashboardUser!.telegramId;
    const options = await getAuthenticationOptions(telegramId);

    if (!options) {
      res.status(400).json({ error: 'No passkeys registered' });
      return;
    }

    res.json(options);
  } catch (error) {
    console.error('[MFA] WebAuthn auth-options error:', error);
    res.status(500).json({ error: 'Failed to generate authentication options' });
  }
});

/**
 * POST /api/mfa/webauthn/auth-verify
 * Verify passkey authentication (used during MFA login)
 */
router.post('/webauthn/auth-verify', csrfProtection, sensitiveRateLimiter, async (req: Request, res: Response) => {
  try {
    const telegramId = req.dashboardUser!.telegramId;
    const { response } = req.body;

    if (!response) {
      res.status(400).json({ error: 'Authentication response required' });
      return;
    }

    const result = await completeAuthentication(telegramId, response);

    if (!result.verified) {
      res.status(401).json({ error: result.error || 'Authentication failed' });
      return;
    }

    res.json({ verified: true });
  } catch (error) {
    console.error('[MFA] WebAuthn auth-verify error:', error);
    res.status(500).json({ error: 'Failed to verify authentication' });
  }
});

/**
 * DELETE /api/mfa/webauthn/credentials/:credentialId
 * Remove a passkey
 */
router.delete('/webauthn/credentials/:credentialId', csrfProtection, sensitiveRateLimiter, async (req: Request, res: Response) => {
  try {
    const telegramId = req.dashboardUser!.telegramId;
    const { credentialId } = req.params;

    if (!credentialId) {
      res.status(400).json({ error: 'Credential ID required' });
      return;
    }

    const deleted = await deleteCredential(telegramId, credentialId);

    if (!deleted) {
      res.status(404).json({ error: 'Credential not found' });
      return;
    }

    res.json({ success: true });
  } catch (error) {
    console.error('[MFA] WebAuthn delete credential error:', error);
    res.status(500).json({ error: 'Failed to delete credential' });
  }
});

/**
 * PUT /api/mfa/webauthn/credentials/:credentialId
 * Rename a passkey
 */
router.put('/webauthn/credentials/:credentialId', csrfProtection, async (req: Request, res: Response) => {
  try {
    const telegramId = req.dashboardUser!.telegramId;
    const { credentialId } = req.params;
    const { friendlyName } = req.body;

    if (!credentialId) {
      res.status(400).json({ error: 'Credential ID required' });
      return;
    }

    if (!friendlyName || typeof friendlyName !== 'string' || friendlyName.trim().length === 0) {
      res.status(400).json({ error: 'Name is required' });
      return;
    }

    const renamed = await renameCredential(telegramId, credentialId, friendlyName.trim().slice(0, 50));

    if (!renamed) {
      res.status(404).json({ error: 'Credential not found' });
      return;
    }

    res.json({ success: true });
  } catch (error) {
    console.error('[MFA] WebAuthn rename credential error:', error);
    res.status(500).json({ error: 'Failed to rename credential' });
  }
});

export default router;
