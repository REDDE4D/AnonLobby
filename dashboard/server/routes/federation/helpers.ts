// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Shared helpers for federation routes.
 *
 * Contains bot-to-bot auth, cross-bot fetches, and user transfer helpers.
 * These are implementation details used by the route handlers and are not
 * exposed as public APIs.
 */

import { Request } from 'express';
import crypto from 'crypto';
import { BotModel } from '../../db/models.js';
import { getDecryptedApiKey } from '../../services/botRegistry.js';

// ============================================================================
// Bot-facing authentication
// ============================================================================

export interface BotAuthResult {
  authenticated: boolean;
  botId?: string;
}

/**
 * Authenticate a request coming from a bot using X-Bot-Api-Key + X-Bot-Id.
 * Uses constant-time comparison to prevent timing attacks.
 */
export async function authenticateBot(req: Request): Promise<BotAuthResult> {
  const apiKey = req.headers['x-bot-api-key'] as string | undefined;
  const botId = req.headers['x-bot-id'] as string | undefined;

  if (!apiKey || !botId) return { authenticated: false };

  const storedKey = await getDecryptedApiKey(botId);
  if (!storedKey) return { authenticated: false };

  const suppliedHash = crypto.createHmac('sha256', 'federation-auth').update(apiKey).digest();
  const storedHash = crypto.createHmac('sha256', 'federation-auth').update(storedKey).digest();

  if (!crypto.timingSafeEqual(suppliedHash, storedHash)) {
    return { authenticated: false };
  }

  return { authenticated: true, botId };
}

// ============================================================================
// Cross-bot fetch helpers
// ============================================================================

/**
 * Fetch actual active user counts from each bot's API.
 * Falls back to 0 if a bot is unreachable.
 */
export async function fetchLiveUserCounts(
  botIds: string[],
): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};

  await Promise.all(
    botIds.map(async (botId) => {
      try {
        const apiKey = await getDecryptedApiKey(botId);
        const bot = await BotModel.findById(botId).select('apiUrl').lean();
        if (!apiKey || !bot) { counts[botId] = 0; return; }

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 5000);

        try {
          const response = await fetch(`${bot.apiUrl}/api/federation/user-count`, {
            headers: { 'X-Dashboard-API-Key': apiKey },
            signal: controller.signal,
          });

          if (response.ok) {
            const data = await response.json() as any;
            counts[botId] = data?.count ?? 0;
          } else {
            counts[botId] = 0;
          }
        } finally {
          clearTimeout(timeout);
        }
      } catch {
        counts[botId] = 0;
      }
    }),
  );

  return counts;
}

/**
 * Check if a user is banned in any federation bot by calling each bot's API.
 * Returns the bot name if banned, null if not.
 */
export async function checkBanAcrossFederation(
  telegramId: number,
  botIds: string[],
): Promise<string | null> {
  const checks = botIds.map(async (botId) => {
    try {
      const apiKey = await getDecryptedApiKey(botId);
      const bot = await BotModel.findById(botId).select('apiUrl name').lean();
      if (!apiKey || !bot) return null;

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);

      try {
        const response = await fetch(
          `${bot.apiUrl}/api/users/by-telegram-id/${telegramId}`,
          {
            headers: {
              'X-Dashboard-API-Key': apiKey,
              'Content-Type': 'application/json',
            },
            signal: controller.signal,
          },
        );

        if (!response.ok) return null;
        const user = await response.json() as any;
        if (user?.is_banned) return bot.name;
      } finally {
        clearTimeout(timeout);
      }
    } catch {
      // Bot unreachable — don't block the user
    }
    return null;
  });

  const results = await Promise.all(checks);
  return results.find(r => r !== null) ?? null;
}

/**
 * Check if an alias is taken in any peer bot.
 */
