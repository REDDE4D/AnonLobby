// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import type { Api } from "grammy";
import { deleteMessageWithRetry } from "./telegram";
import { logger } from "./logger";

/** Best-effort cleanup of an optional, already tracked relay status. */
export async function deleteRelayProgressMessage(
  telegram: Api,
  chatId: number,
  progressMessageId?: number
): Promise<void> {
  if (progressMessageId === undefined) return;

  try {
    const result = await deleteMessageWithRetry(telegram, chatId, progressMessageId);
    if (!result.success && !result.isPermanent) {
      logger.warn("Failed to delete relay progress message", {
        chatId, progressMessageId, error: result.error,
      });
    }
  } catch (error) {
    // A UI cleanup failure must never trigger a retry of the media delivery.
    logger.warn("Failed to delete relay progress message", { chatId, progressMessageId, error });
  }
}
