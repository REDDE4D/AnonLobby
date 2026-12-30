// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Federation Service (Bot-Side)
 *
 * Communicates with the dashboard's federation API to handle:
 * - User assignment (auto-balance across federated bots)
 * - Alias uniqueness checks (global across federation)
 * - Ban sync notifications
 * - Federation info caching
 */

import { logger } from "../../utils/logger";
import { settingsManager } from "../../utils/settingsManager";
import { refreshFromFederationInfo as refreshPeerAllowlist } from "./syncedRelay/peerAllowlist";
import { federationFanoutQueue } from "../../queue";

// ── Types ──────────────────────────────────────────────────────────────────

export interface FederationInfo {
  _id: string;
  name: string;
  botIds: string[];
  adminGroupChatId?: string;
  settings: {
    autoSyncBans: boolean;
    globalAliases: boolean;
    autoBalance: boolean;
    sharedAdminGroup: boolean;
    /**
     * When true, peer bots replay each other's messages via Bot API 10.0 bot-to-bot.
     * Optional in the type because dashboards that predate this feature omit the field
     * entirely; missing is treated as `false` by `isSyncedRelayEnabled()`.
     */
    syncedRelay?: boolean;
    /** Bounded retry TTL (ms) for federation-fanout jobs. Default 300_000. */
    syncedRelayRetryTtlMs?: number;
  };
  /** HMAC secret shared by all peers; required when syncedRelay is true. */
  peerSecret?: string;
  /** Previous secret accepted during a 5-minute rotation grace window. */
  peerSecretPrevious?: string;
  bots: Array<{
    _id: string;
    name: string;
    telegramBotUsername?: string;
    lobbyName?: string;
    status: string;
  }>;
}

export interface UserAssignmentResult {
  status: "assigned" | "banned" | "error";
  assignedBotId?: string;
  botUsername?: string;
  reason?: string;
  transferredFrom?: string;
}

export interface AliasCheckResult {
  available: boolean;
}

// ── Constants ──────────────────────────────────────────────────────────────

const FEDERATION_CACHE_TTL = 5 * 60 * 1000; // 5 minutes
const REQUEST_TIMEOUT_MS = 5000;

// ── Module State ───────────────────────────────────────────────────────────

let cachedFederationInfo: FederationInfo | null | undefined = undefined; // undefined = never fetched
let lastFederationFetch = 0;
let refreshInterval: ReturnType<typeof setInterval> | null = null;

/**
 * Tracks whether synced-relay was enabled on the previous successful refresh.
 * Starts as false so that initial startup (undefined → true) never triggers a drain.
 * Only a true → false transition drains the queue.
 */
let previousSyncedRelayState = false;

// Redis-like known users set (in-memory for simplicity — only used to skip
// dashboard calls for users we already know about)
const knownUserIds = new Set<number>();

// ── Helpers ────────────────────────────────────────────────────────────────

function hasDashboardConfig(): boolean {
  return (
    settingsManager.getDashboardUrl() !== null &&
    settingsManager.getDashboardApiKey() !== null &&
    settingsManager.getDashboardBotId() !== null
  );
}

function dashboardHeaders(): Record<string, string> {
  return {
    "Content-Type": "application/json",
    "X-Bot-API-Key": settingsManager.getDashboardApiKey()!,
    "X-Bot-Id": settingsManager.getDashboardBotId()!,
  };
}