export async function checkAliasAcrossFederation(
  alias: string,
  botIds: string[],
  requestingBotId: string,
): Promise<boolean> {
  const peerBotIds = botIds.filter(id => id !== requestingBotId);

  const checks = peerBotIds.map(async (botId) => {
    try {
      const apiKey = await getDecryptedApiKey(botId);
      const bot = await BotModel.findById(botId).select('apiUrl').lean();
      if (!apiKey || !bot) return false;

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);

      try {
        const url = new URL('/api/federation/check-alias', bot.apiUrl);
        url.searchParams.set('alias', alias);

        const response = await fetch(url.toString(), {
          headers: {
            'X-Dashboard-API-Key': apiKey,
            'Content-Type': 'application/json',
          },
          signal: controller.signal,
        });

        if (!response.ok) return false;
        const data = await response.json() as any;
        return data?.taken === true;
      } finally {
        clearTimeout(timeout);
      }
    } catch {
      return false; // Fail open
    }
  });

  const results = await Promise.all(checks);
  return results.some(r => r === true);
}

/**
 * Sync a ban to peer bots using the existing cross-bot ban endpoint.
 */
export async function syncBanToPeers(
  telegramId: number,
  peerBotIds: string[],
  reason?: string,
  bannedBy?: string,
  federationId?: string,
): Promise<Array<{ botId: string; success: boolean; error?: string }>> {
  const { PendingBanSyncModel } = await import('../../db/models.js');
  const { v4: uuidv4 } = await import('uuid');

  const results = await Promise.all(
    peerBotIds.map(async (botId) => {
      try {
        const apiKey = await getDecryptedApiKey(botId);
        const bot = await BotModel.findById(botId).select('apiUrl name').lean();
        if (!apiKey || !bot) {
          return { botId, success: false, error: 'Bot not found or no API key' };
        }

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 10000);

        try {
          const response = await fetch(
            `${bot.apiUrl}/api/moderation/ban-by-identifier`,
            {
              method: 'POST',
              headers: {
                'X-Dashboard-API-Key': apiKey,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                identifier: String(telegramId),
                reason: reason || 'Federation ban sync',
              }),
              signal: controller.signal,
            },
          );

          if (response.ok) {
            return { botId, success: true };
          }

          const data = await response.json().catch(() => ({}));
          const errMsg = (data as any)?.error || `HTTP ${response.status}`;

          // Already banned is a success
          if (errMsg.toLowerCase().includes('already banned')) {
            return { botId, success: true };
          }

          return { botId, success: false, error: errMsg };
        } finally {
          clearTimeout(timeout);
        }
      } catch (err: any) {
        // Store as pending for retry
        if (federationId) {
          await PendingBanSyncModel.create({
            _id: uuidv4(),
            federationId,
            targetBotId: botId,
            telegramId,
            reason,
            bannedBy,
            createdAt: Math.floor(Date.now() / 1000),
            retryCount: 0,
          }).catch(() => {}); // Best effort
        }

        return { botId, success: false, error: err.message || 'Request failed' };
      }
    }),
  );

  return results;
}

/**
 * Look up a user in peer bots and copy their data to the target bot.
 * Used during auto-assignment so existing federation users keep their
 * alias, role, reputation, etc. when joining a new bot.
 *
 * Returns true if user data was successfully copied, false otherwise.
 * Individual peer errors are logged (not silently swallowed) so real
 * failures are observable in production.
 */
