// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Auto-Thread Middleware
 *
 * In topic-enabled private chats, Telegram requires `message_thread_id`
 * to send replies into the correct topic. Without it, sendMessage fails
 * (or goes to the General topic which may be closed).
 *
 * This middleware preserves the incoming message's `message_thread_id`
 * on all ctx.reply() calls so command handlers, moderation handlers,
 * and other middleware don't need to pass it manually.
 */

import { MiddlewareFn } from "grammy";
import { BotContext } from "./auth";

export const autoThreadMiddleware: MiddlewareFn<BotContext> = async (
  ctx,
  next
) => {
  const threadId =
    ctx.message?.message_thread_id ??
    (ctx.callbackQuery?.message &&
    "message_thread_id" in ctx.callbackQuery.message
      ? ctx.callbackQuery.message.message_thread_id
      : undefined);

  if (threadId) {
    const origReply = ctx.reply.bind(ctx);
    ctx.reply = ((text: string, other?: Record<string, unknown>) => {
      return origReply(text, {
        message_thread_id: threadId,
        ...other,
      });
    }) as typeof ctx.reply;
  }

  await next();
};