async function fetchWithTimeout(
  url: string,
  options: RequestInit,
  timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

// ── Federation Info Cache ──────────────────────────────────────────────────

/**
 * Fetch and cache federation info for this bot.
 * Returns null if the bot is not in a federation.
 */
export async function refreshFederationInfo(): Promise<FederationInfo | null> {
  if (!hasDashboardConfig()) {
    cachedFederationInfo = null;
    return null;
  }

  try {
    const botId = settingsManager.getDashboardBotId()!;
    const dashboardUrl = settingsManager.getDashboardUrl()!;
    const url = new URL(`/api/federation/by-bot/${botId}`, dashboardUrl);

    const response = await fetchWithTimeout(url.toString(), {
      method: "GET",
      headers: dashboardHeaders(),
    });

    if (!response.ok) {
      logger.warn("[Federation] Dashboard returned non-OK for federation info", {
        status: response.status,
      });
      return cachedFederationInfo ?? null;
    }

    const data = await response.json();
    cachedFederationInfo = data as FederationInfo | null;

    // Keep peerAllowlist in sync so the federationGate has fresh data.
    const newSyncedRelayState = !!(
      cachedFederationInfo &&
      cachedFederationInfo.settings.syncedRelay &&
      cachedFederationInfo.peerSecret
    );

    if (newSyncedRelayState) {
      const myBotId = settingsManager.getDashboardBotId();
      refreshPeerAllowlist({
        peers: cachedFederationInfo!.bots
          .filter((b) => b._id !== myBotId && b.status === "active" && b.telegramBotUsername)
          .map((b) => ({ botId: b._id, username: b.telegramBotUsername! })),
        secret: cachedFederationInfo!.peerSecret,
        previousSecret: cachedFederationInfo!.peerSecretPrevious,
      });
    } else {
      refreshPeerAllowlist({ peers: [] });
    }

    // Kill switch: detect syncedRelay flip from on → off and drain pending jobs.
    // Only fires on true → false transitions; initial startup (false → any) is skipped.
    if (previousSyncedRelayState && !newSyncedRelayState) {
      logger.warn("[syncedRelay] feature disabled — draining federation-fanout queue");
      federationFanoutQueue
        .drain(true)
        .catch((err: unknown) =>
          logger.error("[syncedRelay] queue drain failed", { err }),
        );
    }
    previousSyncedRelayState = newSyncedRelayState;

    lastFederationFetch = Date.now();

    if (cachedFederationInfo) {
      logger.info("[Federation] Federation info cached", {
        name: cachedFederationInfo.name,
        botCount: cachedFederationInfo.botIds.length,
      });
    }

    return cachedFederationInfo;
  } catch (error) {
    logger.error("[Federation] Failed to fetch federation info", { error });
    return cachedFederationInfo ?? null;
  }
}

/**
 * Get cached federation info. Refreshes if stale.
 */
export async function getFederationInfo(): Promise<FederationInfo | null> {
  if (cachedFederationInfo === undefined || Date.now() - lastFederationFetch > FEDERATION_CACHE_TTL) {
    return refreshFederationInfo();
  }
  return cachedFederationInfo;
}

/**
 * Get cached federation info synchronously (may be stale or null).
 */
export function getCachedFederationInfo(): FederationInfo | null {
  return cachedFederationInfo ?? null;
}

/**
 * Check if this bot is part of a federation.
 */
export function isInFederation(): boolean {
  return cachedFederationInfo != null;
}

/**
 * Start auto-refresh of federation info.
 */
export function startFederationRefresh(intervalMs = FEDERATION_CACHE_TTL): void {
  if (refreshInterval) return;
  refreshInterval = setInterval(() => {
    refreshFederationInfo().catch((err) =>
      logger.error("[Federation] Auto-refresh failed", { error: err }),
    );
  }, intervalMs);
}

/**
 * Stop auto-refresh.
 */
export function stopFederationRefresh(): void {
  if (refreshInterval) {
    clearInterval(refreshInterval);
    refreshInterval = null;
  }
}

// ── User Assignment ────────────────────────────────────────────────────────

/**
 * Check if a user is already known locally (skip dashboard call).
 */
export function isKnownUser(telegramId: number): boolean {
  return knownUserIds.has(telegramId);
}

/**
 * Mark a user as known locally.
 */
export function addKnownUser(telegramId: number): void {
  knownUserIds.add(telegramId);
}

/**
 * Remove a user from the known set (e.g., after transfer).
 */
export function removeKnownUser(telegramId: number): void {
  knownUserIds.delete(telegramId);
}

/**
 * Check user assignment with the dashboard.
 * Returns assignment result or fails open (assigns to current bot).
 *
 * @param telegramId - The Telegram user ID to check.
 * @param needsCopy - When true, tells the dashboard that the local user
 *   record is a skeleton (no alias yet) and to attempt to copy their data
 *   from a peer bot even if the federation assignment already exists. This
 *   lets admins (and other existing federation users) skip onboarding when
 *   joining a new federated bot, instead of being treated as brand-new.
 */
export async function checkUserAssignment(
  telegramId: number,
  needsCopy = false,
): Promise<UserAssignmentResult> {
  const federation = getCachedFederationInfo();
  if (!federation || !hasDashboardConfig()) {
    return { status: "assigned", assignedBotId: settingsManager.getDashboardBotId() || undefined };
  }

  try {
    const dashboardUrl = settingsManager.getDashboardUrl()!;
    const botId = settingsManager.getDashboardBotId()!;
    const url = new URL("/api/federation/check-user", dashboardUrl);

    const response = await fetchWithTimeout(url.toString(), {
      method: "POST",
      headers: dashboardHeaders(),
      body: JSON.stringify({
        telegramId,
        botId,
        federationId: federation._id,
        needsCopy,
      }),
    });

    if (!response.ok) {
      logger.warn("[Federation] check-user returned non-OK", {
        status: response.status,
      });
      // Fail open — allow user to join this bot
      return { status: "assigned", assignedBotId: botId };
    }

    return (await response.json()) as UserAssignmentResult;
  } catch (error) {
    logger.error("[Federation] check-user request failed", { error });
    // Fail open
    return { status: "assigned", assignedBotId: settingsManager.getDashboardBotId() || undefined };
  }
}

/**
 * Verify this user is assigned to the current bot in the federation.
 * Uses the knownUserIds fast-path; only calls the dashboard if the user
 * is not yet cached. Returns true when the user belongs here (or the bot
 * is not in a federation), false when they should be redirected elsewhere.
 *
 * On success the user is added to knownUserIds so subsequent calls are free.
 * On dashboard failure the function returns true (fail-open) but does NOT
 * cache, so the next call retries.
 */
export async function verifyUserBelongsHere(telegramId: number): Promise<boolean> {
  if (!isInFederation()) return true;
  if (isKnownUser(telegramId)) return true;

  try {
    const assignment = await checkUserAssignment(telegramId);
    const myBotId = settingsManager.getDashboardBotId();

    if (assignment.status === "banned") return false;
    if (
      assignment.status === "assigned" &&
      assignment.assignedBotId &&
      assignment.assignedBotId !== myBotId
    ) {
      return false;
    }

    // Belongs here — cache it
    addKnownUser(telegramId);
    return true;
  } catch {
    // Fail open but do NOT cache
    return true;
  }
}

// ── Alias Uniqueness ───────────────────────────────────────────────────────

/**
 * Check if an alias is available across the federation.
 * Fails open (returns available) if dashboard is unreachable.
 */
export async function checkAliasAvailability(
  alias: string,
  telegramId: number,
): Promise<AliasCheckResult> {
  const federation = getCachedFederationInfo();
  if (!federation || !federation.settings.globalAliases || !hasDashboardConfig()) {
    return { available: true };
  }

  try {
    const dashboardUrl = settingsManager.getDashboardUrl()!;
    const url = new URL("/api/federation/check-alias", dashboardUrl);

    const response = await fetchWithTimeout(url.toString(), {
      method: "POST",
      headers: dashboardHeaders(),
      body: JSON.stringify({
        alias,
        telegramId,
        federationId: federation._id,
      }),
    });

    if (!response.ok) {
      logger.warn("[Federation] check-alias returned non-OK", {
        status: response.status,
      });
      return { available: true }; // Fail open
    }

    return (await response.json()) as AliasCheckResult;
  } catch (error) {
    logger.error("[Federation] check-alias request failed", { error });
    return { available: true }; // Fail open
  }
}

// ── Role Sync ──────────────────────────────────────────────────────────────

/**
 * Notify the dashboard that a user's role changed, so it can sync to peer bots.
 * Fire-and-forget — does not block the local role change.
 * Only syncs system roles (user, mod, admin) since custom role IDs differ per bot.
 */
export function notifyRoleSync(
  telegramId: number,
  roleName: string,
  changedBy?: string,
): void {
  const federation = getCachedFederationInfo();
  if (!federation || !hasDashboardConfig()) {
    return;
  }

  // Only sync system roles that exist consistently across bots
  const syncableRoles = ["user", "mod", "admin"];
  if (!syncableRoles.includes(roleName)) {
    return;
  }

  const dashboardUrl = settingsManager.getDashboardUrl()!;
  const botId = settingsManager.getDashboardBotId()!;
  const url = new URL("/api/federation/role-sync", dashboardUrl);

  fetchWithTimeout(url.toString(), {
    method: "POST",
    headers: dashboardHeaders(),
    body: JSON.stringify({
      telegramId,
      federationId: federation._id,
      roleName,
      changedBy,
      sourceBotId: botId,
    }),
  }, 10000).catch((error) => {
    logger.error("[Federation] role-sync notification failed", { error, telegramId });
  });
}

// ── Cross-Bot Announcements ────────────────────────────────────────────────

/**
 * Ask the dashboard to forward an announcement to every peer bot in this
 * federation. Uses the bot-facing `/api/federation/announce-peers` endpoint
 * which authenticates via `X-Bot-API-Key` (the old path hit a session-auth
 * dashboard route and always 401'd silently, so announcements never reached
 * peer bots).
 *
 * Returns the number of peer bots that successfully enqueued the job.
 */
export async function forwardAnnouncementToPeers(
  message: string,
): Promise<{ forwarded: number; total: number } | null> {
  const federation = getCachedFederationInfo();
  if (!federation || !hasDashboardConfig()) {
    return null;
  }

  try {
    const dashboardUrl = settingsManager.getDashboardUrl()!;
    const url = new URL("/api/federation/announce-peers", dashboardUrl);

    const response = await fetchWithTimeout(
      url.toString(),
      {
        method: "POST",
        headers: dashboardHeaders(),
        body: JSON.stringify({
          message,
          federationId: federation._id,
        }),
      },
      20000,
    );

    if (!response.ok) {
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      logger.error("[Federation] announce-peers returned non-OK", {
        status: response.status,
        error: body.error,
      });
      return null;
    }

    const data = (await response.json()) as {
      forwarded: number;
      results: Array<{ botId: string; success: boolean; error?: string }>;
    };

    const failed = data.results.filter((r) => !r.success);
    if (failed.length > 0) {
      logger.warn("[Federation] Some peers failed to enqueue announcement", {
        failed,
      });
    }

    return { forwarded: data.forwarded, total: data.results.length };
  } catch (error) {
    logger.error("[Federation] announce-peers request failed", { error });
    return null;
  }
}

// ── Capacity Redirect ─────────────────────────────────────────────────────

/**
 * Ask the dashboard to find an alternative bot with capacity in the federation.
 * Used when the current bot is full to redirect new users to a peer bot.
 * Returns the alternative bot info, or null if none available.
 */
export async function findAvailableFederationBot(
  telegramId: number,
): Promise<{ botId: string; botUsername?: string } | null> {
  const federation = getCachedFederationInfo();
  if (!federation || !hasDashboardConfig()) {
    return null;
  }

  try {
    const dashboardUrl = settingsManager.getDashboardUrl()!;
    const botId = settingsManager.getDashboardBotId()!;
    const url = new URL("/api/federation/find-available-bot", dashboardUrl);

    const response = await fetchWithTimeout(url.toString(), {
      method: "POST",
      headers: dashboardHeaders(),
      body: JSON.stringify({
        telegramId,
        botId,
        federationId: federation._id,
      }),
    });

    if (!response.ok) {
      logger.warn("[Federation] find-available-bot returned non-OK", {
        status: response.status,
      });
      return null;
    }

    const data = (await response.json()) as {
      found: boolean;
      botId?: string;
      botUsername?: string;
    };
    if (data.found && data.botId) {
      // Clear cached known-user status so the user gets a fresh federation
      // check when they /start on the new bot.
      removeKnownUser(telegramId);
      return { botId: data.botId, botUsername: data.botUsername };
    }
    return null;
  } catch (error) {
    logger.error("[Federation] find-available-bot request failed", { error });
    return null;
  }
}

// ── Ban Sync ───────────────────────────────────────────────────────────────

/**
 * Notify the dashboard that a user was banned, so it can sync to peer bots.
 * Fire-and-forget — does not block the local ban.
 */
export function notifyBanSync(
  telegramId: number,
  reason?: string,
  bannedBy?: string,
): void {
  const federation = getCachedFederationInfo();
  if (!federation || !federation.settings.autoSyncBans || !hasDashboardConfig()) {
    return;
  }

  const dashboardUrl = settingsManager.getDashboardUrl()!;
  const botId = settingsManager.getDashboardBotId()!;
  const url = new URL("/api/federation/ban-sync", dashboardUrl);

  // Fire and forget
  fetchWithTimeout(url.toString(), {
    method: "POST",
    headers: dashboardHeaders(),
    body: JSON.stringify({
      telegramId,
      federationId: federation._id,
      reason,
      bannedBy,
      sourceBotId: botId,
    }),
  }, 10000).catch((error) => {
    logger.error("[Federation] ban-sync notification failed", { error, telegramId });
  });
}

// ── Synced Relay helpers ───────────────────────────────────────────────────

/**
 * Whether synced-relay mode is enabled for this bot's federation.
 * Returns false when the bot is not in a federation, or the setting is off,
 * or no peer secret has been issued.
 */
export function isSyncedRelayEnabled(): boolean {
  const fed = getCachedFederationInfo();
  return !!(fed && fed.settings.syncedRelay && fed.peerSecret);
}

/**
 * Get peers (everyone in the federation except this bot) along with the
 * shared HMAC secret. Returns null when synced relay is disabled.
 */
export function getSyncedRelayPeers(): {
  peers: Array<{ botId: string; username: string }>;
  secret: string;
  previousSecret?: string;
} | null {
  const fed = getCachedFederationInfo();
  if (!fed || !isSyncedRelayEnabled()) return null;
  const myBotId = settingsManager.getDashboardBotId();
  const peers = fed.bots
    .filter((b) => b._id !== myBotId && b.status === "active" && b.telegramBotUsername)
    .map((b) => ({ botId: b._id, username: b.telegramBotUsername! }));
  return {
    peers,
    secret: fed.peerSecret!,
    previousSecret: fed.peerSecretPrevious,
  };
}
