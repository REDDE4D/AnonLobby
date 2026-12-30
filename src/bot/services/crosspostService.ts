// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Crosspost Detection Service
 *
 * Bot-side client for the dashboard's crosspost prevention API.
 * When the relay worker processes a media message, it calls this service
 * to check whether the same media has been posted on other bot instances.
 *
 * Communicates with:
 *   POST /api/crosspost/check
 *   GET  /api/crosspost/settings/:botId
 */

import { logger } from "../../utils/logger";
import { settingsManager } from "../../utils/settingsManager";

// ── Types ──────────────────────────────────────────────────────────────────

export interface CrosspostCheckResult {
  safe: boolean;
  matchedBots?: Array<{ bot_id: string; sender_telegram_id: number }>;
}

export interface CrosspostSettings {
  enabled: boolean;
  timeWindowSeconds: number;
  action: string;
  failMode: "open" | "closed";
  checkedTypes: string[];
}

// ── Constants ──────────────────────────────────────────────────────────────

const DEFAULT_CHECKED_TYPES = new Set([
  "photo",
  "video",
  "document",
  "animation",
]);
const CHECK_TIMEOUT_MS = 2000;
const SETTINGS_CACHE_TTL = 5 * 60 * 1000; // 5 minutes

// ── Module State ───────────────────────────────────────────────────────────

let cachedSettings: CrosspostSettings | null = null;
let lastSettingsFetch = 0;

// ── Helpers ────────────────────────────────────────────────────────────────

/**
 * Returns true when the bot has enough dashboard configuration to make API calls.
 */
function hasDashboardConfig(): boolean {
  return (
    settingsManager.getDashboardUrl() !== null &&
    settingsManager.getDashboardApiKey() !== null &&
    settingsManager.getDashboardBotId() !== null
  );
}

/**
 * Build common headers for dashboard API requests.
 */
function dashboardHeaders(): Record<string, string> {
  return {
    "Content-Type": "application/json",
    "X-Bot-API-Key": settingsManager.getDashboardApiKey()!,
    "X-Bot-Id": settingsManager.getDashboardBotId()!,
  };
}

/**
 * Determine the fail-mode result.
 * "open"   -> treat as safe (don't block legitimate messages when dashboard is unavailable)
 * "closed" -> treat as unsafe (reject on uncertainty)
 */
function failModeResult(): CrosspostCheckResult {
  const mode = cachedSettings?.failMode ?? "open";
  return { safe: mode === "open" };
}

// ── Public API ─────────────────────────────────────────────────────────────

/**
 * Check whether a piece of media has been cross-posted to another bot instance.
 *
 * Returns `{ safe: true }` immediately when crosspost detection is disabled
 * or the message type is not one that we check.
 *
 * On timeout / network error the behaviour depends on `failMode`:
 *   "open"   -> { safe: true }
 *   "closed" -> { safe: false }
 */
