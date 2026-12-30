// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Environment Management API Client
 * Handles communication with the dashboard server for environment variable management
 */

import axios from 'axios';
import type { InternalAxiosRequestConfig } from 'axios';

// CSRF token management (same as botClient)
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
  baseURL: '/api',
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

export interface EnvVarMetadata {
  key: string;
  type: 'string' | 'number' | 'boolean' | 'url' | 'password' | 'port';
  category: string;
  required: boolean;
  description: string;
  default?: string;
  min?: number;
  max?: number;
  pattern?: string;
  sensitive?: boolean;
  hotReloadable?: boolean;
}

export interface EnvValidationError {
  key: string;
  error: string;
}

export interface EnvUpdateResult {
  success: boolean;
  hotReloadable: string[];
  requiresRestart: string[];
  restarted: boolean;
  errors?: EnvValidationError[];
}

export interface EnvChangeRecord {
  id: string;
  changed_by_telegram_id: number;
  changes: Record<string, { old: string; new: string }>;
  hot_reloadable_count: number;
  restart_required_count: number;
  restart_performed: boolean;
  created_at: number;
}

/**
 * Get environment variable schema (metadata for all 89 variables)
 */
export async function getEnvSchema(botId: string): Promise<EnvVarMetadata[]> {
  const response = await api.get(`/bots/${botId}/environment-schema`);
  return response.data.schema;
}

/**
 * Get current environment variable values (sensitive values masked)
 */
export async function getEnvValues(botId: string): Promise<Record<string, string>> {
  const response = await api.get(`/bots/${botId}/environment`);
  return response.data.environment;
}

/**
 * Validate environment variable changes without applying
 */
export async function validateEnvChanges(
  botId: string,
  updates: Record<string, string>
): Promise<{ valid: boolean; errors: EnvValidationError[] }> {
  const response = await api.post(`/bots/${botId}/validate-environment`, { updates });
  return response.data;
}

/**
 * Update environment variables
 */
export async function updateEnvValues(
  botId: string,
  updates: Record<string, string>,
  performRestart: boolean = false
): Promise<EnvUpdateResult> {
  const response = await api.put(`/bots/${botId}/environment`, {
    updates,
    performRestart,
  });
  return response.data;
}

/**
 * Get environment change history (audit log)
 */
export async function getEnvChangesHistory(
  botId: string,
  limit: number = 50
): Promise<EnvChangeRecord[]> {
  const response = await api.get(`/bots/${botId}/env-changes-history`, {
    params: { limit },
  });
  return response.data.history;
}
