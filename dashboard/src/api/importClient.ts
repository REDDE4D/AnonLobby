// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Bot Import API Client
 * Handles bot conversion and import operations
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

export interface DirectoryValidation {
  valid: boolean;
  errors: string[];
  warnings: string[];
  metadata?: {
    hasPackageJson: boolean;
    hasEnvFile: boolean;
    hasEcosystemConfig: boolean;
    hasTelegrafDependency: boolean;
    lobbyName?: string;
    botUsername?: string;
  };
  pm2Processes?: Pm2ProcessMatch[];
}

export interface Pm2ProcessMatch {
  name: string;
  pmId: number;
  pid: number;
  status: string;
  workingDir: string;
  scriptName: string;
}

export interface ConversionResult {
  success: boolean;
  botId: string;
  message: string;
  pm2Processes?: {
    bot?: Pm2ProcessMatch;
    worker?: Pm2ProcessMatch;
    bullboard?: Pm2ProcessMatch;
  };
}

/**
 * Validate a bot installation directory before conversion
 */
export async function validateBotDirectory(
  botId: string,
  installDir: string
): Promise<DirectoryValidation> {
  const response = await api.post(`/bots/${botId}/validate-directory`, { installDir });
  return response.data;
}

/**
 * Convert an unmanaged bot to managed status
 */
export async function convertToManaged(
  botId: string,
  installDir: string
): Promise<ConversionResult> {
  const response = await api.post(`/bots/${botId}/convert-to-managed`, { installDir });
  return response.data;
}

// Server Scan Types
export interface ScannedBot {
  id: string;
  lobbyName: string;
  installDir: string;
  pm2ProcessName: string;
  pm2WorkerName?: string;
  botTokenPreview: string;
  databaseUrl: string;
  pgDatabase?: string;
  pgUser?: string;
  isAlreadyRegistered: boolean;
  existingBotId?: string;
  packageJsonValid: boolean;
  hasTelegrafDependency: boolean;
  envVarsComplete: boolean;
  warnings: string[];
}

export interface ScanResult {
  id: string;
  scannedAt: number;
  totalFound: number;
  alreadyRegistered: number;
  readyToRegister: number;
  bots: ScannedBot[];
}

export interface BulkRegistrationResult {
  success: boolean;
  registered: number;
  skipped: number;
  failed: number;
  registeredBots: Array<{
    id: string;
    name: string;
    lobbyName: string;
  }>;
  errors: Array<{
    lobbyName: string;
    error: string;
  }>;
}

/**
 * Scan server for bot instances
 */
export async function scanServerForBots(): Promise<ScanResult> {
  const response = await api.post('/bots/scan-server');
  return response.data;
}

/**
 * Get cached scan results
 */
export async function getScanResults(scanId: string): Promise<ScanResult> {
  const response = await api.get(`/bots/scan-results/${scanId}`);
  return response.data;
}

/**
 * Bulk register selected bots
 */
export async function bulkRegisterBots(
  scanId: string,
  selectedBotIds: string[]
): Promise<BulkRegistrationResult> {
  const response = await api.post('/bots/bulk-register', { scanId, selectedBotIds });
  return response.data;
}
