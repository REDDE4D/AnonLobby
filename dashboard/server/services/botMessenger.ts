// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Bot Messenger
 * Sends a Telegram message via a bot's HTTP API. Used by dashboard endpoints
 * (e.g., invitation approval) to DM users without a long-lived bot bridge.
 */

import { BotModel } from '../db/models.js';
import { decryptFromString, isEncryptionConfigured } from './encryptionService.js';

export interface SendBotMessageResult {
  ok: boolean;
  error?: string;
}

const TELEGRAM_TIMEOUT_MS = 10_000;

/**
 * Send a Telegram message via the bot identified by `botId`.
 * Returns { ok: false, error } on failure rather than throwing.
 */
export async function sendBotMessage(
  botId: string,
  telegramId: number,
  text: string,
  options?: { parse_mode?: 'HTML' | 'Markdown' | 'MarkdownV2' }
): Promise<SendBotMessageResult> {
  const bot = await BotModel.findById(botId, { botTokenEncrypted: 1 }).lean();
  if (!bot || !bot.botTokenEncrypted) {
    return { ok: false, error: 'bot_not_found_or_no_token' };
  }

  let token: string;
  try {
    token = isEncryptionConfigured()
      ? decryptFromString(bot.botTokenEncrypted)
      : bot.botTokenEncrypted;
  } catch {
    return { ok: false, error: 'token_decrypt_failed' };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TELEGRAM_TIMEOUT_MS);

  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: telegramId,
        text,
        parse_mode: options?.parse_mode,
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      return { ok: false, error: `telegram_${res.status}: ${body.slice(0, 200)}` };
    }

    const json = (await res.json()) as { ok: boolean; description?: string };
    if (!json.ok) {
      return { ok: false, error: json.description || 'telegram_returned_not_ok' };
    }
    return { ok: true };
  } catch (e: any) {
    if (e?.name === 'AbortError') return { ok: false, error: 'timeout' };
    return { ok: false, error: e?.message || 'unknown_fetch_error' };
  } finally {
    clearTimeout(timeout);
  }
}

async function resolveToken(botId: string): Promise<string | null> {
  const bot = await BotModel.findById(botId, { botTokenEncrypted: 1 }).lean();
  if (!bot || !bot.botTokenEncrypted) return null;
  try {
    return isEncryptionConfigured()
      ? decryptFromString(bot.botTokenEncrypted)
      : bot.botTokenEncrypted;
  } catch {
    return null;
  }
}

export interface BotIdentity {
  id: number;
  username: string;
}

/**
 * getMe for a bot, used to resolve its @username (for /start) and user id.
 */
export async function getBotUsernameAndId(botId: string): Promise<BotIdentity | null> {
  const token = await resolveToken(botId);
  if (!token) return null;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TELEGRAM_TIMEOUT_MS);
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/getMe`, {
      signal: controller.signal,
    });
    const json = (await res.json()) as { ok: boolean; result?: { id: number; username: string } };
    if (!json.ok || !json.result) return null;
    return { id: json.result.id, username: json.result.username };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export interface SendBotMediaResult {
  ok: boolean;
  messageId?: number;
  error?: string;
}

/**
 * Send media by its Telegram file_id (no size limit — server-side reference) to
 * `telegramId` via the bot identified by `botId`. The recipient must have an
 * open chat with the bot (it cannot initiate). Returns the new message_id.
 */
export async function sendBotMediaByFileId(
  botId: string,
  telegramId: number,
  fileId: string,
  mediaType: 'photo' | 'video' | 'document',
): Promise<SendBotMediaResult> {
  const token = await resolveToken(botId);
  if (!token) return { ok: false, error: 'bot_not_found_or_no_token' };

  const method =
    mediaType === 'photo'
      ? 'sendPhoto'
      : mediaType === 'video'
        ? 'sendVideo'
        : 'sendDocument';
  const field =
    mediaType === 'photo' ? 'photo' : mediaType === 'video' ? 'video' : 'document';

  // Larger files can need server-side processing before the DM is created, so
  // allow more time than a plain text sendMessage.
  const MEDIA_SEND_TIMEOUT_MS = 30_000;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), MEDIA_SEND_TIMEOUT_MS);
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: telegramId, [field]: fileId }),
      signal: controller.signal,
    });
    const json = (await res.json()) as { ok: boolean; description?: string; result?: { message_id: number } };
    if (!json.ok || !json.result) {
      return { ok: false, error: json.description || 'telegram_returned_not_ok' };
    }
    return { ok: true, messageId: json.result.message_id };
  } catch (e: any) {
    if (e?.name === 'AbortError') return { ok: false, error: 'timeout' };
    return { ok: false, error: e?.message || 'unknown_fetch_error' };
  } finally {
    clearTimeout(timeout);
  }
}
