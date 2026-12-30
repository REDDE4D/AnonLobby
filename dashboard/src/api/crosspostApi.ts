// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Crosspost Protection API Client
 * Manage crosspost detection settings and view crosspost events.
 */

import { api } from './apiBase';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface CrosspostSettings {
  enabled: boolean;
  timeWindowSeconds: number;
  action: 'block_and_ban' | 'block_only' | 'alert_only';
  failMode: 'open' | 'closed';
  checkedTypes: string[];
}

export interface CrosspostEvent {
  _id: string;
  file_unique_id: string;
  detected_at: string;
  bots_involved: Array<{
    bot_id: string;
    bot_name: string;
    sender_telegram_id: number;
  }>;
  action_taken: string;
  enforcement_results: Array<{
    bot_id: string;
    media_blocked: boolean;
    user_banned: boolean;
    error?: string;
  }>;
}

export interface CrosspostLogResponse {
  events: CrosspostEvent[];
  total: number;
}

// ---------------------------------------------------------------------------
// API functions
// ---------------------------------------------------------------------------

export async function getCrosspostSettings(botId: string): Promise<CrosspostSettings> {
  const { data } = await api.get(`/crosspost/settings/${botId}`);
  return data;
}

export async function updateCrosspostSettings(
  botId: string,
  settings: Partial<CrosspostSettings>
): Promise<CrosspostSettings> {
  const { data } = await api.put(`/crosspost/settings/${botId}`, settings);
  return data;
}

export async function getCrosspostLog(
  params?: { limit?: number; offset?: number; botId?: string }
): Promise<CrosspostLogResponse> {
  const { data } = await api.get('/crosspost/log', { params });
  return data;
}
