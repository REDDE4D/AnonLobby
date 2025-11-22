/**
 * Sender Relay Module
 *
 * Handles relaying messages back to the sender
 */

import { BotContext } from "../../auth";
import { relaySingleMessageToRecipient, SupportedMessageTypes, RelayResult } from "./singleMessageRelay";
import { RELAY_CONFIG } from "../types";

/**
 * Relay message back to sender
 * This shows the sender what other users see when their message is relayed
 */
export async function relaySenderSingleMessage(
  ctx: BotContext,
  msg: SupportedMessageTypes,
  messageType: string,
  rankEmoji: string,
  alias: string,
  replyToAlias?: string,
  replyToMessageId?: number,
  role?: import("../../../../types/database").UserRole
): Promise<RelayResult> {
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
    role
  );
}
