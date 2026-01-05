/**
 * Media Type Handlers
 *
 * Type-specific message sending functions for different media types
 */

import { Telegram } from "telegraf";
import { Message } from "telegraf/types";
import {
  formatTextMessage,
  formatMediaCaption,
} from "../../../../utils/telegram";
import {
  sendMessageRateLimited,
  sendPhotoRateLimited,
  sendVideoRateLimited,
  sendDocumentRateLimited,
  sendAudioRateLimited,
  sendVoiceRateLimited,
  sendAnimationRateLimited,
  sendStickerRateLimited,
} from "../../../services/rateLimit";
import { UserRole } from "../../../../types/database";

/**
 * Send text message to recipient
 */
export async function sendTextToRecipient(
  telegram: Telegram,
  recipientTelegramId: number,
  msg: Message.TextMessage,
  rankEmoji: string,
  alias: string,
  replyToAlias?: string,
  replyToMessageId?: number,
  role?: UserRole,
  isWhitelisted?: boolean,
  quotedMessagePrefix?: string
): Promise<Message.TextMessage> {
  let formattedText = formatTextMessage(
    rankEmoji,
    alias,
    msg.text,
    replyToAlias,
    role,
    isWhitelisted
  );

  // If recipient doesn't have the reply message, prepend quoted fallback
  if (quotedMessagePrefix && !replyToMessageId) {
    formattedText = quotedMessagePrefix + formattedText;
  }

  return await sendMessageRateLimited(telegram, recipientTelegramId, formattedText, {
    parse_mode: "HTML",
    reply_parameters: replyToMessageId
      ? {
          message_id: replyToMessageId,
        }
      : undefined,
  });
}

/**
 * Send photo message to recipient
 */
export async function sendPhotoToRecipient(
  telegram: Telegram,
  recipientTelegramId: number,
  msg: Message.PhotoMessage,
  rankEmoji: string,
  alias: string,
  replyToAlias?: string,
  replyToMessageId?: number,
  role?: UserRole,
  isWhitelisted?: boolean,
  quotedMessagePrefix?: string
): Promise<Message.PhotoMessage> {
  let caption = formatMediaCaption(
    rankEmoji,
    alias,
    msg.caption,
    replyToAlias,
    role,
    isWhitelisted
  );

  // If recipient doesn't have the reply message, prepend quoted fallback
  if (quotedMessagePrefix && !replyToMessageId) {
    caption = quotedMessagePrefix + caption;
  }

  return await sendPhotoRateLimited(
    telegram,
    recipientTelegramId,
    msg.photo[msg.photo.length - 1].file_id as any,
    {
      caption,
      parse_mode: "HTML",
      reply_parameters: replyToMessageId
        ? {
            message_id: replyToMessageId,
          }
        : undefined,
    }
  );
}

/**
 * Send video message to recipient
 */
export async function sendVideoToRecipient(
  telegram: Telegram,
  recipientTelegramId: number,
  msg: Message.VideoMessage,
  rankEmoji: string,
  alias: string,
  replyToAlias?: string,
  replyToMessageId?: number,
  role?: UserRole,
  isWhitelisted?: boolean,
  quotedMessagePrefix?: string
): Promise<Message.VideoMessage> {
  let caption = formatMediaCaption(
    rankEmoji,
    alias,
    msg.caption,
    replyToAlias,
    role,
    isWhitelisted
  );

  // If recipient doesn't have the reply message, prepend quoted fallback
  if (quotedMessagePrefix && !replyToMessageId) {
    caption = quotedMessagePrefix + caption;
  }

  return await sendVideoRateLimited(
    telegram,
    recipientTelegramId,
    msg.video.file_id as any,
    {
      caption,
      parse_mode: "HTML",
      reply_parameters: replyToMessageId
        ? {
            message_id: replyToMessageId,
          }
        : undefined,
    }
  );
}

/**
 * Send document message to recipient
 */
export async function sendDocumentToRecipient(
  telegram: Telegram,
  recipientTelegramId: number,
  msg: Message.DocumentMessage,
  rankEmoji: string,
  alias: string,
  replyToAlias?: string,
  replyToMessageId?: number,
  role?: UserRole,
  isWhitelisted?: boolean,
  quotedMessagePrefix?: string
): Promise<Message.DocumentMessage> {
  let caption = formatMediaCaption(
    rankEmoji,
    alias,
    msg.caption,
    replyToAlias,
    role,
    isWhitelisted
  );

  // If recipient doesn't have the reply message, prepend quoted fallback
  if (quotedMessagePrefix && !replyToMessageId) {
    caption = quotedMessagePrefix + caption;
  }

  return await sendDocumentRateLimited(
    telegram,
    recipientTelegramId,
    msg.document.file_id as any,
    {
      caption,
      parse_mode: "HTML",
      reply_parameters: replyToMessageId
        ? {
            message_id: replyToMessageId,
          }
        : undefined,
    }
  );
}

