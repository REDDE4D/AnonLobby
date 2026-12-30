// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Voucher API Client
 * Handles communication with the bot API for voucher management
 */

import axios from 'axios';
import type { AxiosInstance, InternalAxiosRequestConfig } from 'axios';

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

const proxyApi: AxiosInstance = axios.create({
  baseURL: '/api/proxy',
  withCredentials: true,
  headers: {
    'Content-Type': 'application/json',
  },
});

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

const CURRENT_BOT_KEY = 'dashboard_current_bot';

proxyApi.interceptors.request.use((config) => {
  const botId = localStorage.getItem(CURRENT_BOT_KEY);
  if (botId) {
    config.headers['X-Bot-Id'] = botId;
  }
  return config;
});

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

// Types
export interface Voucher {
  id: number;
  code: string;
  status: 'unused' | 'redeemed' | 'revoked' | 'expired';
  createdByUserId: number;
  creatorAlias: string | null;
  redeemedByUserId: number | null;
  redeemerAlias: string | null;
  redeemedAt: string | null;
  purchaseId: number | null;
  expiresAt: string | null;
  notes: string | null;
  createdAt: string;
}

export interface VoucherStats {
  unused: number;
  redeemed: number;
  revoked: number;
  expired: number;
}

export interface VoucherListResponse {
  vouchers: Voucher[];
  total: number;
  page: number;
  limit: number;
  hasMore: boolean;
}

export interface GenerateVouchersParams {
  count: number;
  expiresInDays?: number;
  notes?: string;
}

// API functions

export async function getVouchers(params?: {
  status?: string;
  page?: number;
  limit?: number;
}): Promise<VoucherListResponse> {
  const { data } = await proxyApi.get('/vouchers', { params });
  return data;
}

export async function getVoucherStats(): Promise<VoucherStats> {
  const { data } = await proxyApi.get('/vouchers/stats');
  return data;
}

export async function getVoucher(id: number): Promise<{ voucher: Voucher }> {
  const { data } = await proxyApi.get(`/vouchers/${id}`);
  return data;
}

export async function generateVouchers(params: GenerateVouchersParams): Promise<{ vouchers: Voucher[]; count: number }> {
  const { data } = await proxyApi.post('/vouchers', params);
  return data;
}

export async function revokeVoucher(id: number): Promise<{ success: boolean }> {
  const { data } = await proxyApi.post(`/vouchers/${id}/revoke`);
  return data;
}

export async function getRedemptionHistory(limit?: number): Promise<{ history: any[] }> {
  const { data } = await proxyApi.get('/vouchers/redemption-history', { params: { limit } });
  return data;
}
