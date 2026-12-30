// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Bot Profile API Client — reusable bot-settings templates.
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
  baseURL: '/api/bot-profiles',
  withCredentials: true,
  headers: { 'Content-Type': 'application/json' },
});

api.interceptors.request.use((config: InternalAxiosRequestConfig) => {
  const method = config.method?.toUpperCase();
  if (method && !['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    const csrf = getCsrfTokenFromCookie();
    if (csrf) config.headers['X-CSRF-Token'] = csrf;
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
  },
);

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type BotPrivacyMode = 'on' | 'off' | 'unset';
export type BotJoinGroupsMode = 'enable' | 'disable' | 'unset';
export type BotInlineMode = 'enable' | 'disable' | 'unset';

export interface BotCommandSpec {
  command: string;
  description: string;
}

export interface BotProfile {
  id: string;
  label: string;
  name?: string;
  description?: string;
  aboutText?: string;
  commands: BotCommandSpec[];
  privacy: BotPrivacyMode;
  joinGroups: BotJoinGroupsMode;
  inline: BotInlineMode;
  inlinePlaceholder?: string;
  usernamePattern?: string;
  usernameNextNumber?: number;
  suggestedUsername?: string;
  hasPicture: boolean;
  pictureUploadedAt?: number;
  createdAt: number;
  updatedAt: number;
  createdByTelegramId: number;
}

export interface BotProfileInput {
  label: string;
  name?: string;
  description?: string;
  aboutText?: string;
  commands?: BotCommandSpec[];
  privacy?: BotPrivacyMode;
  joinGroups?: BotJoinGroupsMode;
  inline?: BotInlineMode;
  inlinePlaceholder?: string;
  usernamePattern?: string;
  usernameNextNumber?: number;
}

// ---------------------------------------------------------------------------
// CRUD
// ---------------------------------------------------------------------------

export async function listBotProfiles(): Promise<BotProfile[]> {
  const { data } = await api.get('/');
  return data.profiles;
}

export async function getBotProfile(id: string): Promise<BotProfile> {
  const { data } = await api.get(`/${id}`);
  return data.profile;
}

export async function createBotProfile(input: BotProfileInput): Promise<BotProfile> {
  const { data } = await api.post('/', input);
  return data.profile;
}

export async function updateBotProfile(id: string, input: BotProfileInput): Promise<BotProfile> {
  const { data } = await api.put(`/${id}`, input);
  return data.profile;
}

export async function deleteBotProfile(id: string): Promise<void> {
  await api.delete(`/${id}`);
}

// ---------------------------------------------------------------------------
// Picture
// ---------------------------------------------------------------------------

export async function uploadProfilePicture(id: string, file: File): Promise<BotProfile> {
  const form = new FormData();
  form.append('picture', file);
  const csrf = getCsrfTokenFromCookie();
  const { data } = await axios.post(`/api/bot-profiles/${id}/picture`, form, {
    withCredentials: true,
    headers: csrf ? { 'X-CSRF-Token': csrf } : {},
  });
  return data.profile;
}

export async function clearProfilePicture(id: string): Promise<BotProfile> {
  const { data } = await api.delete(`/${id}/picture`);
  return data.profile;
}

export function profilePictureUrl(id: string, cacheBust?: number): string {
  const v = cacheBust ? `?v=${cacheBust}` : '';
  return `/api/bot-profiles/${id}/picture${v}`;
}

// ---------------------------------------------------------------------------
// Apply
// ---------------------------------------------------------------------------

export interface ApplyProfileResult {
  ok: boolean;
  via: 'botfather' | 'bot_api';
  applied: Partial<Record<string, boolean>>;
  errors: Partial<Record<string, string>>;
  message?: string;
}

export async function applyProfileToBot(args: {
  profileId: string;
  botId: string;
  telegramAccountId?: string;
}): Promise<ApplyProfileResult> {
  const { data } = await api.post(`/${args.profileId}/apply`, {
    botId: args.botId,
    telegramAccountId: args.telegramAccountId,
  });
  return data;
}
