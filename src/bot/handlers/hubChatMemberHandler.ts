// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import type { Bot } from 'grammy';
import type { BotContext } from '../middleware/auth';
import { settingsManager } from '../../utils/settingsManager';
import { revokeHubVerification } from '../services/hubGroupService';
import { queryOne } from '../../db';
import { logger } from '../../utils/logger';

const REVOKE_STATUSES = new Set(['left', 'kicked', 'banned']);

/**
 * Register the chat_member event handler. Called once during bot setup.
 *
 * When the bot observes a chat_member update in the configured hub group
 * showing the user has left/been kicked/been banned, clear their
 * hub_verified_at so the next interaction re-runs the gate.
 *
 * Requires: 'chat_member' included in allowed_updates at bot.start().
 * Requires: the bot is a member of the hub group with sufficient privileges
 *   to receive these events.
 */
export function registerHubChatMemberHandler(bot: Bot<BotContext>): void {
  bot.on('chat_member', async (ctx) => {
    const update = ctx.chatMember;
    if (!update) return;

    const hubChatId = settingsManager.get('hub_group_chat_id') as string | undefined;
    if (!hubChatId) return;
    if (String(update.chat.id) !== String(hubChatId)) return;

    const newStatus = update.new_chat_member?.status;
    if (!newStatus || !REVOKE_STATUSES.has(newStatus)) return;

    const telegramId = update.new_chat_member.user.id;
    const row = await queryOne<{ id: number }>(
      'SELECT id FROM users WHERE telegram_id = $1',
      [telegramId]
    );
    if (!row) return;

    await revokeHubVerification(row.id);
    logger.info(
      `[hubChatMemberHandler] Revoked hub verification for user ${row.id} (status=${newStatus})`
    );
  });
}
