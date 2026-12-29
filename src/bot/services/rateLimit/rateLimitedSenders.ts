import { Api } from "grammy";
import { Message, InputFile, InputMediaAudio, InputMediaDocument, InputMediaPhoto, InputMediaVideo } from "grammy/types";

type MediaGroup = ReadonlyArray<InputMediaAudio | InputMediaDocument | InputMediaPhoto | InputMediaVideo>;
import { queueMessage, MessagePriority } from "./telegramRateLimit";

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
  telegram: Api,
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
  telegram: Api,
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
  telegram: Api,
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
  telegram: Api,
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
  telegram: Api,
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
  telegram: Api,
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
  telegram: Api,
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
  telegram: Api,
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
  telegram: Api,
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
  telegram: Api,
  chatId: number,
  messageId: number,
  text: string,
  extra?: Record<string, unknown>,
  priority: MessagePriority = MessagePriority.URGENT
): Promise<true | (Message.TextMessage & Message.CommonMessage)> {
  return queueMessage(
    chatId,
    () => telegram.editMessageText(chatId, messageId, text, extra),
    priority
  );
}

/**
 * Wrapper for editMessageCaption with rate limiting
 */
export async function editMessageCaptionRateLimited(
  telegram: Api,
  chatId: number,
  messageId: number,
  caption: string | undefined,
  extra?: Record<string, unknown>,
  priority: MessagePriority = MessagePriority.URGENT
): Promise<true | (Message.CaptionableMessage & Message.CommonMessage)> {
  return queueMessage(
    chatId,
    () => telegram.editMessageCaption(chatId, messageId, { caption, ...extra }),
    priority
  );
}

/**
 * Wrapper for sendPoll with rate limiting
 */
export async function sendPollRateLimited(
  telegram: Api,
  chatId: number,
  question: string,
  options: Array<{ text: string }>,
  extra?: Record<string, unknown>
): Promise<Message.PollMessage> {
  return queueMessage(chatId, () =>
    telegram.sendPoll(chatId, question, options, extra)
  );
}
