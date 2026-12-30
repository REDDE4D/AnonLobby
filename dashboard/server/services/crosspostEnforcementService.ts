// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Crosspost Enforcement Service
 * Handles async enforcement when crosspost is detected across bots:
 * blocks media, bans senders, logs events, emits WebSocket, alerts admin groups.
 *
 * This is a fire-and-forget service — it never throws. All errors are logged internally.
 */

import { randomUUID } from 'crypto';
import axios from 'axios';
import { BotModel, CrosspostEventModel, IMediaRegistryEntry } from '../db/models.js';
import { getAllBots, getDecryptedApiKey } from './botRegistry.js';
import { getDashboardIO } from '../socketServer.js';

/** Error messages that mean the user is effectively banned — treat as success */
const ALREADY_BANNED_PATTERNS = [
  'already banned',
  'already prebanned',
];

/** Error messages that mean the user doesn't exist on this bot — not a real failure */
const USER_NOT_FOUND_PATTERNS = [
  'user not found',
  'no user found',
];

function isAlreadyBanned(errMsg: string): boolean {
  const lower = errMsg.toLowerCase();
  return ALREADY_BANNED_PATTERNS.some(p => lower.includes(p));
}

function isUserNotFound(errMsg: string): boolean {
  const lower = errMsg.toLowerCase();
  return USER_NOT_FOUND_PATTERNS.some(p => lower.includes(p));
}

/** Extract the most useful error message from an axios error */
function extractErrorMessage(err: any): string {
  if (err?.response?.data?.error) return err.response.data.error;
  if (err?.response?.data?.message) return err.response.data.message;
  if (err?.response?.status) return `HTTP ${err.response.status}: ${err.response.statusText || 'Unknown error'}`;
  if (err?.code === 'ECONNABORTED') return 'Request timed out';
  if (err?.code === 'ECONNREFUSED') return 'Connection refused';
  if (err?.message) return err.message;
  return 'Unknown error';
}

/**
 * Enforce crosspost block across all involved bots.
 *
 * Steps:
 * 1. Collect all unique bot IDs and sender Telegram IDs
 * 2. Determine action from triggering bot's crosspostSettings
 * 3. Block media on all connected bots
 * 4. If action is 'block_and_ban': ban all senders on all bots (with preban fallback)
 * 5. Log CrosspostEvent to MongoDB
 * 6. Emit WebSocket event
 * 7. Alert admin/mod groups on each affected bot
 */
