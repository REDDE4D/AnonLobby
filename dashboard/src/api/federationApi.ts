// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Federation API Client
 * CRUD for federation groups + operations (transfer, settings sync, stats)
 */

import { api } from './apiBase';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface FederationSettings {
  autoSyncBans: boolean;
  globalAliases: boolean;
  autoBalance: boolean;
  sharedAdminGroup: boolean;
}

export interface FederationBot {
  id: string;
  name: string;
  telegramBotUsername?: string;
  lobbyName?: string;
  status: string;
  userCount?: number;
}

export interface FederationGroup {
  _id: string;
  name: string;
  botIds: string[];
  adminGroupChatId?: string;
  settings: FederationSettings;
  bots: FederationBot[];
  totalUsers?: number;
  createdAt: number;
  updatedAt: number;
}

export interface UserDistribution {
  distribution: Array<{
    botId: string;
    botName: string;
    lobbyName?: string;
    telegramBotUsername?: string;
    userCount: number;
  }>;
  total: number;
}

export interface SettingsSyncResult {
  results: Array<{
    botId: string;
    botName?: string;
    success: boolean;
    successCount?: number;
    failCount?: number;
    error?: string;
  }>;
}

export interface FederationStats {
  federation: { _id: string; name: string };
  botStats: Array<{
    botId: string;
    botName: string;
    lobbyName?: string;
    status: string;
    stats?: any;
    error?: string;
  }>;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Normalize _id to id on bot objects returned by the federation API */
function normalizeBots(bots: any[]): FederationBot[] {
  return bots.map((b: any) => ({
    id: b._id || b.id,
    name: b.name,
    telegramBotUsername: b.telegramBotUsername,
    lobbyName: b.lobbyName,
    status: b.status,
    userCount: b.userCount,
  }));
}

function normalizeGroup(g: any): FederationGroup {
  return { ...g, bots: g.bots ? normalizeBots(g.bots) : [] };
}

// ---------------------------------------------------------------------------
// Federation Group CRUD
// ---------------------------------------------------------------------------

export async function getFederationGroups(): Promise<FederationGroup[]> {
  const { data } = await api.get('/federation');
  return (data as any[]).map(normalizeGroup);
}

export async function getFederationGroup(id: string): Promise<FederationGroup> {
  const { data } = await api.get(`/federation/${id}`);
  return normalizeGroup(data);
}

export async function createFederationGroup(
  name: string,
  botIds: string[],
  settings?: Partial<FederationSettings>,
  adminGroupChatId?: string,
): Promise<FederationGroup> {
  const { data } = await api.post('/federation', { name, botIds, settings, adminGroupChatId });
  return normalizeGroup(data);
}

export async function updateFederationGroup(
  id: string,
  updates: { name?: string; adminGroupChatId?: string; settings?: Partial<FederationSettings> },
): Promise<FederationGroup> {
  const { data } = await api.put(`/federation/${id}`, updates);
  return normalizeGroup(data);
}

export async function deleteFederationGroup(id: string): Promise<void> {
  await api.delete(`/federation/${id}`);
}

// ---------------------------------------------------------------------------
// Bot membership
// ---------------------------------------------------------------------------

export async function addBotToFederation(federationId: string, botId: string): Promise<FederationGroup> {
  const { data } = await api.post(`/federation/${federationId}/bots`, { botId });
  return normalizeGroup(data);
}

export async function removeBotFromFederation(federationId: string, botId: string): Promise<FederationGroup> {
  const { data } = await api.delete(`/federation/${federationId}/bots/${botId}`);
  return normalizeGroup(data);
}

// ---------------------------------------------------------------------------
// Operations
// ---------------------------------------------------------------------------

export async function getUserDistribution(federationId: string): Promise<UserDistribution> {
  const { data } = await api.get(`/federation/${federationId}/user-distribution`);
  return data;
}

export async function transferUser(
  federationId: string,
  telegramId: number,
  targetBotId: string,
): Promise<{ success: boolean; from: string; to: string }> {
  const { data } = await api.post(`/federation/${federationId}/transfers`, { telegramId, targetBotId });
  return data;
}

/**
 * Clear federation-transfer marker on one or more users so they can rejoin this bot.
 * Accepts either a single telegramId or an array of telegramIds.
 */
export async function clearFederationTransfer(
  telegramIds: number | number[],
): Promise<{ success: boolean; cleared: number }> {
  const body = Array.isArray(telegramIds)
    ? { telegramIds }
    : { telegramId: telegramIds };
  const { data } = await api.post(`/federation/clear-transfer`, body);
  return data;
}

export interface FederationUser {
  telegramId: number;
  assignedBotId: string;
  assignedBotName: string;
  assignedBotUsername?: string;
  assignedAt: number;
  transferredFrom?: string;
  transferredAt?: number;
}

export interface FederationUserList {
  users: FederationUser[];
  total: number;
  limit: number;
  offset: number;
}

export async function getFederationUsers(
  federationId: string,
  params?: { search?: string; limit?: number; offset?: number },
): Promise<FederationUserList> {
  const { data } = await api.get(`/federation/${federationId}/users`, { params });
  return data;
}

export async function syncSettings(
  federationId: string,
  sourceBotId: string,
  categories?: string[],
): Promise<SettingsSyncResult> {
  const { data } = await api.post(`/federation/${federationId}/settings-sync`, { sourceBotId, categories });
  return data;
}

export async function getFederationStats(federationId: string): Promise<FederationStats> {
  const { data } = await api.get(`/federation/${federationId}/stats`);
  return data;
}