export async function copyUserFromPeerBot(
  peerBotIds: string[],
  targetBotId: string,
  telegramId: number,
): Promise<boolean> {
  for (const peerId of peerBotIds) {
    try {
      const apiKey = await getDecryptedApiKey(peerId);
      const bot = await BotModel.findById(peerId).select('apiUrl name').lean();
      if (!apiKey || !bot?.apiUrl) {
        console.warn('[Federation] peer copy: peer bot not accessible', {
          peerId, telegramId,
        });
        continue;
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 5000);

      let userData: any;
      try {
        const resp = await fetch(
          `${bot.apiUrl}/api/federation/transfer-data/${telegramId}`,
          {
            method: 'GET',
            headers: {
              'X-Dashboard-API-Key': apiKey,
              'Content-Type': 'application/json',
            },
            signal: controller.signal,
          },
        );
        if (resp.status === 404) continue; // User legitimately not on this peer
        if (!resp.ok) {
          console.warn('[Federation] peer copy: transfer-data returned non-OK', {
            peerId, telegramId, status: resp.status,
          });
          continue;
        }
        const body = await resp.json() as { user?: any };
        userData = body.user;
      } finally {
        clearTimeout(timeout);
      }

      if (!userData || !userData.alias) continue; // No useful data to copy

      const sent = await sendUserDataToBot(targetBotId, userData);
      if (!sent) {
        console.warn('[Federation] peer copy: receive-transfer failed', {
          peerId, targetBotId, telegramId,
        });
        // Don't try other peers — the target is broken, not the source.
        return false;
      }

      console.log('[Federation] Copied user data from peer bot', {
        telegramId, sourceBotId: peerId, targetBotId,
      });
      return true;
    } catch (err: any) {
      console.warn('[Federation] peer copy: unexpected error on peer', {
        peerId, telegramId, error: err?.message || String(err),
      });
      continue;
    }
  }

  return false;
}

/**
 * Send user data to a bot's receive-transfer endpoint.
 * Returns true on success, false otherwise — the caller can decide whether
 * to retry or fall back.
 */
