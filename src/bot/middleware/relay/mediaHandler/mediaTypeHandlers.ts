/**
 * Media Type Handlers
 *
 * Type-specific message sending functions for different media types
 */

import { Api } from "grammy";
import { Message } from "grammy/types";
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
import { settingsManager } from "../../../../utils/settingsManager";
import { getRatingCounts, buildRatingKeyboard } from "../../../services/ratingService";
import { logger } from "../../../../utils/logger";

/**
 * Send text message to recipient
 */
export async function sendTextToRecipient(
  telegram: Api,
  recipientTelegramId: number,
  msg: Message.TextMessage,
  rankEmoji: string,
  alias: string,
  replyToAlias?: string,
  replyToMessageId?: number,
  roleId?: number,
  isWhitelisted?: boolean,
  quotedMessagePrefix?: string,
  reputation?: number,
  protectContent?: boolean,
  messageThreadId?: number,
  senderTelegramId?: number
): Promise<Message.TextMessage> {
  let formattedText = formatTextMessage(
    rankEmoji,
    alias,
    msg.text,
    replyToAlias,
    roleId,
    isWhitelisted,
    reputation,
    senderTelegramId
  );

  // If recipient doesn't have the reply message, prepend quoted fallback
  if (quotedMessagePrefix && !replyToMessageId) {
    formattedText = quotedMessagePrefix + formattedText;
  }

  return await sendMessageRateLimited(telegram, recipientTelegramId, formattedText, {
    parse_mode: "HTML",
    message_thread_id: messageThreadId || undefined,
    message_effect_id: (msg as any).effect_id || undefined,
    protect_content: protectContent || undefined,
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
  telegram: Api,
  recipientTelegramId: number,
  msg: Message.PhotoMessage,
  rankEmoji: string,
  alias: string,
  replyToAlias?: string,
  replyToMessageId?: number,
  roleId?: number,
  isWhitelisted?: boolean,
  quotedMessagePrefix?: string,
  reputation?: number,
  messageId?: number,
  protectContent?: boolean,
  messageThreadId?: number,
  senderTelegramId?: number
): Promise<Message.PhotoMessage> {
  // Log function entry to verify it's being called
  logger.info("[RATING] sendPhotoToRecipient called", {
    messageId: messageId ?? null,
    recipientTelegramId,
    hasMessageId: messageId !== undefined,
  });

  let caption = formatMediaCaption(
    rankEmoji,
    alias,
    msg.caption,
    replyToAlias,
    roleId,
    isWhitelisted,
    reputation,
    senderTelegramId
  );

  // If recipient doesn't have the reply message, prepend quoted fallback
  if (quotedMessagePrefix && !replyToMessageId) {
    caption = quotedMessagePrefix + caption;
  }

  // Build rating keyboard if enabled and messageId provided
  let reply_markup: any = undefined;

  const ratingsEnabled = settingsManager.getOrDefault("media_ratings_enabled", false);
  logger.info("[RATING] Photo relay - checking rating keyboard", {
    messageId: messageId ?? null,
    ratingsEnabled,
    recipientTelegramId,
    settingsManagerHasValue: settingsManager.getOrDefault("media_ratings_enabled", "DEFAULT") !== "DEFAULT",
  });

  if (messageId) {
    if (ratingsEnabled) {
      logger.info("[RATING] Adding rating keyboard to photo", {
        messageId,
        recipientTelegramId,
      });
      const counts = await getRatingCounts(messageId);
      logger.info("[RATING] Got rating counts", { messageId, counts });
      reply_markup = buildRatingKeyboard(messageId, counts);
      logger.info("[RATING] Built keyboard", { messageId, hasReplyMarkup: !!reply_markup });
    } else {
      logger.info("[RATING] Ratings disabled, skipping keyboard", { messageId });
    }
  } else {
    logger.warn("[RATING] No messageId provided, cannot add rating keyboard");
  }

  return await sendPhotoRateLimited(
    telegram,
    recipientTelegramId,
    msg.photo[msg.photo.length - 1].file_id as any,
    {
      caption,
      parse_mode: "HTML",
      message_thread_id: messageThreadId || undefined,
      message_effect_id: (msg as any).effect_id || undefined,
      show_caption_above_media: (msg as any).show_caption_above_media || undefined,
      protect_content: protectContent || undefined,
      reply_parameters: replyToMessageId
        ? {
            message_id: replyToMessageId,
          }
        : undefined,
      reply_markup,
    }
  );
}

/**
 * Send video message to recipient
 */
export async function sendVideoToRecipient(
  telegram: Api,
  recipientTelegramId: number,
  msg: Message.VideoMessage,
  rankEmoji: string,
  alias: string,
  replyToAlias?: string,
  replyToMessageId?: number,
  roleId?: number,
  isWhitelisted?: boolean,
  quotedMessagePrefix?: string,
  reputation?: number,
  messageId?: number,
  protectContent?: boolean,
  messageThreadId?: number,
  senderTelegramId?: number
): Promise<Message.VideoMessage> {
  let caption = formatMediaCaption(
    rankEmoji,
    alias,
    msg.caption,
    replyToAlias,
    roleId,
    isWhitelisted,
    reputation,
    senderTelegramId
  );

  // If recipient doesn't have the reply message, prepend quoted fallback
  if (quotedMessagePrefix && !replyToMessageId) {
    caption = quotedMessagePrefix + caption;
  }

  // Build rating keyboard if enabled and messageId provided
  let reply_markup: any = undefined;

  if (messageId) {
    const ratingsEnabled = settingsManager.getOrDefault("media_ratings_enabled", false);

    if (ratingsEnabled) {
      const counts = await getRatingCounts(messageId);
      reply_markup = buildRatingKeyboard(messageId, counts);
    }
  }

  // Pass video cover and start_timestamp if available (Bot API 8.3+)
  const videoCover = (msg.video as any).cover;
  const coverFileId = videoCover?.length > 0
    ? videoCover[videoCover.length - 1].file_id
    : undefined;
  const startTimestamp = (msg.video as any).start_timestamp;

  return await sendVideoRateLimited(
    telegram,
    recipientTelegramId,
    msg.video.file_id as any,
    {
      caption,
      parse_mode: "HTML",
      message_thread_id: messageThreadId || undefined,
      message_effect_id: (msg as any).effect_id || undefined,
      show_caption_above_media: (msg as any).show_caption_above_media || undefined,
      cover: coverFileId || undefined,
      start_timestamp: startTimestamp || undefined,
      protect_content: protectContent || undefined,
      reply_parameters: replyToMessageId
        ? {
            message_id: replyToMessageId,
          }
        : undefined,
      reply_markup,
    }
  );
}

/**
 * Send document message to recipient
 */
export async function sendDocumentToRecipient(
  telegram: Api,
  recipientTelegramId: number,
  msg: Message.DocumentMessage,
  rankEmoji: string,
  alias: string,
  replyToAlias?: string,
  replyToMessageId?: number,
  roleId?: number,
  isWhitelisted?: boolean,
  quotedMessagePrefix?: string,
  reputation?: number,
  messageId?: number,
  protectContent?: boolean,
  messageThreadId?: number,
  senderTelegramId?: number
): Promise<Message.DocumentMessage> {
  let caption = formatMediaCaption(
    rankEmoji,
    alias,
    msg.caption,
    replyToAlias,
    roleId,
    isWhitelisted,
    reputation,
    senderTelegramId
  );

  // If recipient doesn't have the reply message, prepend quoted fallback
  if (quotedMessagePrefix && !replyToMessageId) {
    caption = quotedMessagePrefix + caption;
  }

  // Build rating keyboard if enabled and messageId provided
  let reply_markup: any = undefined;

  if (messageId) {
    const ratingsEnabled = settingsManager.getOrDefault("media_ratings_enabled", false);

    if (ratingsEnabled) {
      const counts = await getRatingCounts(messageId);
      reply_markup = buildRatingKeyboard(messageId, counts);
    }
  }

  return await sendDocumentRateLimited(
    telegram,
    recipientTelegramId,
    msg.document.file_id as any,
    {
      caption,
      parse_mode: "HTML",
      message_thread_id: messageThreadId || undefined,
      message_effect_id: (msg as any).effect_id || undefined,
      show_caption_above_media: (msg as any).show_caption_above_media || undefined,
      protect_content: protectContent || undefined,
      reply_parameters: replyToMessageId
        ? {
            message_id: replyToMessageId,
          }
        : undefined,
      reply_markup,
    }
  );
}

/**
 * Send audio message to recipient
 */
export async function sendAudioToRecipient(
  telegram: Api,
  recipientTelegramId: number,
  msg: Message.AudioMessage,
  rankEmoji: string,
  alias: string,
  replyToAlias?: string,
  replyToMessageId?: number,
  roleId?: number,
  isWhitelisted?: boolean,
  quotedMessagePrefix?: string,
  reputation?: number,
  messageId?: number,
  protectContent?: boolean,
  messageThreadId?: number,
  senderTelegramId?: number
): Promise<Message.AudioMessage> {
  let caption = formatMediaCaption(
    rankEmoji,
    alias,
    msg.caption,
    replyToAlias,
    roleId,
    isWhitelisted,
    reputation,
    senderTelegramId
  );

  // If recipient doesn't have the reply message, prepend quoted fallback
  if (quotedMessagePrefix && !replyToMessageId) {
    caption = quotedMessagePrefix + caption;
  }

  // Build rating keyboard if enabled and messageId provided
  let reply_markup: any = undefined;

  if (messageId) {
    const ratingsEnabled = settingsManager.getOrDefault("media_ratings_enabled", false);

    if (ratingsEnabled) {
      const counts = await getRatingCounts(messageId);
      reply_markup = buildRatingKeyboard(messageId, counts);
    }
  }

  return await sendAudioRateLimited(
    telegram,
    recipientTelegramId,
    msg.audio.file_id as any,
    {
      caption,
      parse_mode: "HTML",
      message_thread_id: messageThreadId || undefined,
      message_effect_id: (msg as any).effect_id || undefined,
      protect_content: protectContent || undefined,
      reply_parameters: replyToMessageId
        ? {
            message_id: replyToMessageId,
          }
        : undefined,
      reply_markup,
    }
  );
}

/**
 * Send voice message to recipient
 */
export async function sendVoiceToRecipient(
  telegram: Api,
  recipientTelegramId: number,
  msg: Message.VoiceMessage,
  rankEmoji: string,
  alias: string,
  replyToAlias?: string,
  replyToMessageId?: number,
  roleId?: number,
  isWhitelisted?: boolean,
  quotedMessagePrefix?: string,
  reputation?: number,
  messageId?: number,
  protectContent?: boolean,
  messageThreadId?: number,
  senderTelegramId?: number
): Promise<Message.VoiceMessage> {
  let caption = formatMediaCaption(
    rankEmoji,
    alias,
    msg.caption,
    replyToAlias,
    roleId,
    isWhitelisted,
    reputation,
    senderTelegramId
  );

  // If recipient doesn't have the reply message, prepend quoted fallback
  if (quotedMessagePrefix && !replyToMessageId) {
    caption = quotedMessagePrefix + caption;
  }

  // Build rating keyboard if enabled and messageId provided
  let reply_markup: any = undefined;

  if (messageId) {
    const ratingsEnabled = settingsManager.getOrDefault("media_ratings_enabled", false);

    if (ratingsEnabled) {
      const counts = await getRatingCounts(messageId);
      reply_markup = buildRatingKeyboard(messageId, counts);
    }
  }

  return await sendVoiceRateLimited(
    telegram,
    recipientTelegramId,
    msg.voice.file_id as any,
    {
      caption,
      parse_mode: "HTML",
      message_thread_id: messageThreadId || undefined,
      message_effect_id: (msg as any).effect_id || undefined,
      protect_content: protectContent || undefined,
      reply_parameters: replyToMessageId
        ? {
            message_id: replyToMessageId,
          }
        : undefined,
      reply_markup,
    }
  );
}

/**
 * Send animation message to recipient
 */
export async function sendAnimationToRecipient(
  telegram: Api,
  recipientTelegramId: number,
  msg: Message.AnimationMessage,
  rankEmoji: string,
  alias: string,
  replyToAlias?: string,
  replyToMessageId?: number,
  roleId?: number,
  isWhitelisted?: boolean,
  quotedMessagePrefix?: string,
  reputation?: number,
  messageId?: number,
  protectContent?: boolean,
  messageThreadId?: number,
  senderTelegramId?: number
): Promise<Message.AnimationMessage> {
  let caption = formatMediaCaption(
    rankEmoji,
    alias,
    msg.caption,
    replyToAlias,
    roleId,
    isWhitelisted,
    reputation,
    senderTelegramId
  );

  // If recipient doesn't have the reply message, prepend quoted fallback
  if (quotedMessagePrefix && !replyToMessageId) {
    caption = quotedMessagePrefix + caption;
  }

  // Build rating keyboard if enabled and messageId provided
  let reply_markup: any = undefined;

  if (messageId) {
    const ratingsEnabled = settingsManager.getOrDefault("media_ratings_enabled", false);

    if (ratingsEnabled) {
      const counts = await getRatingCounts(messageId);
      reply_markup = buildRatingKeyboard(messageId, counts);
    }
  }

  return await sendAnimationRateLimited(
    telegram,
    recipientTelegramId,
    msg.animation.file_id as any,
    {
      caption,
      parse_mode: "HTML",
      message_thread_id: messageThreadId || undefined,
      message_effect_id: (msg as any).effect_id || undefined,
      show_caption_above_media: (msg as any).show_caption_above_media || undefined,
      protect_content: protectContent || undefined,
      reply_parameters: replyToMessageId
        ? {
            message_id: replyToMessageId,
          }
        : undefined,
      reply_markup,
    }
  );
}

/**
 * Send sticker message to recipient
 * Note: Stickers don't support captions, so we send alias as a text message first
 */
export async function sendStickerToRecipient(
  telegram: Api,
  recipientTelegramId: number,
  msg: Message.StickerMessage,
  rankEmoji: string,
  alias: string,
  replyToAlias?: string,
  replyToMessageId?: number,
  roleId?: number,
  isWhitelisted?: boolean,
  quotedMessagePrefix?: string,
  reputation?: number,
  protectContent?: boolean,
  messageThreadId?: number,
  senderTelegramId?: number
): Promise<Message.StickerMessage> {
  // Stickers don't support captions, so send alias as a text message first
  let aliasText = formatTextMessage(rankEmoji, alias, "", replyToAlias, roleId, isWhitelisted, reputation, senderTelegramId);

  // If recipient doesn't have the reply message, prepend quoted fallback
  if (quotedMessagePrefix && !replyToMessageId) {
    aliasText = quotedMessagePrefix + aliasText;
  }

  await sendMessageRateLimited(telegram, recipientTelegramId, aliasText, {
    parse_mode: "HTML",
    message_thread_id: messageThreadId || undefined,
    protect_content: protectContent || undefined,
    reply_parameters: replyToMessageId
      ? {
          message_id: replyToMessageId,
        }
      : undefined,
  });

  // Then send the sticker (with message effect if present)
  return await sendStickerRateLimited(
    telegram,
    recipientTelegramId,
    msg.sticker.file_id as any,
    {
      message_thread_id: messageThreadId || undefined,
      message_effect_id: (msg as any).effect_id || undefined,
      protect_content: protectContent || undefined,
    }
  );
}
