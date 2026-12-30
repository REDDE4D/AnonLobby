// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Shared API Base
 * Provides configured axios instances, CSRF handling, bot ID management,
 * and response interceptors used by all domain-specific API modules.
 */

import axios from 'axios';
import type { AxiosInstance, InternalAxiosRequestConfig } from 'axios';

// ---------------------------------------------------------------------------
// CSRF token management
// ---------------------------------------------------------------------------

const CSRF_COOKIE_NAME = 'csrf_token';

export function getCsrfTokenFromCookie(): string | null {
  const cookies = document.cookie.split(';');
  for (const cookie of cookies) {
    const [name, value] = cookie.trim().split('=');
    if (name === CSRF_COOKIE_NAME) {
      return value;
    }
  }
  return null;
}

function addCsrfInterceptor(instance: AxiosInstance): void {
  instance.interceptors.request.use((config: InternalAxiosRequestConfig) => {
    const method = config.method?.toUpperCase();
    if (method && !['GET', 'HEAD', 'OPTIONS'].includes(method)) {
      const csrfToken = getCsrfTokenFromCookie();
      if (csrfToken) {
        config.headers['X-CSRF-Token'] = csrfToken;
      }
    }
    return config;
  });
}

// ---------------------------------------------------------------------------
// Axios instances
// ---------------------------------------------------------------------------

/** Dashboard server API (auth, bot management, csrf) */
export const api = axios.create({
  baseURL: '/api',
  withCredentials: true,
  headers: { 'Content-Type': 'application/json' },
});

/** Bot proxy API (bot-specific requests) */
export const proxyApi = axios.create({
  baseURL: '/api/proxy',
  withCredentials: true,
  headers: { 'Content-Type': 'application/json' },
});

// Apply CSRF interceptor to both instances
addCsrfInterceptor(api);
addCsrfInterceptor(proxyApi);

// ---------------------------------------------------------------------------
// Bot ID management
// ---------------------------------------------------------------------------

const CURRENT_BOT_KEY = 'dashboard_current_bot';
let currentBotId: string | null = localStorage.getItem(CURRENT_BOT_KEY);

/** Set the current bot ID for all requests */
export function setBotId(botId: string | null) {
  currentBotId = botId;
}

/** Get the current bot ID */
export function getBotId(): string | null {
  return currentBotId;
}

/** Get the effective bot ID, falling back to localStorage */
function getEffectiveBotId(): string | null {
  if (currentBotId) return currentBotId;
  const stored = localStorage.getItem(CURRENT_BOT_KEY);
  if (stored) {
    currentBotId = stored;
  }
  return currentBotId;
}

// Add interceptor to include bot ID in proxy requests
proxyApi.interceptors.request.use((config) => {
  const botId = getEffectiveBotId();
  if (botId) {
    config.headers['X-Bot-Id'] = botId;
  }
  return config;
});

/**
 * Returns the appropriate API instance.
 * Uses proxy for bot-specific requests when a bot is selected.
 */
export function getBotApi(): AxiosInstance {
  return getEffectiveBotId() ? proxyApi : api;
}

// ---------------------------------------------------------------------------
// CSRF token refresh
// ---------------------------------------------------------------------------

export async function refreshCsrfToken(): Promise<string> {
  const { data } = await api.get('/csrf-token');
  return data.csrfToken;
}

// ---------------------------------------------------------------------------
// Global error notification
// ---------------------------------------------------------------------------

type ErrorListener = (message: string, status: number) => void;
const errorListeners = new Set<ErrorListener>();

/** Subscribe to API errors for displaying toasts/alerts */
export function onApiError(listener: ErrorListener): () => void {
  errorListeners.add(listener);
  return () => errorListeners.delete(listener);
}

function notifyError(error: any): void {
  const status = error.response?.status || 0;
  // Don't notify on 401 (handled by auth redirect) or CSRF retries
  if (status === 401) return;
  if (status === 403 && error.response?.data?.code === 'CSRF_MISSING') return;

  const message = error.response?.data?.error
    || error.response?.data?.message
    || (status === 429 ? 'Too many requests. Please slow down.' : '')
    || (status === 403 ? 'Access denied.' : '')
    || (status >= 500 ? 'Server error. Please try again.' : '')
    || error.message
    || 'Request failed';

  for (const listener of errorListeners) {
    listener(message, status);
  }
}

// ---------------------------------------------------------------------------
// Response interceptors
// ---------------------------------------------------------------------------

api.interceptors.response.use(
  (response) => response,
  async (error) => {
    if (error.response?.status === 403 && error.response?.data?.code === 'CSRF_MISSING') {
      await refreshCsrfToken();
      return api.request(error.config);
    }
    notifyError(error);
    return Promise.reject(error);
  }
);

proxyApi.interceptors.response.use(
  (response) => response,
  async (error) => {
    if (error.response?.status === 403 && error.response?.data?.code === 'CSRF_MISSING') {
      await refreshCsrfToken();
      return proxyApi.request(error.config);
    }

    // Retry logic for transient 403 errors on media endpoints
    const isMediaEndpoint = error.config?.url?.includes('/moderation/media/');
    const retryCount = error.config?.__retryCount || 0;
    const maxRetries = 2;

    if (error.response?.status === 403 && isMediaEndpoint && retryCount < maxRetries) {
      const delay = 500 * Math.pow(2, retryCount);
      await new Promise((resolve) => setTimeout(resolve, delay));
      error.config.__retryCount = retryCount + 1;
      return proxyApi.request(error.config);
    }

    notifyError(error);
    return Promise.reject(error);
  }
);
