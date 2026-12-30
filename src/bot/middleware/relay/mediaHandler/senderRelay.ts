// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Sender Relay Module
 *
 * Handles relaying messages back to the sender
 */

import { relaySingleMessageToRecipient, RelayParams } from "./singleMessageRelay";

/**
 * Relay message back to sender
 * This shows the sender what other users see when their message is relayed
 */
export async function relaySenderSingleMessage(
  params: Omit<RelayParams, 'recipientTelegramId'>
): Promise<any> {
  return relaySingleMessageToRecipient({
    ...params,
    recipientTelegramId: params.ctx.dbUser!.telegram_id,
  });
}
