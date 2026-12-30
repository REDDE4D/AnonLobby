// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Role API Client
 * Handles communication with the bot API for role management
 * Uses the proxy API to forward requests to the bot
 */

import axios from 'axios';
import type { AxiosInstance, InternalAxiosRequestConfig } from 'axios';
import type { Role, PermissionGroup } from '../types';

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

// Bot proxy API (for bot-specific requests)
const proxyApi: AxiosInstance = axios.create({
  baseURL: '/api/proxy',
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Add CSRF token to state-changing requests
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

// Add bot ID header from localStorage
const CURRENT_BOT_KEY = 'dashboard_current_bot';

proxyApi.interceptors.request.use((config) => {
  const botId = localStorage.getItem(CURRENT_BOT_KEY);
  if (botId) {
    config.headers['X-Bot-Id'] = botId;
  }
  return config;
});

// Handle CSRF errors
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
 * Get all roles with user counts
 */
export async function getRoles(): Promise<{ roles: Role[] }> {
  const { data } = await proxyApi.get('/roles');
  return data;
}

/**
 * Get a single role by ID
 */
export async function getRole(roleId: number): Promise<Role> {
  const { data } = await proxyApi.get(`/roles/${roleId}`);
  return data;
}

/**
 * Create a new custom role
 */
export async function createRole(roleData: Partial<Role>): Promise<Role> {
  const { data } = await proxyApi.post('/roles', roleData);
  return data;
}

/**
 * Update an existing role
 */
export async function updateRole(roleId: number, roleData: Partial<Role>): Promise<Role> {
  const { data } = await proxyApi.put(`/roles/${roleId}`, roleData);
  return data;
}

/**
 * Delete a custom role (system roles cannot be deleted)
 */
export async function deleteRole(roleId: number): Promise<void> {
  await proxyApi.delete(`/roles/${roleId}`);
}

/**
 * Get all permission groups with metadata
 */
export async function getPermissionGroups(): Promise<{ permissionGroups: Record<string, PermissionGroup> }> {
  const { data } = await proxyApi.get('/roles/permissions');
  return data;
}