export async function enforceCrosspostBlock(
  fileUniqueId: string,
  matchedEntries: IMediaRegistryEntry[],
  triggeringBotId: string,
  triggeringSenderTelegramId: number
): Promise<void> {
  try {
    // 1. Collect all unique bot IDs and sender Telegram IDs
    const allBotIds = new Set<string>([triggeringBotId]);
    const allSenderIds = new Set<number>([triggeringSenderTelegramId]);

    for (const entry of matchedEntries) {
      allBotIds.add(entry.bot_id);
      allSenderIds.add(entry.sender_telegram_id);
    }

    // 2. Determine action from triggering bot's crosspost settings
    const triggeringBotDoc = await BotModel.findById(triggeringBotId).lean();
    const action = triggeringBotDoc?.crosspostSettings?.action || 'block_and_ban';

    // Resolve connected bots we can operate on
    const allBots = await getAllBots();
    const connectedBotMap = new Map(
      allBots
        .filter(b => b.status === 'connected' && allBotIds.has(b.id))
        .map(b => [b.id, b])
    );

    // Build bots_involved for the event log
    const botsInvolved = Array.from(allBotIds).map(botId => {
      const bot = connectedBotMap.get(botId) || allBots.find(b => b.id === botId);
      const senderForBot = matchedEntries.find(e => e.bot_id === botId)?.sender_telegram_id
        || (botId === triggeringBotId ? triggeringSenderTelegramId : 0);
      return {
        bot_id: botId,
        bot_name: bot?.name || botId,
        sender_telegram_id: senderForBot,
      };
    });

    // Track per-bot enforcement results
    const enforcementResults: Array<{
      bot_id: string;
      media_blocked: boolean;
      user_banned: boolean;
      error?: string;
    }> = [];

    // 3. Block media on all connected bots
    const blockResults = await Promise.allSettled(
      Array.from(connectedBotMap.values()).map(async (bot) => {
        const apiKey = await getDecryptedApiKey(bot.id);
        if (!apiKey) {
          return { botId: bot.id, success: false, error: 'Missing API key' };
        }

        const headers = { 'X-Dashboard-API-Key': apiKey };
        const url = new URL('/api/moderation/blocked-media', bot.apiUrl).toString();

        try {
          await axios.post(url, {
            fileUniqueId,
            reason: 'Crosspost detected',
          }, { headers, timeout: 10000 });
          return { botId: bot.id, success: true };
        } catch (err: any) {
          return { botId: bot.id, success: false, error: extractErrorMessage(err) };
        }
      })
    );

    // Initialize enforcement results from block operations
    for (const result of blockResults) {
      const value = result.status === 'fulfilled'
        ? result.value
        : { botId: 'unknown', success: false, error: extractErrorMessage(result.reason) };
      enforcementResults.push({
        bot_id: value.botId,
        media_blocked: value.success,
        user_banned: false,
        error: value.success ? undefined : value.error,
      });
    }

    // 4. If action is 'block_and_ban': ban all senders on all bots
    if (action === 'block_and_ban') {
      const banResults = await Promise.allSettled(
        Array.from(connectedBotMap.values()).flatMap((bot) =>
          Array.from(allSenderIds).map(async (senderId) => {
            const apiKey = await getDecryptedApiKey(bot.id);
            if (!apiKey) {
              return { botId: bot.id, senderId, success: false, error: 'Missing API key' };
            }

            const headers = { 'X-Dashboard-API-Key': apiKey };
            const banUrl = new URL('/api/moderation/ban-by-identifier', bot.apiUrl).toString();

            try {
              await axios.post(banUrl, {
                identifier: String(senderId),
                reason: 'Crosspost detected',
              }, { headers, timeout: 10000 });
              return { botId: bot.id, senderId, success: true };
            } catch (banError: any) {
              const errMsg = extractErrorMessage(banError);

              // Already banned — desired state achieved
              if (isAlreadyBanned(errMsg)) {
                return { botId: bot.id, senderId, success: true };
              }

              // User not found — fall back to preban
              if (isUserNotFound(errMsg)) {
                try {
                  const prebanUrl = new URL('/api/moderation/preban', bot.apiUrl).toString();
                  await axios.post(prebanUrl, {
                    telegramId: senderId,
                    reason: 'Crosspost detected',
                  }, { headers, timeout: 10000 });
                  return { botId: bot.id, senderId, success: true };
                } catch (prebanError: any) {
                  const prebanErr = extractErrorMessage(prebanError);
                  if (isAlreadyBanned(prebanErr)) {
                    return { botId: bot.id, senderId, success: true };
                  }
                  return { botId: bot.id, senderId, success: false, error: `User not found, preban failed: ${prebanErr}` };
                }
              }

              return { botId: bot.id, senderId, success: false, error: errMsg };
            }
          })
        )
      );

      // Merge ban results into enforcement results
      for (const result of banResults) {
        const value = result.status === 'fulfilled'
          ? result.value
          : { botId: 'unknown', senderId: 0, success: false, error: extractErrorMessage(result.reason) };

        const existing = enforcementResults.find(r => r.bot_id === value.botId);
        if (existing) {
          if (value.success) {
            existing.user_banned = true;
          } else if (!existing.error) {
            existing.error = value.error;
          }
        } else {
          enforcementResults.push({
            bot_id: value.botId,
            media_blocked: false,
            user_banned: value.success,
            error: value.success ? undefined : value.error,
          });
        }
      }
    }

    // 5. Log the crosspost event to CrosspostEventModel
    try {
      await CrosspostEventModel.create({
        _id: randomUUID(),
        file_unique_id: fileUniqueId,
        detected_at: new Date(),
        bots_involved: botsInvolved,
        action_taken: action,
        enforcement_results: enforcementResults,
      });
    } catch (logError) {
      console.error('[CrosspostEnforcement] Failed to log crosspost event:', logError);
    }

    // 6. Emit WebSocket event
    try {
      const io = getDashboardIO();
      if (io) {
        io.emit('crosspost:detected', {
          file_unique_id: fileUniqueId,
          detected_at: new Date().toISOString(),
          bots_involved: botsInvolved,
          action_taken: action,
          enforcement_results: enforcementResults,
        });
      }
    } catch (wsError) {
      console.error('[CrosspostEnforcement] Failed to emit WebSocket event:', wsError);
    }

    // 7. Alert admin/mod groups on each affected bot
    const botNames = botsInvolved.map(b => b.bot_name).join(', ');
    const senderIds = Array.from(allSenderIds).join(', ');
    const alertMessage =
      `<b>Crosspost Detected</b>\n\n` +
      `<b>Media:</b> <code>${fileUniqueId}</code>\n` +
      `<b>Senders:</b> ${senderIds}\n` +
      `<b>Bots involved:</b> ${botNames}\n` +
      `<b>Action taken:</b> ${action.replace(/_/g, ' ')}`;

    await Promise.allSettled(
      Array.from(connectedBotMap.values()).map(async (bot) => {
        const apiKey = await getDecryptedApiKey(bot.id);
        if (!apiKey) return;

        const headers = { 'X-Dashboard-API-Key': apiKey };
        const url = new URL('/api/system/announce', bot.apiUrl).toString();

        try {
          await axios.post(url, { message: alertMessage }, { headers, timeout: 10000 });
        } catch (announceError: any) {
          console.error(`[CrosspostEnforcement] Failed to alert bot ${bot.name}:`, extractErrorMessage(announceError));
        }
      })
    );

    console.log(`[CrosspostEnforcement] Enforced crosspost block for ${fileUniqueId}: action=${action}, bots=${Array.from(allBotIds).join(',')}, senders=${senderIds}`);
  } catch (error) {
    console.error('[CrosspostEnforcement] Unexpected error during enforcement:', error);
  }
}
