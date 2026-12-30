// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Ban Appeals API Client (Phase 4)
 */

import { getBotApi } from './apiBase';

export interface Appeal {
  id: number;
  user_id: number;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  decision_reason: string | null;
  decided_by: number | null;
  created_at: string;
  decided_at: string | null;
}

export async function listAppeals(
  status: 'pending' | 'decided'
): Promise<Appeal[]> {
  const { data } = await getBotApi().get(`/appeals?status=${status}`);
  return data;
}

export async function approveAppeal(id: number): Promise<Appeal> {
  const { data } = await getBotApi().post(`/appeals/${id}/approve`);
  return data;
}

export async function rejectAppeal(id: number, reason: string): Promise<Appeal> {
  const { data } = await getBotApi().post(`/appeals/${id}/reject`, { reason });
  return data;
}
