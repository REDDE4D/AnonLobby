// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Cross-Bot API Client
 * Ban/preban users and send announcements across multiple connected bots
 */

import { api, getCsrfTokenFromCookie } from './apiBase';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface MultiBanRequest {
  telegramId: number;
  reason?: string;
  durationHours?: number;
  botIds?: string[];
}

export interface MultiBanResult {
  botId: string;
  botName: string;
  lobbyName?: string;
  success: boolean;
  user?: { id: number; alias: string; telegramId: number; username?: string };
  error?: string;
  note?: string;
}

export interface MultiBanResponse {
  results: MultiBanResult[];
  summary: { total: number; succeeded: number; failed: number };
}

export interface MultiPrebanRequest {
  telegramId: number;
  reason: string;
  botIds?: string[];
}

export interface MultiPrebanResult {
  botId: string;
  botName: string;
  lobbyName?: string;
  success: boolean;
  archiveId?: number;
  alias?: string;
  error?: string;
  note?: string;
}

export interface MultiPrebanResponse {
  results: MultiPrebanResult[];
  summary: { total: number; succeeded: number; failed: number };
}

// ---------------------------------------------------------------------------
// API functions
// ---------------------------------------------------------------------------

export async function multiBan(req: MultiBanRequest): Promise<MultiBanResponse> {
  const { data } = await api.post('/cross-bot-moderation/ban', req);
  return data;
}

export async function multiPreban(req: MultiPrebanRequest): Promise<MultiPrebanResponse> {
  const { data } = await api.post('/cross-bot-moderation/preban', req);
  return data;
}

// ---------------------------------------------------------------------------
// Cross-Bot Announcements
// ---------------------------------------------------------------------------

export interface BulkAnnouncementResult {
  botId: string;
  botName: string;
  lobbyName?: string;
  status: 'pending' | 'sending' | 'success' | 'failed';
  jobId?: string;
  error?: string;
}

export interface BulkAnnouncementResponse {
  results: BulkAnnouncementResult[];
  summary: { total: number; succeeded: number; failed: number };
}

export type BulkAnnouncementEvent =
  | { type: 'init'; results: BulkAnnouncementResult[] }
  | { type: 'update'; index: number; result: BulkAnnouncementResult }
  | { type: 'complete'; results: BulkAnnouncementResult[]; summary: { total: number; succeeded: number; failed: number } }
  | { type: 'error'; message: string };

/**
 * Send an announcement across multiple bots with SSE streaming for per-bot status updates.
 */
export async function sendBulkAnnouncement(
  message: string,
  botIds: string[],
  onEvent: (event: BulkAnnouncementEvent) => void,
): Promise<BulkAnnouncementResponse> {
  const baseURL = api.defaults.baseURL || '';
  const url = `${baseURL}/cross-bot-announcements/send`;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  const csrfToken = getCsrfTokenFromCookie();
  if (csrfToken) {
    headers['X-CSRF-Token'] = csrfToken;
  }

  const response = await fetch(url, {
    method: 'POST',
    headers,
    credentials: 'include',
    body: JSON.stringify({ message, botIds }),
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.error || `HTTP ${response.status}`);
  }

  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finalResult: BulkAnnouncementResponse | null = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });

    const parts = buffer.split('\n\n');
    buffer = parts.pop() || '';

    for (const part of parts) {
      const dataLine = part.split('\n').find(l => l.startsWith('data: '));
      if (!dataLine) continue;

      const data = JSON.parse(dataLine.slice(6));
      onEvent(data as BulkAnnouncementEvent);

      if (data.type === 'complete') {
        finalResult = { results: data.results, summary: data.summary };
      } else if (data.type === 'error') {
        throw new Error(data.message);
      }
    }
  }

  if (!finalResult) {
    throw new Error('Announcement stream ended without results');
  }
  return finalResult;
}

// ---------------------------------------------------------------------------
// Cross-Bot User Search
// ---------------------------------------------------------------------------

export interface CrossBotUser {
  id: number;
  telegramId: number;
  username: string | null;
  firstName: string | null;
  lastName: string | null;
  alias: string;
  role: string;
  reputation: number;
  isBanned: boolean;
  isWhitelisted: boolean;
  lastActiveAt: string | null;
  joinedAt: string | null;
  bots: { botId: string; botName: string; lobbyName?: string }[];
}

export interface CrossBotUserSearchResponse {
  users: CrossBotUser[];
  perBot: {
    botId: string;
    botName: string;
    lobbyName?: string;
    resultCount: number;
    archivedCount: number;
    error?: string;
  }[];
  totalResults: number;
  botsSearched: number;
}

export async function searchCrossBotUsers(
  query: string,
  limit?: number
): Promise<CrossBotUserSearchResponse> {
  const { data } = await api.get('/cross-bot-users/search', {
    params: { q: query, limit },
  });
  return data;
}

// ---------------------------------------------------------------------------
// Cross-Bot User Management
// ---------------------------------------------------------------------------

export interface CopyUserRequest {
  telegramId: number;
  sourceBotId: string;
  targetBotId: string;
  overwrite: boolean;
}

export interface CopyUserResponse {
  success: boolean;
  created?: boolean;
  userId?: number;
  error?: string;
  conflict?: { existingUser: { id: number; alias: string; reputation: number } };
  takenBy?: { id: number; telegramId: number };
}

export async function copyUserToBot(req: CopyUserRequest): Promise<CopyUserResponse> {
  const { data } = await api.post('/cross-bot-users/copy', req);
  return data;
}

export interface PermanentDeleteRequest {
  telegramId: number;
  botIds: string[];
}

export interface PermanentDeleteResult {
  botId: string;
  botName: string;
  success: boolean;
  error?: string;
  deletedTables?: Record<string, number>;
}

export interface PermanentDeleteResponse {
  results: PermanentDeleteResult[];
}

export async function permanentDeleteUserCrossBot(req: PermanentDeleteRequest): Promise<PermanentDeleteResponse> {
  const { data } = await api.delete('/cross-bot-users/permanent-delete', { data: req });
  return data;
}
