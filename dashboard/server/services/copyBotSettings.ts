// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Copy copy-safe bot settings from a template bot to a freshly provisioned bot.
 * Reads via the template's GET /api/settings, writes via the target's
 * PUT /api/settings/batch. Drops secrets and any non-allowlisted category so a
 * new bot never inherits the template's Telegram identity (group/topic IDs,
 * tokens, api roots, lobby name).
 */

import axios from 'axios';
import { getDecryptedApiKey } from './botRegistry.js';
import { BotModel } from '../db/models.js';

// Categories that are safe to copy between bots. Identity/secret/infra
// categories (groups, topics, system, dashboard, cache, queue, lifecycle, hub)
// are intentionally omitted.
export const COPY_SAFE_CATEGORIES = [
  'quotas',
  'moderation',
  'relay',
  'aliases',
  'rate_limits',
  'appeals',
];

export async function copyBotSettings(opts: {
  templateBotId: string;
  targetApiUrl: string;
  targetApiKey: string;
  categories: string[];
}): Promise<{ copied: number }> {
  const { templateBotId, targetApiUrl, targetApiKey, categories } = opts;

  const safe = categories.filter((c) => COPY_SAFE_CATEGORIES.includes(c));
  if (safe.length === 0) return { copied: 0 };

  const templateApiKey = await getDecryptedApiKey(templateBotId);
  const templateBot = await BotModel.findById(templateBotId).select('apiUrl').lean();
  if (!templateApiKey || !templateBot?.apiUrl) {
    throw new Error('Template bot not accessible');
  }

  const getUrl = new URL('/api/settings', templateBot.apiUrl).toString();
  const resp = await axios.get(getUrl, {
    headers: { 'X-Dashboard-API-Key': templateApiKey },
    timeout: 10000,
  });

  const grouped: Record<string, any[]> = resp.data?.settings || {};
  const updates: { key: string; value: any }[] = [];
  for (const cat of safe) {
    for (const row of grouped[cat] || []) {
      if (row.is_secret) continue;
      updates.push({ key: row.key, value: row.value });
    }
  }
  if (updates.length === 0) return { copied: 0 };

  const putUrl = new URL('/api/settings/batch', targetApiUrl).toString();
  await axios.put(
    putUrl,
    { updates },
    { headers: { 'X-Dashboard-API-Key': targetApiKey }, timeout: 15000 }
  );

  return { copied: updates.length };
}
