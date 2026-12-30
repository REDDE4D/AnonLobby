// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Telegram Account API Client
 *
 * Manages saved Telethon user-account sessions used to drive @BotFather
 * (one-click bot creation, token replacement). Super-admin only.
 */

import axios from 'axios';
import type { InternalAxiosRequestConfig } from 'axios';

const CSRF_COOKIE_NAME = 'csrf_token';

function getCsrfTokenFromCookie(): string | null {
  const cookies = document.cookie.split(';');
  for (const cookie of cookies) {
    const [name, value] = cookie.trim().split('=');
    if (name === CSRF_COOKIE_NAME) return value;
  }
  return null;
}

const api = axios.create({
  baseURL: '/api/telegram-accounts',
  withCredentials: true,
  headers: { 'Content-Type': 'application/json' },
});

api.interceptors.request.use((config: InternalAxiosRequestConfig) => {
  const method = config.method?.toUpperCase();
  if (method && !['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    const csrfToken = getCsrfTokenFromCookie();
    if (csrfToken) config.headers['X-CSRF-Token'] = csrfToken;
  }
  return config;
});

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    if (error.response?.status === 403 && error.response?.data?.code === 'CSRF_MISSING') {
      await axios.get('/api/csrf-token', { withCredentials: true });
      return api.request(error.config);
    }
    return Promise.reject(error);
  }
);

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type TelegramAccountStatus = 'active' | 'frozen' | 'logged_out' | 'error';

export interface TelegramAccount {
  id: string;
  label: string;
  phoneNumber: string;
  telegramUserId: number;
  status: TelegramAccountStatus;
  statusMessage?: string;
  botsCreatedCount: number;
  botCap: number;
  createdAt: number;
  updatedAt: number;
  lastUsedAt?: number;
}

export interface ApiCredentialsView {
  apiId: number;
  configured: boolean;
  updatedAt: number;
}

// ---------------------------------------------------------------------------
// API credentials
// ---------------------------------------------------------------------------

export async function getApiCredentials(): Promise<ApiCredentialsView | null> {
  const { data } = await api.get('/api-credentials');
  return data.credentials;
}

export async function saveApiCredentials(apiId: number, apiHash: string): Promise<void> {
  await api.put('/api-credentials', { apiId, apiHash });
}

// ---------------------------------------------------------------------------
// Dispute preview account (which account fetches >20MB dispute media)
// ---------------------------------------------------------------------------

export async function getDisputePreviewAccount(): Promise<string | null> {
  const { data } = await api.get('/dispute-preview-account');
  return data.accountId ?? null;
}

export async function saveDisputePreviewAccount(accountId: string | null): Promise<void> {
  await api.put('/dispute-preview-account', { accountId });
}

// ---------------------------------------------------------------------------
// Account CRUD
// ---------------------------------------------------------------------------

export async function listTelegramAccounts(): Promise<TelegramAccount[]> {
  const { data } = await api.get('/accounts');
  return data.accounts;
}

export async function getTelegramAccount(id: string): Promise<TelegramAccount> {
  const { data } = await api.get(`/accounts/${id}`);
  return data.account;
}

export async function deleteTelegramAccount(id: string): Promise<void> {
  await api.delete(`/accounts/${id}`);
}

export async function renameTelegramAccount(id: string, label: string): Promise<void> {
  await api.patch(`/accounts/${id}`, { label });
}

export async function refreshTelegramAccount(id: string): Promise<{
  ok: boolean;
  status?: TelegramAccountStatus;
  authorized?: boolean;
  message?: string;
  error?: string;
}> {
  const { data } = await api.post(`/accounts/${id}/refresh`);
  return data;
}

export interface OwnedBot {
  username: string;
  name: string;
}

export async function listOwnedBots(id: string): Promise<{
  ok: boolean;
  bots?: OwnedBot[];
  message?: string;
  error?: string;
}> {
  const { data } = await api.get(`/accounts/${id}/owned-bots`);
  return data;
}

// ---------------------------------------------------------------------------
// Phone-code login
// ---------------------------------------------------------------------------

export interface StartLoginResult {
  ok: boolean;
  pendingId?: string;
  error?: string;
  message?: string;
  seconds?: number;
}

