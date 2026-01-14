/**
 * Maintenance Text Handler
 *
 * Handles text input for maintenance mode operations:
 * - Custom reason input (before starting or during maintenance)
 * - Custom duration input
 */

import { BotContext } from "../../middleware/auth";
import { logger } from "../../../utils/logger";
import { sendMessageRateLimited } from "../../services/rateLimit";
import { Markup } from "telegraf";
import { LRUCache } from "lru-cache";

// Session types
interface MaintenanceReasonSession {
  type: "set_before_start" | "edit_during_maintenance";
  createdAt: number;
}

interface MaintenanceDurationSession {
  customReason?: string; // Optional custom reason set before
  createdAt: number;
}

// Session caches with 30-minute TTL
const maintenanceReasonSessions = new LRUCache<number, MaintenanceReasonSession>({
  max: 100,
  ttl: 30 * 60 * 1000, // 30 minutes
});

const maintenanceDurationSessions = new LRUCache<number, MaintenanceDurationSession>({
  max: 100,
  ttl: 30 * 60 * 1000, // 30 minutes
});

// Store custom reasons before maintenance starts (for use with duration selection)
const pendingCustomReasons = new LRUCache<number, string>({
  max: 100,
  ttl: 30 * 60 * 1000, // 30 minutes
});

/**
 * Add a maintenance reason input session
 */
export function addMaintenanceReasonSession(
  telegramId: number,
  type: "set_before_start" | "edit_during_maintenance"
): void {
  maintenanceReasonSessions.set(telegramId, {
    type,
    createdAt: Date.now(),
  });
}

/**
 * Get a maintenance reason input session
 */
export function getMaintenanceReasonSession(
  telegramId: number
): MaintenanceReasonSession | undefined {
  return maintenanceReasonSessions.get(telegramId);
}

/**
 * Clear a maintenance reason input session
 */
export function clearMaintenanceReasonSession(telegramId: number): void {
  maintenanceReasonSessions.delete(telegramId);
}

/**
 * Add a maintenance duration input session
 */
export function addMaintenanceDurationSession(telegramId: number): void {
  const customReason = pendingCustomReasons.get(telegramId);
  maintenanceDurationSessions.set(telegramId, {
    customReason,
    createdAt: Date.now(),
  });
}

/**
 * Get a maintenance duration input session
 */
export function getMaintenanceDurationSession(
  telegramId: number
): MaintenanceDurationSession | undefined {
  return maintenanceDurationSessions.get(telegramId);
}

/**
 * Clear a maintenance duration input session
 */
export function clearMaintenanceDurationSession(telegramId: number): void {
  maintenanceDurationSessions.delete(telegramId);
}

/**
 * Get pending custom reason for a user
 */
export function getPendingCustomReason(telegramId: number): string | undefined {
  return pendingCustomReasons.get(telegramId);
}

/**
 * Clear pending custom reason
 */
export function clearPendingCustomReason(telegramId: number): void {
  pendingCustomReasons.delete(telegramId);
}

/**
 * Check if user has any active maintenance session
 */
export function hasMaintenanceSession(telegramId: number): boolean {
  return (
    maintenanceReasonSessions.has(telegramId) ||
    maintenanceDurationSessions.has(telegramId)
  );
}

/**
 * Handle maintenance reason input
 */