export async function checkCrosspost(
  fileUniqueId: string,
  messageType: string,
  senderTelegramId: number,
  isFederated = false,
): Promise<CrosspostCheckResult> {
  // Federated incoming messages are already validated by the origin bot — skip crosspost check.
  if (isFederated) return { safe: true };

  // Fast exit if crosspost checking is not applicable
  if (!isCrosspostEnabled()) {
    return { safe: true };
  }

  if (!isCheckedType(messageType)) {
    return { safe: true };
  }

  const dashboardUrl = settingsManager.getDashboardUrl()!;

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), CHECK_TIMEOUT_MS);

  try {
    const url = new URL("/api/crosspost/check", dashboardUrl);

    const response = await fetch(url.toString(), {
      method: "POST",
      headers: dashboardHeaders(),
      body: JSON.stringify({
        file_unique_id: fileUniqueId,
        sender_telegram_id: senderTelegramId,
        message_type: messageType,
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      logger.error("[CrosspostService] Dashboard returned non-OK status", {
        status: response.status,
        statusText: response.statusText,
      });
      return failModeResult();
    }

    const data = (await response.json()) as {
      safe: boolean;
      matched_bots?: Array<{ bot_id: string; sender_telegram_id: number }>;
    };

    if (!data.safe) {
      logger.warn("[CrosspostService] Crosspost detected", {
        fileUniqueId,
        messageType,
        senderTelegramId,
        matchedBots: data.matched_bots,
      });
    }

    return {
      safe: data.safe,
      matchedBots: data.matched_bots,
    };
  } catch (error: unknown) {
    const isAbort =
      error instanceof DOMException && error.name === "AbortError";

    if (isAbort) {
      logger.warn("[CrosspostService] Crosspost check timed out", {
        fileUniqueId,
        timeoutMs: CHECK_TIMEOUT_MS,
      });
    } else {
      logger.error("[CrosspostService] Crosspost check failed", {
        error: error instanceof Error ? error.message : error,
        fileUniqueId,
      });
    }

    return failModeResult();
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Fetch crosspost settings from the dashboard and cache them locally.
 *
 * @param force  When true, bypass the cache TTL and always fetch fresh settings.
 * @returns The fetched settings, or null if the fetch failed / was skipped.
 */
export async function refreshSettings(
  force = false
): Promise<CrosspostSettings | null> {
  if (!hasDashboardConfig()) {
    return null;
  }

  // Respect cache TTL unless forced
  if (!force && cachedSettings && Date.now() - lastSettingsFetch < SETTINGS_CACHE_TTL) {
    return cachedSettings;
  }

  const dashboardUrl = settingsManager.getDashboardUrl()!;
  const botId = settingsManager.getDashboardBotId()!;

  try {
    const url = new URL(`/api/crosspost/settings/${encodeURIComponent(botId)}`, dashboardUrl);

    const response = await fetch(url.toString(), {
      method: "GET",
      headers: dashboardHeaders(),
    });

    if (!response.ok) {
      logger.error("[CrosspostService] Failed to fetch crosspost settings", {
        status: response.status,
        statusText: response.statusText,
      });
      // Keep old cached settings if available
      return cachedSettings;
    }

    const data = (await response.json()) as CrosspostSettings;

    cachedSettings = {
      enabled: data.enabled,
      timeWindowSeconds: data.timeWindowSeconds,
      action: data.action,
      failMode: data.failMode === "closed" ? "closed" : "open",
      checkedTypes: Array.isArray(data.checkedTypes)
        ? data.checkedTypes
        : Array.from(DEFAULT_CHECKED_TYPES),
    };
    lastSettingsFetch = Date.now();

    logger.info("[CrosspostService] Refreshed crosspost settings", {
      enabled: cachedSettings.enabled,
      failMode: cachedSettings.failMode,
      action: cachedSettings.action,
      checkedTypes: cachedSettings.checkedTypes,
    });

    return cachedSettings;
  } catch (error) {
    logger.error("[CrosspostService] Error fetching crosspost settings", {
      error: error instanceof Error ? error.message : error,
    });
    // Keep old cached settings if available
    return cachedSettings;
  }
}

/**
 * Whether crosspost detection is currently enabled and operational.
 *
 * Returns false if:
 *  - No dashboard URL / API key / bot ID configured
 *  - Settings have never been fetched successfully
 *  - Cached settings say `enabled: false`
 */
export function isCrosspostEnabled(): boolean {
  if (!hasDashboardConfig()) {
    return false;
  }

  if (!cachedSettings) {
    return false;
  }

  return cachedSettings.enabled;
}

/**
 * Whether the given message type is one that we check for crossposts.
 * Uses the `checkedTypes` list from cached settings when available,
 * or falls back to the default set.
 */
export function isCheckedType(messageType: string): boolean {
  if (cachedSettings && Array.isArray(cachedSettings.checkedTypes)) {
    return cachedSettings.checkedTypes.includes(messageType);
  }

  return DEFAULT_CHECKED_TYPES.has(messageType);
}