/**
 * Send audio message to recipient
 */
export async function sendAudioToRecipient(
  telegram: Telegram,
  recipientTelegramId: number,
  msg: Message.AudioMessage,
  rankEmoji: string,
  alias: string,
  replyToAlias?: string,
  replyToMessageId?: number,
  role?: UserRole,
  isWhitelisted?: boolean,
  quotedMessagePrefix?: string
): Promise<Message.AudioMessage> {
  let caption = formatMediaCaption(
    rankEmoji,
    alias,
    msg.caption,
    replyToAlias,
    role,
    isWhitelisted
  );

  // If recipient doesn't have the reply message, prepend quoted fallback
  if (quotedMessagePrefix && !replyToMessageId) {
    caption = quotedMessagePrefix + caption;
  }

  return await sendAudioRateLimited(
    telegram,
    recipientTelegramId,
    msg.audio.file_id as any,
    {
      caption,
      parse_mode: "HTML",
      reply_parameters: replyToMessageId
        ? {
            message_id: replyToMessageId,
          }
        : undefined,
    }
  );
}

/**
 * Send voice message to recipient
 */
export async function sendVoiceToRecipient(
  telegram: Telegram,
  recipientTelegramId: number,
  msg: Message.VoiceMessage,
  rankEmoji: string,
  alias: string,
  replyToAlias?: string,
  replyToMessageId?: number,
  role?: UserRole,
  isWhitelisted?: boolean,
  quotedMessagePrefix?: string
): Promise<Message.VoiceMessage> {
  let caption = formatMediaCaption(
    rankEmoji,
    alias,
    msg.caption,
    replyToAlias,
    role,
    isWhitelisted
  );

  // If recipient doesn't have the reply message, prepend quoted fallback
  if (quotedMessagePrefix && !replyToMessageId) {
    caption = quotedMessagePrefix + caption;
  }

  return await sendVoiceRateLimited(
    telegram,
    recipientTelegramId,
    msg.voice.file_id as any,
    {
      caption,
      parse_mode: "HTML",
      reply_parameters: replyToMessageId
        ? {
            message_id: replyToMessageId,
          }
        : undefined,
    }
  );
}

/**
 * Send animation message to recipient
 */
export async function sendAnimationToRecipient(
  telegram: Telegram,
  recipientTelegramId: number,
  msg: Message.AnimationMessage,
  rankEmoji: string,
  alias: string,
  replyToAlias?: string,
  replyToMessageId?: number,
  role?: UserRole,
  isWhitelisted?: boolean,
  quotedMessagePrefix?: string
): Promise<Message.AnimationMessage> {
  let caption = formatMediaCaption(
    rankEmoji,
    alias,
    msg.caption,
    replyToAlias,
    role,
    isWhitelisted
  );

  // If recipient doesn't have the reply message, prepend quoted fallback
  if (quotedMessagePrefix && !replyToMessageId) {
    caption = quotedMessagePrefix + caption;
  }

  return await sendAnimationRateLimited(
    telegram,
    recipientTelegramId,
    msg.animation.file_id as any,
    {
      caption,
      parse_mode: "HTML",
      reply_parameters: replyToMessageId
        ? {
            message_id: replyToMessageId,
          }
        : undefined,
    }
  );
}

/**
 * Send sticker message to recipient
 * Note: Stickers don't support captions, so we send alias as a text message first
 */
export async function sendStickerToRecipient(
  telegram: Telegram,
  recipientTelegramId: number,
  msg: Message.StickerMessage,
  rankEmoji: string,
  alias: string,
  replyToAlias?: string,
  replyToMessageId?: number,
  role?: UserRole,
  isWhitelisted?: boolean,
  quotedMessagePrefix?: string
): Promise<Message.StickerMessage> {
  // Stickers don't support captions, so send alias as a text message first
  let aliasText = formatTextMessage(rankEmoji, alias, "", replyToAlias, role, isWhitelisted);

  // If recipient doesn't have the reply message, prepend quoted fallback
  if (quotedMessagePrefix && !replyToMessageId) {
    aliasText = quotedMessagePrefix + aliasText;
  }

  await sendMessageRateLimited(telegram, recipientTelegramId, aliasText, {
    parse_mode: "HTML",
    reply_parameters: replyToMessageId
      ? {
          message_id: replyToMessageId,
        }
      : undefined,
  });

  // Then send the sticker
  return await sendStickerRateLimited(
    telegram,
    recipientTelegramId,
    msg.sticker.file_id as any,
    {}
  );
}
