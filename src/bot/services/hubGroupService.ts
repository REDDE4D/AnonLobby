// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { Bot } from 'grammy';
import { query, queryOne } from '../../db';
import { settingsManager } from '../../utils/settingsManager';
import { logger } from '../../utils/logger';
import { auditSystemEvent } from '../../utils/auditLog';

export async function markHubVerified(userId: number): Promise<void> {
  await query('UPDATE users SET hub_verified_at = NOW() WHERE id = $1', [userId]);
}

export async function revokeHubVerification(userId: number): Promise<void> {
  await query('UPDATE users SET hub_verified_at = NULL WHERE id = $1', [userId]);
}

export async function isHubVerified(userId: number): Promise<boolean> {
  const row = await queryOne<{ hub_verified_at: Date | null }>(
    'SELECT hub_verified_at FROM users WHERE id = $1',
    [userId]
  );
  return row?.hub_verified_at != null;
}

export async function clearAllHubVerification(): Promise<number> {
  const result = await query(
    'UPDATE users SET hub_verified_at = NULL WHERE hub_verified_at IS NOT NULL'
  );
  return result.rowCount ?? 0;
}

const VERIFIED_STATUSES = new Set(['member', 'administrator', 'creator', 'restricted']);

export async function checkMembership(
  bot: Bot<any>,
  chatId: string,
  userId: number
): Promise<{ verified: boolean; status?: string; error?: string }> {
  try {
    const member = await bot.api.getChatMember(chatId, userId);
    return { verified: VERIFIED_STATUSES.has(member.status), status: member.status };
  } catch (err: any) {
    return { verified: false, error: err?.message ?? String(err) };
  }
}

export async function runStartupHealthCheck(bot: Bot<any>): Promise<void> {
  const enabled = settingsManager.get('hub_enabled') as boolean | undefined;
  const chatId = settingsManager.get('hub_group_chat_id') as string | undefined;
  if (!enabled) return;
  if (!chatId) {
    logger.warn('[hubGroupService] hub_enabled=true but hub_group_chat_id is empty; gate is misconfigured (fail-open)');
    await auditSystemEvent('Hub gate misconfigured', 'hub_group_chat_id is empty');
    return;
  }
  try {
    const me = await bot.api.getMe();
    const result = await checkMembership(bot, chatId, me.id);
    if (!result.verified) {
      logger.error(`[hubGroupService] Bot is not a member of the hub group (status=${result.status}, error=${result.error})`);
      await auditSystemEvent(
        'Hub gate misconfigured',
        `Bot not a member of hub group (status=${result.status ?? 'unknown'}, err=${result.error ?? 'none'})`
      );
    } else {
      logger.info('[hubGroupService] Hub group health check: bot is a member.');
    }
  } catch (err) {
    logger.error('[hubGroupService] Hub health check failed', { error: err });
  }
}
