// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Purchase API Client
 * Handles communication with the bot API for purchase management and refunds
 */

import { proxyApi } from './apiBase';

// Types

export interface Purchase {
  id: number;
  userId: number;
  buyerAlias: string | null;
  buyerTelegramId: number | null;
  purchaseType: 'full' | 'incremental' | 'category';
  totalStars: number;
  priceBreakdown: Record<string, number>;
  fileCounts: Record<string, number>;
  telegramPaymentChargeId: string | null;
  voucherId: number | null;
  deliveryStatus: string;
  deliveryError: string | null;
  purchasedCategory: string | null;
  cutoffTimestamp: string | null;
  refundedAt: string | null;
  refundedByAdminId: number | null;
  refundReason: string | null;
  createdAt: string;
  deliveredAt: string | null;
}

export interface PurchaseStats {
  completed: number;
  refunded: number;
  pending: number;
  failed: number;
  delivering: number;
  cancelled: number;
  totalStarsEarned: number;
  totalStarsRefunded: number;
}

export interface PurchaseListResponse {
  purchases: Purchase[];
  total: number;
  page: number;
  limit: number;
  hasMore: boolean;
}

// API functions

export async function getPurchases(params?: {
  status?: string;
  type?: string;
  page?: number;
  limit?: number;
}): Promise<PurchaseListResponse> {
  const { data } = await proxyApi.get('/purchases', { params });
  return data;
}

export async function getPurchaseStats(): Promise<PurchaseStats> {
  const { data } = await proxyApi.get('/purchases/stats');
  return data;
}

export async function refundPurchase(id: number, reason?: string): Promise<{ success: boolean; purchase: Purchase }> {
  const { data } = await proxyApi.post(`/purchases/${id}/refund`, { reason });
  return data;
}

export async function cancelPurchase(id: number): Promise<{ success: boolean; purchase: Purchase }> {
  const { data } = await proxyApi.post(`/purchases/${id}/cancel`);
  return data;
}
