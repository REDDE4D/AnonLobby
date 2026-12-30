// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Dispute Notification Service
 *
 * Sends cross-user dedupe dispute notifications to the admin group with three
 * action buttons (Confirm duplicate / Whitelist pair / Dismiss). Edits the
 * notification in-place when the dispute is resolved.
 */

import { Api, InlineKeyboard } from "grammy";
import { logger } from "../../utils/logger";
import * as dynamicSettings from "../../utils/dynamicSettings";
import { escapeHtml } from "../../utils/telegram";
import { queryOne, saveTopicMessage } from "../../db";
import type { Dispute } from "./disputeService";

export interface DisputeNotificationOpts {
  disputerAlias: string;
  originalSenderAlias: string;
}

/**
 * Send a cross-user dispute notification to the admin group with three action
 * buttons (Confirm / Whitelist / Dismiss). Records the resulting message_id +
 * chat_id on the dispute row so we can edit it later when the dispute resolves.
 */
export async function sendDisputeNotification(
  telegram: Api,
  dispute: Dispute,
  opts: DisputeNotificationOpts
): Promise<void> {
  const adminGroupChatId = dynamicSettings.getAdminGroupChatId();
  if (!adminGroupChatId) {
    logger.warn("No admin group configured; skipping dispute notification", {
      disputeId: dispute.id,
    });
    return;
  }

  const text =
    `🟠 <b>Cross-user duplicate dispute</b>  (#${dispute.id}, tier ${dispute.tier})\n\n` +
    `<b>Disputer:</b> ${escapeHtml(opts.disputerAlias)} <code>(ID ${dispute.disputer_user_id})</code>\n` +
    `<b>Original sender:</b> ${escapeHtml(opts.originalSenderAlias)} <code>(ID ${dispute.original_sender_user_id})</code>\n\n` +
    `The system matched these as the same media. ` +
    `The disputer says they are not duplicates. ` +
    `Review both files on the dashboard or use the buttons below.`;

  const keyboard = new InlineKeyboard()
    .text("✅ Confirm duplicate", `dispute_confirm:${dispute.id}`)
    .text("🆗 Whitelist pair", `dispute_whitelist:${dispute.id}`)
    .row()
    .text("🗑️ Dismiss", `dispute_dismiss:${dispute.id}`);

  const flagTopicIdStr = dynamicSettings.getFlagTopicId();
  const flagTopicId = flagTopicIdStr ? parseInt(flagTopicIdStr, 10) : undefined;

  const sendOptions: any = { parse_mode: "HTML", reply_markup: keyboard };
  if (flagTopicId) sendOptions.message_thread_id = flagTopicId;

  const sent = await telegram.sendMessage(adminGroupChatId, text, sendOptions);

  await queryOne(
    `UPDATE dedupe_disputes
        SET admin_notification_message_id = $1, admin_notification_chat_id = $2
      WHERE id = $3`,
    [sent.message_id, adminGroupChatId, dispute.id]
  );

  if (flagTopicId) {
    await saveTopicMessage(
      sent.message_id,
      parseInt(adminGroupChatId, 10),
      flagTopicId,
      "flag"
    );
  }

  logger.info("Dispute notification sent to admin group", {
    disputeId: dispute.id,
    notificationMessageId: sent.message_id,
  });
}

/**
 * Edit the previously-sent admin group notification to reflect a resolved state.
 * No-op if we never stored a message_id (e.g. when no admin group was configured).
 */
export async function editDisputeNotificationResolved(
  telegram: Api,
  dispute: Dispute
): Promise<void> {
  if (!dispute.admin_notification_message_id || !dispute.admin_notification_chat_id) return;

  const verb =
    dispute.status === "whitelisted"
      ? "Whitelisted ✅"
      : dispute.status === "confirmed_duplicate"
        ? "Confirmed duplicate ✅"
        : dispute.status === "dismissed"
          ? "Dismissed 🗑️"
          : dispute.status;

  const text =
    `🟠 <b>Cross-user duplicate dispute</b>  (#${dispute.id})\n` +
    `<b>Resolution:</b> ${verb} by mod ${dispute.resolved_by_user_id ?? "?"}` +
    (dispute.resolution_note
      ? `\n<b>Note:</b> ${escapeHtml(dispute.resolution_note)}`
      : "");

  try {
    await telegram.editMessageText(
      dispute.admin_notification_chat_id,
      dispute.admin_notification_message_id,
      text,
      { parse_mode: "HTML", reply_markup: { inline_keyboard: [] } }
    );
  } catch (err) {
    logger.warn("Failed to edit dispute notification (likely too old)", {
      err,
      disputeId: dispute.id,
    });
  }
}