export async function startPhoneLogin(phone: string): Promise<StartLoginResult> {
  const { data } = await api.post('/login/phone/start', { phone });
  return data;
}

export interface VerifyLoginResult {
  ok: boolean;
  account?: TelegramAccount;
  error?: string;
  message?: string;
}

export async function verifyPhoneLogin(args: {
  pendingId: string;
  code: string;
  password?: string;
  label: string;
  /** Set when re-authenticating an existing saved account; the verify will
   * fail if the resulting telegramUserId doesn't match. */
  expectedTelegramUserId?: number;
}): Promise<VerifyLoginResult> {
  const { data } = await api.post('/login/phone/verify', args);
  return data;
}

export async function cancelPhoneLogin(pendingId: string): Promise<void> {
  await api.post('/login/phone/cancel', { pendingId });
}

// ---------------------------------------------------------------------------
// tdata import
// ---------------------------------------------------------------------------

export async function importFromTdata(args: {
  file: File;
  label: string;
  passcode?: string;
}): Promise<VerifyLoginResult> {
  const form = new FormData();
  form.append('tdataZip', args.file);
  form.append('label', args.label);
  if (args.passcode) form.append('passcode', args.passcode);

  const csrf = getCsrfTokenFromCookie();
  const { data } = await axios.post('/api/telegram-accounts/login/tdata', form, {
    withCredentials: true,
    headers: csrf ? { 'X-CSRF-Token': csrf } : {},
  });
  return data;
}

// ---------------------------------------------------------------------------
// Provisioning helpers
// ---------------------------------------------------------------------------

export interface MintTokenResult {
  ok: boolean;
  token?: string;
  botUsername?: string;
  commandsSet?: boolean;
  commandsError?: string;
  requestId?: string;
  error?: string;
  message?: string;
}

export async function mintBotToken(args: {
  telegramAccountId: string;
  botName: string;
  botUsername: string;
  commands?: { command: string; description: string }[];
  profileId?: string;
}): Promise<MintTokenResult> {
  const csrf = getCsrfTokenFromCookie();
  const { data } = await axios.post('/api/provisioning/mint-token', args, {
    withCredentials: true,
    headers: csrf ? { 'X-CSRF-Token': csrf, 'Content-Type': 'application/json' } : { 'Content-Type': 'application/json' },
  });
  return data;
}

// ---------------------------------------------------------------------------
// Token replacement (on bot detail)
// ---------------------------------------------------------------------------

export type ReplaceTokenMode = 'revoke' | 'newbot' | 'manual';

export interface ReplaceTokenArgs {
  botId: string;
  /** Required for "revoke" and "newbot"; not used for "manual". */
  telegramAccountId?: string;
  restart?: boolean;
  mode?: ReplaceTokenMode;
  // newbot-mode only:
  newBotName?: string;
  newBotUsername?: string;
  profileId?: string;
  // manual-mode only:
  token?: string;
  /** manual-mode only: confirm a deliberate identity repoint to a different bot. */
  allowIdentityChange?: boolean;
}

export async function replaceBotToken(args: ReplaceTokenArgs): Promise<{
  success: boolean;
  mode?: ReplaceTokenMode;
  botUsername?: string;
  restarted?: boolean;
  error?: string;
  code?: string;
}> {
  const csrf = getCsrfTokenFromCookie();
  const body: Record<string, any> = {
    restart: args.restart ?? true,
    mode: args.mode || 'revoke',
  };
  if (args.mode !== 'manual') {
    body.telegramAccountId = args.telegramAccountId;
  }
  if (args.mode === 'newbot') {
    body.newBotName = args.newBotName;
    body.newBotUsername = args.newBotUsername;
    if (args.profileId) body.profileId = args.profileId;
  }
  if (args.mode === 'manual') {
    body.token = args.token;
    if (args.allowIdentityChange) body.allowIdentityChange = true;
  }
  const { data } = await axios.post(
    `/api/bots/${args.botId}/replace-token`,
    body,
    {
      withCredentials: true,
      headers: csrf ? { 'X-CSRF-Token': csrf, 'Content-Type': 'application/json' } : { 'Content-Type': 'application/json' },
    },
  );
  return data;
}
