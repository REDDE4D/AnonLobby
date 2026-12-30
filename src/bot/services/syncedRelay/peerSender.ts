// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

// src/bot/services/syncedRelay/peerSender.ts
import { Bot } from "grammy";
import type { MessageType } from "../../../types/database";
import { encodeSentinel, SentinelEnvelope } from "./sentinel";
import { logger } from "../../../utils/logger";

/**
 * Camel-case file descriptor for outbound federation messages.
 * Intentionally separate from the snake_case database FileData type
 * so the peer-sender layer stays DB-agnostic.
 */
export interface PeerFileData {
  fileId: string;
  fileUniqueId?: string;
}

export interface PeerSendInput {
  peerUsername: string; // without @
  envelope: SentinelEnvelope;
  body: string;
  secret: string;
  messageType: MessageType;
  fileData?: PeerFileData;
}

const HTML: { parse_mode: "HTML" } = { parse_mode: "HTML" };

/**
 * Send a single message bot-to-bot to `peerUsername`. Builds the sentinel
 * (caption for media, prefix for text). Throws on unsupported MessageType
 * — caller decides whether to fall back.
 */
export async function sendToPeer(bot: Bot, input: PeerSendInput): Promise<void> {
  const wire = encodeSentinel(input.envelope, input.body, input.secret);
  const chat = `@${input.peerUsername}`;

  switch (input.messageType) {
    case "text":
      await bot.api.sendMessage(chat, wire, HTML);
      break;
    case "photo":
      await bot.api.sendPhoto(chat, mustFile(input.fileData), { caption: wire, ...HTML });
      break;
    case "video":
      await bot.api.sendVideo(chat, mustFile(input.fileData), { caption: wire, ...HTML });
      break;
    case "document":
      await bot.api.sendDocument(chat, mustFile(input.fileData), { caption: wire, ...HTML });
      break;
    case "audio":
      await bot.api.sendAudio(chat, mustFile(input.fileData), { caption: wire, ...HTML });
      break;
    case "voice":
      await bot.api.sendVoice(chat, mustFile(input.fileData), { caption: wire, ...HTML });
      break;
    case "video_note":
      // video_note has no caption — send sentinel as separate text message
      await bot.api.sendMessage(chat, wire, HTML);
      await bot.api.sendVideoNote(chat, mustFile(input.fileData));
      break;
    case "animation":
      await bot.api.sendAnimation(chat, mustFile(input.fileData), { caption: wire, ...HTML });
      break;
    case "sticker":
      // stickers have no caption — sentinel as separate text
      await bot.api.sendMessage(chat, wire, HTML);
      await bot.api.sendSticker(chat, mustFile(input.fileData));
      break;
    default:
      throw new Error(`peerSender: unsupported MessageType: ${(input as any).messageType}`);
  }

  logger.info("[metric] federation.fanout.sent", {
    peer: input.peerUsername,
    messageType: input.messageType,
  });
}

function mustFile(file: PeerFileData | undefined): string {
  if (!file?.fileId) throw new Error("peerSender: fileData.fileId required for media types");
  return file.fileId;
}
