"use strict";
/**
 * Sender Relay Module
 *
 * Handles relaying messages back to the sender
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.relaySenderSingleMessage = relaySenderSingleMessage;
const singleMessageRelay_1 = require("./singleMessageRelay");
/**
 * Relay message back to sender
 * This shows the sender what other users see when their message is relayed
 */
async function relaySenderSingleMessage(params) {
    return (0, singleMessageRelay_1.relaySingleMessageToRecipient)({
        ...params,
        recipientTelegramId: params.ctx.dbUser.telegram_id,
    });
}
