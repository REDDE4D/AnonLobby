/**
 * Telegram API Client
 * Handles communication with the dashboard server for Telegram bot validation and topic management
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
 * and detects existing forum topics
 */
export async function validateAdminGroupAccess(
  botTokenOrId: string,
  chatId: string,
  options?: { isBotId?: boolean }
): Promise<AdminGroupValidationResult> {
  const response = await api.post('/validate-admin-group', {
    ...(options?.isBotId ? { botId: botTokenOrId } : { botToken: botTokenOrId }),
    chatId,
  });
  return response.data;
}

/**
 * Create missing forum topics
 */
export async function createForumTopics(
  botTokenOrId: string,
  chatId: string,
  topicsToCreate: string[],
  options?: { isBotId?: boolean }
): Promise<CreateTopicsResponse> {
  const response = await api.post('/create-topics', {
    ...(options?.isBotId ? { botId: botTokenOrId } : { botToken: botTokenOrId }),
    chatId,
    topicsToCreate,
  });
  return response.data;
}
