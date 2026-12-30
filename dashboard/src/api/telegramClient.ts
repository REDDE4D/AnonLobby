// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Telegram API Client
 * Handles communication with the dashboard server for Telegram bot validation and topic management.
 * Bot tokens are NEVER sent from the client — only bot IDs are used.
 * The server resolves the token from encrypted storage.
 */

import axios from 'axios';
import type { InternalAxiosRequestConfig } from 'axios';
import type {
  AdminGroupValidationResult,
  CreateTopicsResponse,
} from '../types/telegram';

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

const api = axios.create({
  baseURL: '/api/telegram',
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Add CSRF token to state-changing requests
api.interceptors.request.use((config: InternalAxiosRequestConfig) => {
  const method = config.method?.toUpperCase();
  if (method && !['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    const csrfToken = getCsrfTokenFromCookie();
    if (csrfToken) {
      config.headers['X-CSRF-Token'] = csrfToken;
    }
  }
  return config;
});

// Handle CSRF errors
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

/**
 * Validate admin group access - checks if bot is admin with required permissions
 * and detects existing forum topics.
 * Always uses botId — token is resolved server-side.
 */
export async function validateAdminGroupAccess(
  botId: string,
  chatId: string,
): Promise<AdminGroupValidationResult> {
  const response = await api.post('/validate-admin-group', {
    botId,
    chatId,
  });
  return response.data;
}

/**
 * Create missing forum topics.
 * Always uses botId — token is resolved server-side.
 */
export async function createForumTopics(
  botId: string,
  chatId: string,
  topicsToCreate: string[],
): Promise<CreateTopicsResponse> {
  const response = await api.post('/create-topics', {
    botId,
    chatId,
    topicsToCreate,
  });
  return response.data;
}