export async function handleMaintenanceReasonInput(
  ctx: BotContext,
  user: any
): Promise<void> {
  const session = getMaintenanceReasonSession(user.telegram_id);
  if (!session) return;

  const messageText =
    ctx.message && "text" in ctx.message ? ctx.message.text : "";
  const reason = messageText.trim();

  // Validate reason
  if (reason.length === 0) {
    await sendMessageRateLimited(
      ctx.telegram,
      ctx.chat!.id,
      "❌ Reason cannot be empty. Please provide a valid reason.",
      { parse_mode: "HTML" }
    );
    return;
  }

  if (reason.length > 500) {
    await sendMessageRateLimited(
      ctx.telegram,
      ctx.chat!.id,
      "❌ Reason is too long. Please keep it under 500 characters.",
      { parse_mode: "HTML" }
    );
    return;
  }

  // Clear the session
  clearMaintenanceReasonSession(user.telegram_id);

  try {
    if (session.type === "set_before_start") {
      // Store the custom reason for use when starting maintenance
      pendingCustomReasons.set(user.telegram_id, reason);

      await sendMessageRateLimited(
        ctx.telegram,
        ctx.chat!.id,
        `✅ <b>Reason Set</b>\n\n` +
          `Reason: <i>${reason}</i>\n\n` +
          `Now select a duration to start maintenance:`,
        {
          parse_mode: "HTML",
          reply_markup: Markup.inlineKeyboard([
            [
              Markup.button.callback("15 minutes", `maintenance:start_with_reason:15`),
              Markup.button.callback("30 minutes", `maintenance:start_with_reason:30`),
              Markup.button.callback("1 hour", `maintenance:start_with_reason:60`),
            ],
            [
              Markup.button.callback("2 hours", `maintenance:start_with_reason:120`),
              Markup.button.callback("4 hours", `maintenance:start_with_reason:240`),
              Markup.button.callback("Custom...", `maintenance:custom_duration_with_reason`),
            ],
            [
              Markup.button.callback("❌ Cancel", "control:maintenance"),
            ],
          ]).reply_markup,
        }
      );
    } else if (session.type === "edit_during_maintenance") {
      // Update the reason during active maintenance
      const { updateMaintenanceReason } = await import(
        "../../services/maintenanceService"
      );

      await updateMaintenanceReason(reason, user.telegram_id, user.alias!);

      await sendMessageRateLimited(
        ctx.telegram,
        ctx.chat!.id,
        `✅ <b>Reason Updated</b>\n\n` +
          `New reason: <i>${reason}</i>\n\n` +
          `All user notification messages will be updated.`,
        {
          parse_mode: "HTML",
          reply_markup: Markup.inlineKeyboard([
            [Markup.button.callback("🛠️ Back to Maintenance", "control:maintenance")],
            [Markup.button.callback("❌ Close", "settings_menu:close")],
          ]).reply_markup,
        }
      );
    }
  } catch (error) {
    logger.error("Failed to handle maintenance reason input", { error });
    await sendMessageRateLimited(
      ctx.telegram,
      ctx.chat!.id,
      `❌ Failed to set reason: ${
        error instanceof Error ? error.message : "Unknown error"
      }`,
      { parse_mode: "HTML" }
    );
  }
}

/**
 * Handle maintenance duration input
 */
export async function handleMaintenanceDurationInput(
  ctx: BotContext,
  user: any
): Promise<void> {
  const session = getMaintenanceDurationSession(user.telegram_id);
  if (!session) return;

  const messageText =
    ctx.message && "text" in ctx.message ? ctx.message.text : "";
  const durationStr = messageText.trim();

  // Validate duration
  const duration = parseInt(durationStr, 10);

  if (isNaN(duration) || duration < 0) {
    await sendMessageRateLimited(
      ctx.telegram,
      ctx.chat!.id,
      "❌ Please enter a valid number of minutes (0 or more).",
      { parse_mode: "HTML" }
    );
    return;
  }

  if (duration > 10080) {
    // Max 1 week
    await sendMessageRateLimited(
      ctx.telegram,
      ctx.chat!.id,
      "❌ Duration cannot exceed 10080 minutes (1 week).",
      { parse_mode: "HTML" }
    );
    return;
  }

  // Get custom reason if set
  const customReason = session.customReason || pendingCustomReasons.get(user.telegram_id);

  // Clear sessions
  clearMaintenanceDurationSession(user.telegram_id);
  clearPendingCustomReason(user.telegram_id);

  try {
    const { startMaintenance } = await import("../../services/maintenanceService");

    const reason = customReason || "System maintenance";
    const durationDisplay =
      duration === 0
        ? "Indefinite"
        : duration >= 60
          ? `${Math.floor(duration / 60)}h ${duration % 60}m`
          : `${duration} minutes`;

    await sendMessageRateLimited(
      ctx.telegram,
      ctx.chat!.id,
      `🛠️ <b>Starting Maintenance Mode...</b>\n\n` +
        `Duration: ${durationDisplay}\n` +
        `Reason: ${reason}\n\n` +
        `<i>Notifying all users...</i>`,
      { parse_mode: "HTML" }
    );

    const stats = await startMaintenance(reason, duration, user.telegram_id, user.alias!);

    await sendMessageRateLimited(
      ctx.telegram,
      ctx.chat!.id,
      `✅ <b>Maintenance Mode Started</b>\n\n` +
        `Duration: ${durationDisplay}\n` +
        `Reason: ${reason}\n\n` +
        `<b>Notifications sent:</b> ${stats.sent}\n` +
        `<b>Failed:</b> ${stats.failed}`,
      {
        parse_mode: "HTML",
        reply_markup: Markup.inlineKeyboard([
          [Markup.button.callback("🛠️ Manage Maintenance", "control:maintenance")],
          [Markup.button.callback("❌ Close", "settings_menu:close")],
        ]).reply_markup,
      }
    );
  } catch (error) {
    logger.error("Failed to start maintenance with custom duration", { error });
    await sendMessageRateLimited(
      ctx.telegram,
      ctx.chat!.id,
      `❌ Failed to start maintenance: ${
        error instanceof Error ? error.message : "Unknown error"
      }`,
      { parse_mode: "HTML" }
    );
  }
}
