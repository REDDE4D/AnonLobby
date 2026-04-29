"use strict";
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
Object.defineProperty(exports, "__esModule", { value: true });
exports.autoThreadMiddleware = void 0;
const autoThreadMiddleware = async (ctx, next) => {
    const threadId = ctx.message?.message_thread_id ??
        (ctx.callbackQuery?.message &&
            "message_thread_id" in ctx.callbackQuery.message
            ? ctx.callbackQuery.message.message_thread_id
            : undefined);
    if (threadId) {
        const origReply = ctx.reply.bind(ctx);
        ctx.reply = ((text, other) => {
            return origReply(text, {
                message_thread_id: threadId,
                ...other,
            });
        });
    }
    await next();
};
exports.autoThreadMiddleware = autoThreadMiddleware;
