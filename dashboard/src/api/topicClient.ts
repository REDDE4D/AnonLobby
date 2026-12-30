// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Topic API Client
 * Handles communication with the bot API for lobby topic management
 */

import axios from 'axios';
import type { AxiosInstance, InternalAxiosRequestConfig } from 'axios';

export interface LobbyTopic {
  id: number;
  name: string;
  icon_color?: number | null;
  icon_custom_emoji_id?: string | null;
  is_admin_only: boolean;
  allow_whitelisted: boolean;
  is_closed: boolean;
  is_pinned: boolean;
  display_order: number;
  notification_type?: string | null;
  created_by?: number | null;
  created_at: string;
  updated_at: string;
  userCount: number;
}

// CSRF token management
const CSRF_COOKIE_NAME = 'csrf_token';

function getCsrfTokenFromCookie(): string | null {
  const cookies = document.cookie.split(';');
  for (const cookie of cookies) {
    const [name, value] = cookie.trim().split('=');
    if (name === CSRF_COOKIE_NAME) {
      return value;
    }
  }
  return null;
}

// Bot proxy API
const proxyApi: AxiosInstance = axios.create({
  baseURL: '/api/proxy',
  withCredentials: true,
  headers: { 'Content-Type': 'application/json' },
});

// CSRF token interceptor
proxyApi.interceptors.request.use((config: InternalAxiosRequestConfig) => {
  const method = config.method?.toUpperCase();
  if (method && !['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    const csrfToken = getCsrfTokenFromCookie();
    if (csrfToken) {
      config.headers['X-CSRF-Token'] = csrfToken;
    }
  }
  return config;
});

// Bot ID header
const CURRENT_BOT_KEY = 'dashboard_current_bot';
proxyApi.interceptors.request.use((config) => {
  const botId = localStorage.getItem(CURRENT_BOT_KEY);
  if (botId) {
    config.headers['X-Bot-Id'] = botId;
  }
  return config;
});

// CSRF error retry
proxyApi.interceptors.response.use(
  (response) => response,
  async (error) => {
    if (error.response?.status === 403 && error.response?.data?.code === 'CSRF_MISSING') {
      await axios.get('/api/csrf-token', { withCredentials: true });
      return proxyApi.request(error.config);
    }
    return Promise.reject(error);
  }
);

/**
 * Get all topics with user counts and enabled status
 */
export async function getTopics(): Promise<{ topics: LobbyTopic[]; topicsEnabled: boolean }> {
  const { data } = await proxyApi.get('/topics');
  return data;
}

/**
 * Create a new topic
 */
export async function createTopic(topicData: {
  name: string;
  is_admin_only?: boolean;
  allow_whitelisted?: boolean;
}): Promise<LobbyTopic> {
  const { data } = await proxyApi.post('/topics', topicData);
  return data;
}

/**
 * Update an existing topic
 */
export async function updateTopic(
  topicId: number,
  topicData: { name?: string; is_admin_only?: boolean; allow_whitelisted?: boolean; display_order?: number }
): Promise<LobbyTopic> {
  const { data } = await proxyApi.put(`/topics/${topicId}`, topicData);
  return data;
}

/**
 * Delete a topic
 */
export async function deleteTopic(topicId: number): Promise<void> {
  await proxyApi.delete(`/topics/${topicId}`);
}

/**
 * Trigger sync for a specific topic
 */
export async function syncTopic(topicId: number): Promise<{ success: boolean; message: string }> {
  const { data } = await proxyApi.post(`/topics/${topicId}/sync`);
  return data;
}

/**
 * Trigger full sync for all topics
 */
export async function syncAllTopics(): Promise<{ success: boolean; message: string }> {
  const { data } = await proxyApi.post('/topics/sync-all');
  return data;
}

/**
 * Close a topic (prevents relay + closes in user chats)
 */
export async function closeTopic(topicId: number): Promise<{ success: boolean }> {
  const { data } = await proxyApi.post(`/topics/${topicId}/close`);
  return data;
}

/**
 * Reopen a closed topic
 */
export async function reopenTopic(topicId: number): Promise<{ success: boolean }> {
  const { data } = await proxyApi.post(`/topics/${topicId}/reopen`);
  return data;
}

/**
 * Pin a topic (pinned topics appear at top)
 */
export async function pinTopic(topicId: number): Promise<{ success: boolean }> {
  const { data } = await proxyApi.post(`/topics/${topicId}/pin`);
  return data;
}

/**
 * Unpin a topic
 */
export async function unpinTopic(topicId: number): Promise<{ success: boolean }> {
  const { data } = await proxyApi.post(`/topics/${topicId}/unpin`);
  return data;
}

/**
 * Reorder topics by providing ordered array of topic IDs
 */
export async function reorderTopics(orderedIds: number[]): Promise<{ success: boolean }> {
  const { data } = await proxyApi.put('/topics/reorder', { orderedIds });
  return data;
}
