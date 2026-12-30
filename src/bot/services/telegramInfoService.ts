// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Telegram Info Service
 *
 * Fetches and formats Telegram account information for approval requests.
 * Displays additional context about users during approval process.
 */

import { Api } from "grammy";
import { TelegramAccountInfo } from "../../types/approvalConfig";
import { logger } from "../../utils/logger";

/**
 * Fetch Telegram account information for a user
 *
 * Attempts to retrieve available information from Telegram's API.
 * Some information may not be available depending on user privacy settings.
 *
 * @param telegram - Telegram API client
 * @param telegramId - User's Telegram ID
 * @param userCreatedAt - When user first interacted with bot (for age approximation)
 * @returns Account information object (fields may be undefined if unavailable)
 */
export async function fetchTelegramAccountInfo(
  telegram: Api,
  telegramId: number,
  userCreatedAt: Date
): Promise<TelegramAccountInfo> {
  const info: TelegramAccountInfo = {};

  try {
    // Try to get chat information
    const chat = await telegram.getChat(telegramId);

    // Extract username if available
    if ("username" in chat && chat.username) {
      info.username = chat.username;
    }

    // Extract premium status if available
    if ("is_premium" in chat) {
      info.isPremium = chat.is_premium === true;
    }

    // Note: language_code is typically available in Update context, not from getChat
    // We'll rely on the language_code stored in the user record during initial interaction

    // Calculate approximate account age
    // This is based on how long they've been registered with the bot, not actual Telegram account age
    const daysSinceJoined = Math.floor(
      (Date.now() - userCreatedAt.getTime()) / (1000 * 60 * 60 * 24)
    );
    info.accountAgeDays = daysSinceJoined;

    logger.debug("Fetched Telegram account info", {
      telegramId,
      hasUsername: !!info.username,
      isPremium: info.isPremium,
      accountAgeDays: info.accountAgeDays,
    });
  } catch (error) {
    logger.warn(`Failed to fetch Telegram info for user ${telegramId}`, {
      error: error instanceof Error ? error.message : String(error),
    });
    // Don't throw - return partial info
  }

  return info;
}

/**
 * Format Telegram account information for display
 *
 * Creates a human-readable string showing available account details.
 *
 * @param info - Telegram account information
 * @returns Formatted string for display (HTML-safe)
 */
export function formatTelegramAccountInfo(info: TelegramAccountInfo): string {
  const parts: string[] = [];

  // Username
  if (info.username) {
    parts.push(`@${info.username}`);
  } else {
    parts.push("No username");
  }

  // Premium status
  if (info.isPremium !== undefined) {
    parts.push(info.isPremium ? "⭐ Premium" : "Regular");
  }

  // Account age (days since first interaction with bot)
  if (info.accountAgeDays !== undefined) {
    if (info.accountAgeDays === 0) {
      parts.push("Just joined");
    } else if (info.accountAgeDays === 1) {
      parts.push("1 day old");
    } else if (info.accountAgeDays < 7) {
      parts.push(`${info.accountAgeDays} days old`);
    } else if (info.accountAgeDays < 30) {
      const weeks = Math.floor(info.accountAgeDays / 7);
      parts.push(`${weeks} week${weeks !== 1 ? "s" : ""} old`);
    } else if (info.accountAgeDays < 365) {
      const months = Math.floor(info.accountAgeDays / 30);
      parts.push(`${months} month${months !== 1 ? "s" : ""} old`);
    } else {
      const years = Math.floor(info.accountAgeDays / 365);
      parts.push(`${years} year${years !== 1 ? "s" : ""} old`);
    }
  }

  // Language
  if (info.languageCode) {
    // Map common language codes to readable names
    const languageNames: Record<string, string> = {
      en: "English",
      de: "German",
      es: "Spanish",
      fr: "French",
      it: "Italian",
      pt: "Portuguese",
      ru: "Russian",
      zh: "Chinese",
      ja: "Japanese",
      ko: "Korean",
      ar: "Arabic",
      hi: "Hindi",
      tr: "Turkish",
      nl: "Dutch",
      pl: "Polish",
      uk: "Ukrainian",
    };

    const langName =
      languageNames[info.languageCode.toLowerCase()] || info.languageCode;
    parts.push(`Language: ${langName}`);
  }

  return parts.join(" • ");
}

/**
 * Create a detailed info block for approval notifications
 *
 * Generates multi-line formatted information suitable for approval messages.
 *
 * @param info - Telegram account information
 * @returns Multi-line formatted info block (HTML)
 */
export function formatDetailedAccountInfo(info: TelegramAccountInfo): string {
  const lines: string[] = [];

  if (info.username) {
    lines.push(`<b>Username:</b> @${info.username}`);
  } else {
    lines.push(`<b>Username:</b> <i>Not set</i>`);
  }

  if (info.isPremium !== undefined) {
    lines.push(
      `<b>Account Type:</b> ${info.isPremium ? "⭐ Telegram Premium" : "Regular"}`
    );
  }

  if (info.accountAgeDays !== undefined) {
    let ageDisplay = "";
    if (info.accountAgeDays === 0) {
      ageDisplay = "Just joined";
    } else if (info.accountAgeDays < 30) {
      ageDisplay = `${info.accountAgeDays} day${info.accountAgeDays !== 1 ? "s" : ""}`;
    } else if (info.accountAgeDays < 365) {
      const months = Math.floor(info.accountAgeDays / 30);
      ageDisplay = `~${months} month${months !== 1 ? "s" : ""}`;
    } else {
      const years = Math.floor(info.accountAgeDays / 365);
      ageDisplay = `~${years} year${years !== 1 ? "s" : ""}`;
    }
    lines.push(`<b>Time with bot:</b> ${ageDisplay}`);
  }

  if (info.languageCode) {
    const languageNames: Record<string, string> = {
      en: "English",
      de: "German",
      es: "Spanish",
      fr: "French",
      it: "Italian",
      pt: "Portuguese",
      ru: "Russian",
      zh: "Chinese",
      ja: "Japanese",
      ko: "Korean",
      ar: "Arabic",
      hi: "Hindi",
      tr: "Turkish",
      nl: "Dutch",
      pl: "Polish",
      uk: "Ukrainian",
    };

    const langName =
      languageNames[info.languageCode.toLowerCase()] || info.languageCode;
    lines.push(`<b>Language:</b> ${langName}`);
  }

  return lines.join("\n");
}
