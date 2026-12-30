// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { describe, test, expect, vi, beforeEach } from 'vitest';

vi.mock('axios');
vi.mock('./botRegistry.js', () => ({
  getDecryptedApiKey: vi.fn(async () => 'template-key'),
}));
vi.mock('../db/models.js', () => ({
  BotModel: { findById: vi.fn() },
}));

import axios from 'axios';
import { copyBotSettings, COPY_SAFE_CATEGORIES } from './copyBotSettings.js';
import { BotModel } from '../db/models.js';

beforeEach(() => {
  vi.clearAllMocks();
  (BotModel.findById as any).mockReturnValue({
    select: () => ({ lean: async () => ({ apiUrl: 'http://tmpl:3100' }) }),
  });
});

test('copies only allowlisted categories and drops secrets', async () => {
  (axios.get as any).mockResolvedValue({
    data: {
      settings: {
        quotas: [
          { key: 'weekly_media_requirement', value: 30, is_secret: false },
          { key: 'quota_secret_token', value: 'shh', is_secret: true },
        ],
        moderation: [{ key: 'spam_reject_threshold', value: 71, is_secret: false }],
        system: [{ key: 'lobby_name', value: 'Template', is_secret: false }], // not allowlisted
        groups: [{ key: 'admin_group_chat_id', value: '-100', is_secret: true }], // secret + excluded
      },
    },
  });
  (axios.put as any).mockResolvedValue({ data: { success: true } });

  const result = await copyBotSettings({
    templateBotId: 'tmpl',
    targetApiUrl: 'http://new:3200',
    targetApiKey: 'new-key',
    categories: ['quotas', 'moderation', 'system', 'groups'],
  });

  expect(result.copied).toBe(2);
  const putBody = (axios.put as any).mock.calls[0][1];
  expect(putBody.updates).toEqual([
    { key: 'weekly_media_requirement', value: 30 },
    { key: 'spam_reject_threshold', value: 71 },
  ]);
});

test('no allowlisted categories selected -> no HTTP calls', async () => {
  const result = await copyBotSettings({
    templateBotId: 'tmpl',
    targetApiUrl: 'http://new:3200',
    targetApiKey: 'new-key',
    categories: ['groups', 'topics'],
  });
  expect(result.copied).toBe(0);
  expect(axios.get).not.toHaveBeenCalled();
  expect(axios.put).not.toHaveBeenCalled();
});

test('COPY_SAFE_CATEGORIES excludes identity/secret categories', () => {
  expect(COPY_SAFE_CATEGORIES).not.toContain('groups');
  expect(COPY_SAFE_CATEGORIES).not.toContain('topics');
  expect(COPY_SAFE_CATEGORIES).not.toContain('system');
});
