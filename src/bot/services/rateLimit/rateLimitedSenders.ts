import { Telegram } from "telegraf";
import { queueMessage } from "./telegramRateLimit";

/**
 * Rate-Limited Send Functions
 *
 * Wrapper functions for Telegram send operations that automatically
 * queue messages and handle rate limiting.
 */

/**
 * Wrapper for sendMessage with rate limiting
 */
export async function sendMessageRateLimited(
  telegram: Telegram,
  chatId: number,
  text: string,
  extra?: any
): Promise<any> {
  return queueMessage(chatId, () => telegram.sendMessage(chatId, text, extra));
}

/**
 * Wrapper for sendPhoto with rate limiting
 */
export async function sendPhotoRateLimited(
  telegram: Telegram,
  chatId: number,
  photo: any,
  extra?: any
): Promise<any> {
  return queueMessage(chatId, () => telegram.sendPhoto(chatId, photo, extra));
}

/**
 * Wrapper for sendVideo with rate limiting
 */
export async function sendVideoRateLimited(
  telegram: Telegram,
  chatId: number,
  video: any,
  extra?: any
): Promise<any> {
  return queueMessage(chatId, () => telegram.sendVideo(chatId, video, extra));
}

/**
 * Wrapper for sendDocument with rate limiting
 */
export async function sendDocumentRateLimited(
  telegram: Telegram,
  chatId: number,
  document: any,
  extra?: any
): Promise<any> {
  return queueMessage(chatId, () =>
    telegram.sendDocument(chatId, document, extra)
  );
}

/**
 * Wrapper for sendAudio with rate limiting
 */
export async function sendAudioRateLimited(
  telegram: Telegram,
  chatId: number,
  audio: any,
  extra?: any
): Promise<any> {
  return queueMessage(chatId, () => telegram.sendAudio(chatId, audio, extra));
}

/**
 * Wrapper for sendVoice with rate limiting
 */
export async function sendVoiceRateLimited(
  telegram: Telegram,
  chatId: number,
  voice: any,
  extra?: any
): Promise<any> {
  return queueMessage(chatId, () => telegram.sendVoice(chatId, voice, extra));
}

/**
 * Wrapper for sendAnimation with rate limiting
 */
export async function sendAnimationRateLimited(
  telegram: Telegram,
  chatId: number,
  animation: any,
  extra?: any
): Promise<any> {
  return queueMessage(chatId, () =>
    telegram.sendAnimation(chatId, animation, extra)
  );
}

/**
 * Wrapper for sendSticker with rate limiting
 */
export async function sendStickerRateLimited(
  telegram: Telegram,
  chatId: number,
  sticker: any,
  extra?: any
): Promise<any> {
  return queueMessage(chatId, () =>
    telegram.sendSticker(chatId, sticker, extra)
  );
}

/**
 * Wrapper for sendMediaGroup with rate limiting
 */
export async function sendMediaGroupRateLimited(
  telegram: Telegram,
  chatId: number,
  media: any[],
  extra?: any
): Promise<any> {
  return queueMessage(chatId, () =>
    telegram.sendMediaGroup(chatId, media, extra)
  );
}
