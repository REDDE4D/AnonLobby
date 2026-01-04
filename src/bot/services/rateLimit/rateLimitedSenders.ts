import { Telegram } from "telegraf";
import { Message, InputFile } from "telegraf/types";
import { MediaGroup } from "telegraf/typings/telegram-types";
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
  extra?: Record<string, unknown>
): Promise<Message.TextMessage> {
  return queueMessage(chatId, () => telegram.sendMessage(chatId, text, extra));
}

/**
 * Wrapper for sendPhoto with rate limiting
 */
export async function sendPhotoRateLimited(
  telegram: Telegram,
  chatId: number,
  photo: InputFile,
  extra?: Record<string, unknown>
): Promise<Message.PhotoMessage> {
  return queueMessage(chatId, () => telegram.sendPhoto(chatId, photo, extra));
}

/**
 * Wrapper for sendVideo with rate limiting
 */
export async function sendVideoRateLimited(
  telegram: Telegram,
  chatId: number,
  video: InputFile,
  extra?: Record<string, unknown>
): Promise<Message.VideoMessage> {
  return queueMessage(chatId, () => telegram.sendVideo(chatId, video, extra));
}

/**
 * Wrapper for sendDocument with rate limiting
 */
export async function sendDocumentRateLimited(
  telegram: Telegram,
  chatId: number,
  document: InputFile,
  extra?: Record<string, unknown>
): Promise<Message.DocumentMessage> {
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
  audio: InputFile,
  extra?: Record<string, unknown>
): Promise<Message.AudioMessage> {
  return queueMessage(chatId, () => telegram.sendAudio(chatId, audio, extra));
}

/**
 * Wrapper for sendVoice with rate limiting
 */
export async function sendVoiceRateLimited(
  telegram: Telegram,
  chatId: number,
  voice: InputFile,
  extra?: Record<string, unknown>
): Promise<Message.VoiceMessage> {
  return queueMessage(chatId, () => telegram.sendVoice(chatId, voice, extra));
}

/**
 * Wrapper for sendAnimation with rate limiting
 */
export async function sendAnimationRateLimited(
  telegram: Telegram,
  chatId: number,
  animation: InputFile,
  extra?: Record<string, unknown>
): Promise<Message.AnimationMessage> {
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
  sticker: InputFile,
  extra?: Record<string, unknown>
): Promise<Message.StickerMessage> {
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
  media: MediaGroup,
  extra?: Record<string, unknown>
): Promise<
  Array<
    | Message.PhotoMessage
    | Message.VideoMessage
    | Message.DocumentMessage
    | Message.AudioMessage
  >
> {
  return queueMessage(chatId, () =>
    telegram.sendMediaGroup(chatId, media, extra)
  );
}

/**
 * Wrapper for editMessageText with rate limiting
 */
export async function editMessageTextRateLimited(
  telegram: Telegram,
  chatId: number | undefined,
  messageId: number | undefined,
  inlineMessageId: string | undefined,
  text: string,
  extra?: Record<string, unknown>
): Promise<true | (Message.TextMessage & Message.CommonMessage)> {
  // For inline message edits, use the inlineMessageId as the rate limit key
  // For regular message edits, use the chatId
  const rateLimitKey = chatId ?? 0;
  return queueMessage(rateLimitKey, () =>
    telegram.editMessageText(chatId, messageId, inlineMessageId, text, extra)
  );
}

/**
 * Wrapper for editMessageCaption with rate limiting
 */
export async function editMessageCaptionRateLimited(
  telegram: Telegram,
  chatId: number | undefined,
  messageId: number | undefined,
  inlineMessageId: string | undefined,
  caption: string | undefined,
  extra?: Record<string, unknown>
): Promise<true | (Message.CaptionableMessage & Message.CommonMessage)> {
  // For inline message edits, use the inlineMessageId as the rate limit key
  // For regular message edits, use the chatId
  const rateLimitKey = chatId ?? 0;
  return queueMessage(rateLimitKey, () =>
    telegram.editMessageCaption(chatId, messageId, inlineMessageId, caption, extra)
  );
}

/**
 * Wrapper for sendPoll with rate limiting
 */
export async function sendPollRateLimited(
  telegram: Telegram,
  chatId: number,
  question: string,
  options: string[],
  extra?: Record<string, unknown>
): Promise<Message.PollMessage> {
  return queueMessage(chatId, () =>
    telegram.sendPoll(chatId, question, options, extra)
  );
}
