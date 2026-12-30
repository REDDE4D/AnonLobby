// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Auth API Client
 * Multi-step auth flow: check-admin → send-otp → verify-otp → register/login
 */

import { api } from './apiBase';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface AdminBot {
  botId: string;
  botName: string;
}

export interface CheckAdminResult {
  found: boolean;
  bots: AdminBot[];
  isRegistered: boolean;
}

export interface OtpResult {
  sent: boolean;
  error?: string;
}

export interface VerifyOtpResult {
  verified: boolean;
  isRegistered: boolean;
  error?: string;
}

export interface AuthUser {
  telegramId: number;
  username: string;
  displayName: string;
  isSuperAdmin: boolean;
  botPermissions: { botId: string; permissions: string[] }[];
}

export interface MfaMethods {
  totp: boolean;
  webauthn: boolean;
}

export interface AuthResult {
  success: boolean;
  mfaRequired?: boolean;
  mfaMethods?: MfaMethods;
  user?: AuthUser;
  error?: string;
}

export interface SessionResult {
  authenticated: boolean;
  mfaRequired?: boolean;
  mfaVerified?: boolean;
  mfaMethods?: MfaMethods;
  user?: AuthUser;
}

// ---------------------------------------------------------------------------
// Multi-step Auth Flow
// ---------------------------------------------------------------------------

/** Step 1: Check if Telegram ID is admin in any bot */
export async function checkAdmin(telegramId: number): Promise<CheckAdminResult> {
  const { data } = await api.post('/auth/check-admin', { telegramId });
  return data;
}

/** Step 2: Send OTP code via selected bot */
export async function sendOtp(telegramId: number, botId: string): Promise<OtpResult> {
  const { data } = await api.post('/auth/send-otp', { telegramId, botId });
  return data;
}

/** Step 3: Verify OTP code */
export async function verifyOtpCode(telegramId: number, code: string): Promise<VerifyOtpResult> {
  const { data } = await api.post('/auth/verify-otp', { telegramId, code });
  return data;
}

/** Step 4a: Register new account (first-time login) */
export async function registerAccount(username: string, password: string): Promise<AuthResult> {
  const { data } = await api.post('/auth/register', { username, password });
  return data;
}

/** Step 4b: Login with credentials (returning user) */
export async function loginWithCredentials(username: string, password: string): Promise<AuthResult> {
  const { data } = await api.post('/auth/login', { username, password });
  return data;
}

// ---------------------------------------------------------------------------
// Session & Auth
// ---------------------------------------------------------------------------

export async function getSession(): Promise<SessionResult> {
  try {
    const { data } = await api.get('/auth/session');
    return data;
  } catch {
    return { authenticated: false };
  }
}

export async function logout(): Promise<void> {
  await api.post('/auth/logout');
}

// ---------------------------------------------------------------------------
// MFA
// ---------------------------------------------------------------------------

export async function verifyMfa(token?: string, recoveryCode?: string, webauthnResponse?: any): Promise<{ success: boolean }> {
  const { data } = await api.post('/auth/mfa-verify', {
    token: token || undefined,
    recoveryCode: recoveryCode || undefined,
    webauthnResponse: webauthnResponse || undefined,
  });
  return data;
}

export interface MfaStatus {
  enabled: boolean;
  totpEnabled: boolean;
  webauthnEnabled: boolean;
  webauthnCredentialCount: number;
  recoveryCodeCount: number;
}

export async function getMfaStatus(): Promise<MfaStatus> {
  const { data } = await api.get('/mfa/status');
  return data;
}

export async function startMfaSetup(): Promise<{ qrCode: string; manualEntry: string }> {
  const { data } = await api.post('/mfa/setup');
  return data;
}

export async function completeMfaSetup(token: string): Promise<{ success: boolean; recoveryCodes: string[] }> {
  const { data } = await api.post('/mfa/verify-setup', { token });
  return data;
}

export async function disableMfa(token: string): Promise<{ success: boolean }> {
  const { data } = await api.delete('/mfa', { data: { token } });
  return data;
}

export async function regenerateMfaRecoveryCodes(token: string): Promise<{ success: boolean; recoveryCodes: string[] }> {
  const { data } = await api.post('/mfa/regenerate-codes', { token });
  return data;
}

// ---------------------------------------------------------------------------
// Session management
// ---------------------------------------------------------------------------

export interface SessionInfo {
  id: string;
  ipAddress: string | null;
  userAgent: string | null;
  deviceName: string | null;
  createdAt: number;
  lastActiveAt: number;
  expiresAt: number;
  isCurrent: boolean;
}

export async function getSessions(): Promise<{ sessions: SessionInfo[] }> {
  const { data } = await api.get('/sessions');
  return data;
}

export async function revokeSession(sessionId: string): Promise<{ success: boolean }> {
  const { data } = await api.delete(`/sessions/${sessionId}`);
  return data;
}

export async function revokeAllOtherSessions(): Promise<{ success: boolean; revokedCount: number }> {
  const { data } = await api.post('/sessions/revoke-all');
  return data;
}

// ---------------------------------------------------------------------------
// WebAuthn / Passkey
// ---------------------------------------------------------------------------

export interface WebAuthnCredentialInfo {
  _id: string;
  telegramId: number;
  counter: number;
  deviceType: string;
  backedUp: boolean;
  transports: string[];
  friendlyName: string;
  createdAt: number;
  lastUsedAt?: number;
}

export async function getWebAuthnCredentials(): Promise<{ credentials: WebAuthnCredentialInfo[] }> {
  const { data } = await api.get('/mfa/webauthn/credentials');
  return data;
}

export async function getWebAuthnRegistrationOptions(): Promise<any> {
  const { data } = await api.post('/mfa/webauthn/register-options');
  return data;
}

export async function verifyWebAuthnRegistration(response: any, friendlyName: string): Promise<{ verified: boolean }> {
  const { data } = await api.post('/mfa/webauthn/register-verify', { response, friendlyName });
  return data;
}

export async function getWebAuthnAuthOptions(): Promise<any> {
  const { data } = await api.post('/mfa/webauthn/auth-options');
  return data;
}

export async function verifyWebAuthnAuth(response: any): Promise<{ verified: boolean }> {
  const { data } = await api.post('/mfa/webauthn/auth-verify', { response });
  return data;
}
