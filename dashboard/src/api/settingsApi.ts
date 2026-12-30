// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Settings API Client
 * Bot settings management.
 */

import { getBotApi } from './apiBase';
import type { Setting } from '../types';

export async function getSettings(): Promise<{ settings: Record<string, Setting[]> }> {
  const { data } = await getBotApi().get('/settings');
  return data;
}

export async function getSetting(key: string): Promise<Setting> {
  const { data } = await getBotApi().get(`/settings/${key}`);
  return data;
}

export async function updateSetting(key: string, value: any): Promise<void> {
  await getBotApi().put(`/settings/${key}`, { value });
}

export async function refreshSettings(): Promise<void> {
  await getBotApi().post('/settings/refresh');
}
