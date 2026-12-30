// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Bot Token Resolver
 * Resolves a bot's Telegram token from DB (encrypted) or .env file.
 * Never trusts client-provided tokens.
 */

import { readFileSync, existsSync } from 'fs';
import { join } from 'path';
import { BotModel } from '../db/models.js';
import { decryptFromString, isEncryptionConfigured } from './encryptionService.js';

export async function getBotTokenById(botId: string): Promise<string | null> {
  const bot = await BotModel.findById(botId, {
    botTokenEncrypted: 1,
    installDir: 1,
  }).lean();
  if (!bot) return null;

  if (bot.botTokenEncrypted) {
    if (isEncryptionConfigured()) {
      return decryptFromString(bot.botTokenEncrypted);
    }
    return bot.botTokenEncrypted;
  }

  if (bot.installDir) {
    const envPath = join(bot.installDir, '.env');
    if (existsSync(envPath)) {
      try {
        const envContent = readFileSync(envPath, 'utf8');
        const match = envContent.match(/^BOT_TOKEN=(.+)$/m);
        if (match) return match[1].trim();
      } catch { /* ignore */ }
    }
  }

  return null;
}