export async function sendUserDataToBot(
  targetBotId: string,
  userData: any,
  extra?: { approvalMedia?: any[]; sourceBotId?: string },
): Promise<boolean> {
  const targetApiKey = await getDecryptedApiKey(targetBotId);
  const targetBot = await BotModel.findById(targetBotId).select('apiUrl').lean();
  if (!targetApiKey || !targetBot?.apiUrl) {
    console.warn('[Federation] sendUserDataToBot: target not accessible', {
      targetBotId,
    });
    return false;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(`${targetBot.apiUrl}/api/federation/receive-transfer`, {
      method: 'POST',
      headers: {
        'X-Dashboard-API-Key': targetApiKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        telegramId: userData.telegram_id,
        alias: userData.alias,
        role: userData.role,
        roleId: userData.role_id,
        reputation: userData.reputation,
        isWhitelisted: userData.is_whitelisted,
        isApproved: userData.is_approved,
        profileBio: userData.profile_bio,
        customReactions: userData.custom_reactions,
        firstName: userData.first_name,
        lastName: userData.last_name,
        username: userData.username,
        languageCode: userData.language_code,
        hasPendingApproval: !userData.is_approved && !!userData.approval_notification_message_id,
        transferredMedia: extra?.approvalMedia,
        sourceBotId: extra?.sourceBotId,
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      console.warn('[Federation] sendUserDataToBot: receive-transfer non-OK', {
        targetBotId,
        telegramId: userData?.telegram_id,
        status: response.status,
        error: (body as any)?.error,
      });
      return false;
    }

    return true;
  } catch (err: any) {
    console.warn('[Federation] sendUserDataToBot: request failed', {
      targetBotId,
      telegramId: userData?.telegram_id,
      error: err?.message || String(err),
    });
    return false;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Transfer user data from source bot to target bot.
 * Fetches the user's profile from the source, then sends it to the target.
 */
export async function transferUserData(
  sourceBotId: string,
  targetBotId: string,
  telegramId: number,
): Promise<void> {
  try {
    // First fetch from source to get the data (including approval notification ID)
    const apiKey = await getDecryptedApiKey(sourceBotId);
    const bot = await BotModel.findById(sourceBotId).select('apiUrl').lean();

    let approvalNotificationMessageId: number | null = null;

    if (apiKey && bot?.apiUrl) {
      try {
        const resp = await fetch(
          `${bot.apiUrl}/api/federation/transfer-data/${telegramId}`,
          {
            headers: { 'X-Dashboard-API-Key': apiKey, 'Content-Type': 'application/json' },
            signal: AbortSignal.timeout(5000),
          },
        );
        if (resp.ok) {
          const body = await resp.json() as { user?: any; approvalMedia?: any[] };
          if (body.user) {
            approvalNotificationMessageId = body.user.approval_notification_message_id || null;
            await sendUserDataToBot(targetBotId, body.user, {
              approvalMedia: body.approvalMedia || undefined,
              sourceBotId: body.approvalMedia?.length ? sourceBotId : undefined,
            });
          }
        }
      } catch (err: any) {
        console.warn('[Federation] Failed to fetch transfer data:', err.message);
      }
    }

    // If there was a pending approval notification in the admin group, delete it
    // (the old buttons reference the source bot's approval ID and won't work)
    if (approvalNotificationMessageId && apiKey && bot?.apiUrl) {
      try {
        await fetch(`${bot.apiUrl}/api/federation/delete-approval-notification`, {
          method: 'POST',
          headers: { 'X-Dashboard-API-Key': apiKey, 'Content-Type': 'application/json' },
          body: JSON.stringify({ telegramId, messageId: approvalNotificationMessageId }),
          signal: AbortSignal.timeout(5000),
        });
      } catch {
        // Non-critical — old message stays but buttons won't work
      }
    }
  } catch (err: any) {
    console.error('[Federation] Failed to transfer user data:', err.message);
  }
}

/**
 * Clear the federation_transferred_to flag on a bot so the user can rejoin.
 */
export async function clearTransferOnBot(botId: string, telegramId: number): Promise<void> {
  try {
    const apiKey = await getDecryptedApiKey(botId);
    const bot = await BotModel.findById(botId).select('apiUrl').lean();
    if (!apiKey || !bot) return;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
      await fetch(`${bot.apiUrl}/api/federation/clear-transfer`, {
        method: 'POST',
        headers: {
          'X-Dashboard-API-Key': apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ telegramId }),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }
  } catch (err: any) {
    console.error('[Federation] Failed to clear transfer on target bot:', err.message);
  }
}

/**
 * Notify a bot that a user has been transferred out.
 */
export async function notifyBotOfTransfer(
  sourceBotId: string,
  telegramId: number,
  targetBotId: string,
): Promise<void> {
  try {
    const apiKey = await getDecryptedApiKey(sourceBotId);
    const bot = await BotModel.findById(sourceBotId).select('apiUrl').lean();
    const targetBot = await BotModel.findById(targetBotId).select('telegramBotUsername').lean();
    if (!apiKey || !bot) return;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);

    try {
      await fetch(`${bot.apiUrl}/api/federation/notify-transfer`, {
        method: 'POST',
        headers: {
          'X-Dashboard-API-Key': apiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          telegramId,
          targetBotUsername: targetBot?.telegramBotUsername || 'the other bot',
        }),
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timeout);
    }
  } catch (err: any) {
    console.error('[Federation] Failed to notify bot of transfer:', err.message);
  }
}

/**
 * Sync a role change to peer bots.
 * Calls each bot's role-by-telegram-id endpoint.
 */
export async function syncRoleToPeers(
  telegramId: number,
  peerBotIds: string[],
  roleName: string,
): Promise<Array<{ botId: string; success: boolean; error?: string }>> {
  return Promise.all(
    peerBotIds.map(async (botId) => {
      try {
        const apiKey = await getDecryptedApiKey(botId);
        const bot = await BotModel.findById(botId).select('apiUrl name').lean();
        if (!apiKey || !bot) {
          return { botId, success: false, error: 'Bot not accessible' };
        }

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 10000);

        try {
          const response = await fetch(
            `${bot.apiUrl}/api/federation/set-role`,
            {
              method: 'POST',
              headers: {
                'X-Dashboard-API-Key': apiKey,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({ telegramId, roleName }),
              signal: controller.signal,
            },
          );

          if (response.ok) {
            return { botId, success: true };
          }

          const data = await response.json().catch(() => ({})) as any;
          // User not found on this bot is not a failure (they may not exist there)
          if (data?.error?.toLowerCase().includes('not found')) {
            return { botId, success: true };
          }

          return { botId, success: false, error: data?.error || `HTTP ${response.status}` };
        } finally {
          clearTimeout(timeout);
        }
      } catch (err: any) {
        return { botId, success: false, error: err.message || 'Request failed' };
      }
    }),
  );
}
