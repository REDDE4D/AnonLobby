// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * System API Client
 * System health, queues, check-blocked, announcements.
 */

import { getBotApi, getBotId, getCsrfTokenFromCookie } from './apiBase';
import type {
  SystemHealth,
  QueueStats,
  CheckBlockedResponse,
  CheckBlockedProgress,
  BulkActionResponse,
  RecheckResult,
} from '../types';

// ---------------------------------------------------------------------------
// System health & info
// ---------------------------------------------------------------------------

export async function getSystemHealth(): Promise<SystemHealth> {
  const { data } = await getBotApi().get('/system/health');
  return data;
}

export async function getQueueStats(): Promise<QueueStats> {
  const { data } = await getBotApi().get('/system/queues');
  return data;
}

export async function cleanQueues(type: 'completed' | 'failed' | 'all'): Promise<{ cleaned: number }> {
  const { data } = await getBotApi().post('/system/queues/clean', { type });
  return data;
}

export async function getSystemInfo(): Promise<{
  version: string;
  environment: string;
  lobbyName: string;
  uptime: number;
  nodeVersion: string;
  platform: string;
  bot?: {
    username: string;
    firstName: string;
  };
  features: {
    queueEnabled: boolean;
    dashboardEnabled: boolean;
    archivePaymentsEnabled: boolean;
  };
}> {
  const { data } = await getBotApi().get('/system/info');
  return data;
}

// ---------------------------------------------------------------------------
// Check Blocked
// ---------------------------------------------------------------------------

export async function checkBlockedUsers(): Promise<CheckBlockedResponse> {
  const { data } = await getBotApi().post('/system/check-blocked');
  return data;
}

export async function checkBlockedUsersStream(
  onProgress: (progress: CheckBlockedProgress) => void,
): Promise<CheckBlockedResponse> {
  const instance = getBotApi();
  const baseURL = instance.defaults.baseURL || '';
  const url = `${baseURL}/system/check-blocked`;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };
  const csrfToken = getCsrfTokenFromCookie();
  if (csrfToken) {
    headers['X-CSRF-Token'] = csrfToken;
  }
  const botId = getBotId();
  if (botId) {
    headers['X-Bot-Id'] = botId;
  }

  const response = await fetch(url, {
    method: 'POST',
    headers,
    credentials: 'include',
  });

  if (!response.ok) {
    const errorData = await response.json().catch(() => ({}));
    throw new Error(errorData.error || `HTTP ${response.status}`);
  }

  const reader = response.body!.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finalResult: CheckBlockedResponse | null = null;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });

    const parts = buffer.split('\n\n');
    buffer = parts.pop() || '';

    for (const part of parts) {
      const dataLine = part.split('\n').find((l) => l.startsWith('data: '));
      if (!dataLine) continue;

      const data = JSON.parse(dataLine.slice(6));
      if (data.type === 'progress') {
        onProgress(data as CheckBlockedProgress);
      } else if (data.type === 'complete') {
        finalResult = { results: data.results, summary: data.summary };
      } else if (data.type === 'error') {
        throw new Error(data.message);
      }
    }
  }

  if (!finalResult) {
    throw new Error('Scan ended without results');
  }
  return finalResult;
}

export async function recheckUser(telegramId: number): Promise<RecheckResult> {
  const { data } = await getBotApi().post('/system/check-blocked/recheck', { telegramId });
  return data;
}

export async function deleteBlockedUsers(telegramIds: number[]): Promise<BulkActionResponse> {
  const { data } = await getBotApi().post('/system/check-blocked/delete', { telegramIds });
  return data;
}

export async function archiveMigrateUsers(telegramIds: number[]): Promise<BulkActionResponse> {
  const { data } = await getBotApi().post('/system/check-blocked/archive-migrate', { telegramIds });
  return data;
}

// ---------------------------------------------------------------------------
// Announcements
// ---------------------------------------------------------------------------

export async function sendAnnouncement(message: string): Promise<{
  success: boolean;
  jobId: string;
  message: string;
}> {
  const { data } = await getBotApi().post('/system/announce', { message });
  return data;
}

export interface ScheduledAnnouncement {
  id: number;
  message: string;
  scheduledAt: string;
  status: 'pending' | 'sent' | 'canceled' | 'failed';
  createdByAlias: string | null;
  createdAt: string;
  sentAt: string | null;
  canceledAt: string | null;
  jobId: string | null;
  errorMessage: string | null;
}

export async function scheduleAnnouncement(message: string, scheduledAt: string): Promise<{
  success: boolean;
  id: number;
}> {
  const { data } = await getBotApi().post('/system/announce/schedule', { message, scheduledAt });
  return data;
}

export async function getScheduledAnnouncements(status?: string): Promise<{
  announcements: ScheduledAnnouncement[];
}> {
  const { data } = await getBotApi().get('/system/announce/scheduled', { params: status ? { status } : {} });
  return data;
}

export async function cancelScheduledAnnouncement(id: number): Promise<{ success: boolean }> {
  const { data } = await getBotApi().delete(`/system/announce/scheduled/${id}`);
  return data;
}
