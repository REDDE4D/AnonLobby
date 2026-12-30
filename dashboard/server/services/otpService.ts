// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * OTP Service
 * Generates, sends (via Telegram bot), and verifies one-time passwords
 */

import { randomUUID, randomInt } from 'crypto';
import { readFileSync, existsSync } from 'fs';
import { join } from 'path';
import bcrypt from 'bcrypt';
import { OtpModel, BotModel } from '../db/models.js';
import { decryptFromString, isEncryptionConfigured } from './encryptionService.js';

const OTP_EXPIRY_MS = 5 * 60 * 1000; // 5 minutes
const MAX_ATTEMPTS = 3;
const BCRYPT_ROUNDS = 12;

/**
 * Generate a 6-digit OTP code
 */
function generateCode(): string {
  return randomInt(100000, 999999).toString();
}

/**
 * Get the decrypted bot token for sending Telegram messages
 */
async function getBotToken(botId: string): Promise<string | null> {
  const bot = await BotModel.findById(botId, { botTokenEncrypted: 1, installDir: 1 }).lean();

  // Try encrypted token from database first
  if (bot?.botTokenEncrypted) {
    if (isEncryptionConfigured()) {
      return decryptFromString(bot.botTokenEncrypted);
    }
    return bot.botTokenEncrypted;
  }

  // Fallback: read BOT_TOKEN from the bot's .env file
  if (bot?.installDir) {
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

/**
 * Send a message to a user via the Telegram Bot API
 */
async function sendTelegramMessage(botToken: string, chatId: number, text: string): Promise<boolean> {
  try {
    const response = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: 'HTML',
      }),
      signal: AbortSignal.timeout(10000),
    });

    const data = await response.json() as { ok?: boolean };
    return data.ok === true;
  } catch (error) {
    console.error('[OTP] Failed to send Telegram message:', error);
    return false;
  }
}

/**
 * Generate an OTP, store it, and send it to the user via a bot
 */
export async function generateAndSendOtp(
  telegramId: number,
  botId: string,
  purpose: 'registration' | 'login'
): Promise<{ sent: boolean; error?: string }> {
  // Invalidate any existing OTPs for this user+purpose
  await OtpModel.deleteMany({ telegramId, purpose });

  // Generate code and hash it
  const code = generateCode();
  const codeHash = await bcrypt.hash(code, BCRYPT_ROUNDS);

  // Get bot token
  const botToken = await getBotToken(botId);
  if (!botToken) {
    return { sent: false, error: 'Bot token not available. Please select a different bot.' };
  }

  // Send via Telegram
  const message = `🔐 <b>Dashboard Login Code</b>\n\nYour verification code is:\n\n<code>${code}</code>\n\nValid for 5 minutes. Do not share this code.`;
  const sent = await sendTelegramMessage(botToken, telegramId, message);

  if (!sent) {
    return { sent: false, error: 'Failed to send OTP. Make sure you have started a chat with this bot.' };
  }

  // Store OTP
  await OtpModel.create({
    _id: randomUUID(),
    telegramId,
    codeHash,
    botId,
    purpose,
    expiresAt: Date.now() + OTP_EXPIRY_MS,
    attempts: 0,
  });

  return { sent: true };
}

/**
 * Verify an OTP code
 */
export async function verifyOtp(
  telegramId: number,
  code: string,
  purpose: 'registration' | 'login'
): Promise<{ valid: boolean; error?: string }> {
  const otp = await OtpModel.findOne({
    telegramId,
    purpose,
    expiresAt: { $gt: Date.now() },
    usedAt: { $exists: false },
  });

  if (!otp) {
    return { valid: false, error: 'No active verification code found. Please request a new one.' };
  }

  if (otp.attempts >= MAX_ATTEMPTS) {
    await OtpModel.deleteOne({ _id: otp._id });
    return { valid: false, error: 'Too many attempts. Please request a new code.' };
  }

  const isValid = await bcrypt.compare(code, otp.codeHash);

  if (!isValid) {
    await OtpModel.updateOne({ _id: otp._id }, { $inc: { attempts: 1 } });
    const remaining = MAX_ATTEMPTS - otp.attempts - 1;
    return { valid: false, error: `Invalid code. ${remaining} attempt${remaining !== 1 ? 's' : ''} remaining.` };
  }

  // Mark as used
  await OtpModel.updateOne({ _id: otp._id }, { $set: { usedAt: Date.now() } });

  return { valid: true };
}
