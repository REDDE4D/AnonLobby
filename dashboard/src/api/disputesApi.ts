// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Disputes API Client
 * Cross-user dedupe dispute workflow: list, count, confirm, whitelist, dismiss.
 */

import { getBotApi } from './apiBase';

export interface Dispute {
  id: number;
  disputer_user_id: number;
  disputer_alias: string | null;
  disputer_reputation: number | null;
  disputer_joined_at: string | null;
  original_sender_user_id: number;
  original_sender_alias: string | null;
  original_sender_reputation: number | null;
  original_sender_joined_at: string | null;
  previous_message_id: number;
  previous_file_id: number | null;
  new_file_id: number | null;
  tier: 1 | 2;
  status: 'open' | 'confirmed_duplicate' | 'whitelisted' | 'dismissed';
  created_at: string;
  previous_message_type: string | null;
  previous_message_caption: string | null;
  previous_message_created_at: string | null;
  previous_telegram_file_id: string | null;
  previous_mime_type: string | null;
  previous_file_size: number | null;
  new_telegram_file_id: string | null;
  new_mime_type: string | null;
  new_file_size: number | null;
}

export async function getDisputes(): Promise<{ disputes: Dispute[] }> {
  const { data } = await getBotApi().get('/moderation/disputes');
  return data;
}

export async function getDisputeCount(): Promise<{ count: number }> {
  const { data } = await getBotApi().get('/moderation/disputes/count');
  return data;
}

export async function confirmDispute(id: number, note?: string): Promise<void> {
  await getBotApi().post(`/moderation/disputes/${id}/confirm`, { note });
}

export async function whitelistDispute(id: number, note?: string): Promise<void> {
  await getBotApi().post(`/moderation/disputes/${id}/whitelist`, { note });
}

export async function dismissDispute(id: number, note?: string): Promise<void> {
  await getBotApi().post(`/moderation/disputes/${id}/dismiss`, { note });
}
