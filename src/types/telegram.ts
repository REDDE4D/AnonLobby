/**
 * Telegram message type definitions and type guards
 * These provide type-safe access to Telegraf message properties
 */

import { Message } from "telegraf/types";

/**
 * Type guard to check if message has text
 */
export function hasText(msg: Message): msg is Message.TextMessage {
  return "text" in msg && typeof msg.text === "string";
}

/**
 * Type guard to check if message has photo
 */
export function hasPhoto(msg: Message): msg is Message.PhotoMessage {
  return "photo" in msg && Array.isArray(msg.photo);
}

/**
 * Type guard to check if message has video
 */
export function hasVideo(msg: Message): msg is Message.VideoMessage {
  return "video" in msg && typeof msg.video === "object";
}

/**
 * Type guard to check if message has document
 */
export function hasDocument(msg: Message): msg is Message.DocumentMessage {
  return "document" in msg && typeof msg.document === "object";
}

/**
 * Type guard to check if message has audio
 */
export function hasAudio(msg: Message): msg is Message.AudioMessage {
  return "audio" in msg && typeof msg.audio === "object";
}

/**
 * Type guard to check if message has voice
 */
export function hasVoice(msg: Message): msg is Message.VoiceMessage {
  return "voice" in msg && typeof msg.voice === "object";
}

/**
 * Type guard to check if message has animation
 */
export function hasAnimation(msg: Message): msg is Message.AnimationMessage {
  return "animation" in msg && typeof msg.animation === "object";
}

/**
 * Type guard to check if message has sticker
 */
export function hasSticker(msg: Message): msg is Message.StickerMessage {
  return "sticker" in msg && typeof msg.sticker === "object";
}

/**
 * Type guard to check if message has video note
 */
export function hasVideoNote(msg: Message): msg is Message.VideoNoteMessage {
  return "video_note" in msg && typeof msg.video_note === "object";
}

/**
 * Type guard to check if message has media_group_id
 */
export function hasMediaGroupId(
  msg: Message
): msg is Message & { media_group_id: string } {
  return "media_group_id" in msg && typeof msg.media_group_id === "string";
}

/**
 * Type guard to check if message has caption
 */
export function hasCaption(
  msg: Message
): msg is Message & { caption: string } {
  return "caption" in msg && typeof msg.caption === "string";
}

/**
 * Union type for all media messages
 */
export type MediaMessage =
  | Message.PhotoMessage
  | Message.VideoMessage
  | Message.DocumentMessage
  | Message.AudioMessage
  | Message.VoiceMessage
  | Message.AnimationMessage
  | Message.StickerMessage
  | Message.VideoNoteMessage;

/**
 * Type guard to check if message is any media type
 */
export function isMediaMessage(msg: Message): msg is MediaMessage {
  return (
    hasPhoto(msg) ||
    hasVideo(msg) ||
    hasDocument(msg) ||
    hasAudio(msg) ||
    hasVoice(msg) ||
    hasAnimation(msg) ||
    hasSticker(msg) ||
    hasVideoNote(msg)
  );
}
