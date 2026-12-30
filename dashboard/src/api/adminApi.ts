// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Admin Management API Client
 * Super-admin endpoints for managing dashboard administrators
 */

import { api } from './apiBase';

export interface DashboardAdmin {
  _id: number;
  username: string;
  displayName: string;
  isSuperAdmin: boolean;
  isActive: boolean;
  registeredAt: number;
  registeredBy?: number;
  lastLoginAt?: number;
  botPermissions: { botId: string; permissions: string[]; grantedAt: number; grantedBy: number }[];
}

export interface PermissionDefinition {
  key: string;
  label: string;
  description: string;
  category: string;
}

export async function getAdmins(): Promise<{ admins: DashboardAdmin[] }> {
  const { data } = await api.get('/admins');
  return data;
}

export async function getAdmin(id: number): Promise<{ admin: DashboardAdmin }> {
  const { data } = await api.get(`/admins/${id}`);
  return data;
}

export async function addAdmin(telegramId: number, displayName: string): Promise<{ admin: DashboardAdmin }> {
  const { data } = await api.post('/admins', { telegramId, displayName });
  return data;
}

export async function updateAdmin(id: number, updates: { displayName?: string; isActive?: boolean }): Promise<{ admin: DashboardAdmin }> {
  const { data } = await api.put(`/admins/${id}`, updates);
  return data;
}

export async function deactivateAdmin(id: number): Promise<{ success: boolean }> {
  const { data } = await api.delete(`/admins/${id}`);
  return data;
}

export async function deleteAdminPermanently(id: number): Promise<{ success: boolean }> {
  const { data } = await api.delete(`/admins/${id}/permanent`);
  return data;
}

export async function updateAdminPermissions(
  id: number,
  botPermissions: { botId: string; permissions: string[] }[]
): Promise<{ admin: DashboardAdmin }> {
  const { data } = await api.put(`/admins/${id}/permissions`, { botPermissions });
  return data;
}

export async function resetAdminPassword(id: number): Promise<{ success: boolean }> {
  const { data } = await api.post(`/admins/${id}/reset-password`);
  return data;
}

export async function getPermissionDefinitions(): Promise<{ permissions: PermissionDefinition[]; categories: Record<string, string> }> {
  const { data } = await api.get('/admins/permissions');
  return data;
}
