/**
 * Auth API Client
 * Authentication, MFA, and session management endpoints.
 */

import { api } from './apiBase';
import type { SessionUser } from '../types';

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

export async function loginWithTelegram(authData: {
  id: number;
  first_name: string;
  last_name?: string;
  username?: string;
  photo_url?: string;
  auth_date: number;
  hash: string;
}): Promise<{ success: boolean; user: SessionUser; mfaRequired?: boolean }> {
  const { data } = await api.post('/auth/telegram', authData);
  return data;
}

export async function loginWithTelegramId(telegramId: string): Promise<{ success: boolean; user: SessionUser; mfaRequired?: boolean }> {
  const { data } = await api.post('/auth/local', { telegramId });
  return data;
}

export async function getSession(): Promise<{ authenticated: boolean; user?: SessionUser; mfaRequired?: boolean; mfaVerified?: boolean }> {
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

export async function verifyMfa(token: string, recoveryCode?: string): Promise<{ success: boolean }> {
  const { data } = await api.post('/auth/mfa-verify', {
    token: token || undefined,
    recoveryCode: recoveryCode || undefined,
  });
  return data;
}

export async function getMfaStatus(): Promise<{ enabled: boolean; recoveryCodeCount: number }> {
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
