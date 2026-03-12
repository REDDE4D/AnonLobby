/**
 * Cross-Bot Moderation API Client
 * Ban or preban a user across multiple connected bots
 */

import { api } from './apiBase';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface MultiBanRequest {
  telegramId: number;
  reason?: string;
  durationHours?: number;
  botIds?: string[];
}

export interface MultiBanResult {
  botId: string;
  botName: string;
  lobbyName?: string;
  success: boolean;
  user?: { id: number; alias: string; telegramId: number; username?: string };
  error?: string;
  note?: string;
}

export interface MultiBanResponse {
  results: MultiBanResult[];
  summary: { total: number; succeeded: number; failed: number };
}

export interface MultiPrebanRequest {
  telegramId: number;
  reason: string;
  botIds?: string[];
}

export interface MultiPrebanResult {
  botId: string;
  botName: string;
  lobbyName?: string;
  success: boolean;
  archiveId?: number;
  alias?: string;
  error?: string;
  note?: string;
}

export interface MultiPrebanResponse {
  results: MultiPrebanResult[];
  summary: { total: number; succeeded: number; failed: number };
}

// ---------------------------------------------------------------------------
// API functions
// ---------------------------------------------------------------------------

export async function multiBan(req: MultiBanRequest): Promise<MultiBanResponse> {
  const { data } = await api.post('/cross-bot-moderation/ban', req);
  return data;
}

export async function multiPreban(req: MultiPrebanRequest): Promise<MultiPrebanResponse> {
  const { data } = await api.post('/cross-bot-moderation/preban', req);
  return data;
}
