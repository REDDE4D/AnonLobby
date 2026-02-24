/**
 * Sender Relay Module
 *
 * Handles relaying messages back to the sender
 */

import { BotContext } from "../../auth";
import { relaySingleMessageToRecipient } from "./singleMessageRelay";
import { RELAY_CONFIG } from "../types";

/**
 * Relay message back to sender
 * This shows the sender what other users see when their message is relayed
 */
export async function relaySenderSingleMessage(
  ctx: BotContext,
  msg: any,
  messageType: string,
  rankEmoji: string,
  alias: string,
  replyToAlias?: string,
  replyToMessageId?: number,
  roleId?: number,
  isWhitelisted?: boolean,
  quotedMessagePrefix?: string,
  reputation?: number,
  messageId?: number,
  protectContent?: boolean,
  messageThreadId?: number
): Promise<any> {
  return relaySingleMessageToRecipient(
    ctx,
    ctx.dbUser!.telegram_id,
    msg,
    messageType,
    rankEmoji,
    alias,
    replyToAlias,
    replyToMessageId,
    RELAY_CONFIG.MAX_RETRIES,
    roleId,
    isWhitelisted,
    quotedMessagePrefix,
    reputation,
    messageId,
    protectContent,
    messageThreadId
  );
}
