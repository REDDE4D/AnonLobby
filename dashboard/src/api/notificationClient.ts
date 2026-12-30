// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Notification API client
 * Functions for interacting with the persistent notification backend
 */

import axios from 'axios';

// Use the dashboard server API (not proxy) for notifications
const api = axios.create({
  baseURL: '/api/notifications',
  withCredentials: true,
  headers: { 'Content-Type': 'application/json' },
});

// CSRF token management (reuse from main client)
const CSRF_COOKIE_NAME = 'csrf_token';

function getCsrfToken(): string | null {
  const cookies = document.cookie.split(';');
  for (const cookie of cookies) {
    const [name, value] = cookie.trim().split('=');
    if (name === CSRF_COOKIE_NAME) return value;
  }
  return null;
}

api.interceptors.request.use((config) => {
  const method = config.method?.toUpperCase();
  if (method && !['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    const csrfToken = getCsrfToken();
    if (csrfToken) {
      config.headers['X-CSRF-Token'] = csrfToken;
    }
  }
  return config;
});

// Refresh CSRF token from server
async function refreshCsrfToken(): Promise<void> {
  await axios.get('/api/csrf-token', { withCredentials: true });
}

// Add response interceptor to handle CSRF errors (matches client.ts pattern)
api.interceptors.response.use(
  (response) => response,
  async (error) => {
    if (error.response?.status === 403 && error.response?.data?.code === 'CSRF_MISSING') {
      await refreshCsrfToken();
      // Retry the original request
      return api.request(error.config);
    }
    return Promise.reject(error);
  }
);

export interface Notification {
  id: string;
  telegramId: number;
  botId: string | null;
  eventType: string;
  title: string;
  message: string;
  source: string;
  eventData: unknown | null;
  link: string | null;
  isRead: boolean;
  createdAt: number;
  readAt: number | null;
}

export interface NotificationListResponse {
  notifications: Notification[];
  total: number;
  unreadCount: number;
}

export async function getNotifications(params?: {
  botId?: string;
  unreadOnly?: boolean;
  page?: number;
  limit?: number;
}): Promise<NotificationListResponse> {
  const { data } = await api.get('/', { params });
  return data;
}

export async function getUnreadCount(botId?: string): Promise<number> {
  const { data } = await api.get('/unread-count', { params: { botId } });
  return data.count;
}

export async function storeNotification(notification: {
  botId?: string;
  eventType: string;
  title: string;
  message: string;
  source: string;
  eventData?: unknown;
  link?: string | null;
}): Promise<Notification> {
  const { data } = await api.post('/', notification);
  return data;
}

export async function markNotificationRead(id: string): Promise<void> {
  await api.patch(`/${id}/read`);
}

export async function markAllNotificationsRead(botId?: string): Promise<{ count: number }> {
  const { data } = await api.post('/mark-all-read', { botId });
  return data;
}

export async function deleteNotification(id: string): Promise<void> {
  await api.delete(`/${id}`);
}
