// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { api } from './apiBase';

export interface AdminGroupApplyPayload {
  botId: string;
  chatId: string;
  topicIds?: {
    approval?: string;
    auditLog?: string;
    botLog?: string;
    flag?: string;
  };
}

export interface AdminGroupApplyResult {
  ok: boolean;
  applied?: Array<{ key: string; value: any }>;
  error?: string;
}

/**
 * Validate the admin group with Telegram (server-side) and atomically
 * write admin_group_chat_id + provided topic IDs via the bot's settings
 * batch endpoint.
 *
 * Wraps POST /api/admin-group/apply.
 */
export async function applyAdminGroup(
  payload: AdminGroupApplyPayload
): Promise<AdminGroupApplyResult> {
  const { data } = await api.post<AdminGroupApplyResult>(
    '/admin-group/apply',
    payload
  );
  return data;
}
