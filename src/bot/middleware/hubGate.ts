// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import type { Bot, MiddlewareFn } from 'grammy';
import type { BotContext } from './auth';
import { settingsManager } from '../../utils/settingsManager';
import * as hubGroupService from '../services/hubGroupService';
import { logger } from '../../utils/logger';

const GATE_MESSAGE = 'This bot is only accessible to verified members.';

/**
 * Hub-group membership gate.
 *
 * Runs after checkBannedMiddleware. If hub gating is enabled and the user is
 * not yet verified, calls Telegram's getChatMember to check membership. On
 * success, marks verified and continues. On failure, sends a generic gate
 * message and stops the middleware chain.
 *
 * Bypasses:
 * - /appeal commands always pass through (Phase 4 dependency).
 * - Federated peer messages (ctx.state.federated) bypass — they're not user input.
 * - When hub_enabled is false.
 * - When user is already verified (ctx.dbUser.hub_verified_at is set).
 * - When hub_group_chat_id is empty (fail-open misconfig).
 */
export const hubGateMiddleware: MiddlewareFn<BotContext> = async (ctx, next) => {
  // Federated peer messages: skip entirely.
  if ((ctx as any).state?.federated) {
    return next();
  }

  // /appeal bypass (Phase 4 dependency)
  const text = ctx.message && 'text' in ctx.message ? ctx.message.text : undefined;
  if (typeof text === 'string' && text.startsWith('/appeal')) {
    return next();
  }

  const enabled = settingsManager.get('hub_enabled') as boolean | undefined;
  if (!enabled) return next();

  if (!ctx.dbUser || ctx.dbUser.hub_verified_at) return next();

  const chatId = settingsManager.get('hub_group_chat_id') as string | undefined;
  if (!chatId) {
    logger.warn('[hubGate] hub_enabled=true but hub_group_chat_id is empty; failing open');
    return next();
  }

  if (!ctx.from?.id) return next();

  const result = await hubGroupService.checkMembership(
    ({ api: ctx.api } as unknown) as Bot<any>,
    chatId,
    ctx.from.id
  );
  if (result.verified) {
    await hubGroupService.markHubVerified(ctx.dbUser.id);
    return next();
  }

  if (result.error) {
    logger.warn(`[hubGate] getChatMember failed for user ${ctx.from.id}: ${result.error}`);
  }
  await ctx.reply(GATE_MESSAGE);
  return;
};
