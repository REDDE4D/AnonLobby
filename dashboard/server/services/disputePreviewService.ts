// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Dispute big-file preview orchestration.
 *
 * For files >20MB (which the Bot API getFile cannot download), push the media
 * by file_id into the Dashboard Account's DM (any size), then download it as the
 * account via MTProto (Telethon). Bytes are cached to a temp dir and streamed by
 * disputePreviewRoutes; everything is deleted on resolve or by the TTL sweeper.
 */

import { tmpdir } from 'os';
import path from 'path';
import { rm } from 'fs/promises';
import {
  DisputeMaterializationModel,
  TelegramAccountModel,
  type IDisputeMaterializationSide,
  type IDisputeMaterialization,
} from '../db/models.js';
import { loadDecryptedAccount, getDisputePreviewAccountId } from './telegramAccountService.js';
import {
  getBotUsernameAndId,
  sendBotMediaByFileId,
} from './botMessenger.js';
import { runPyScript } from './pythonBridge.js';

export type PreviewSide = 'previous' | 'new';
export type PreviewMediaType = 'photo' | 'video' | 'document';

export interface MaterializeSideInput {
  side: PreviewSide;
  fileId: string;
  mediaType: PreviewMediaType;
}
export interface MaterializeInput {
  botId: string;
  disputeId: number;
  sides: MaterializeSideInput[];
}
export interface MaterializeManifest {
  sides: { side: PreviewSide; contentType: string }[];
}

const DOWNLOAD_TIMEOUT_MS = 180_000; // big videos

function recordId(botId: string, disputeId: number): string {
  return `${botId}:${disputeId}`;
}

export function tempDirFor(botId: string, disputeId: number): string {
  // botId/disputeId are server-controlled (not free user text); safe path parts.
  return path.join(tmpdir(), 'dispute-previews', botId, String(disputeId));
}

/**
 * Choose the account used to download. Prefer the operator-designated account
 * (if set and still active); otherwise fall back to the oldest active account
 * (stable order so it's deterministic). Throw if none is available.
 * Exported for unit testing.
 */
export async function pickPreviewAccount(): Promise<string> {
  const configuredId = await getDisputePreviewAccountId();
  if (configuredId) {
    const designated = await TelegramAccountModel.findById(configuredId).lean();
    if (designated && designated.status === 'active') return designated._id;
    // Designated account is gone or inactive — fall through to auto-pick.
  }
  const acct = await TelegramAccountModel.findOne({ status: 'active' })
    .sort({ createdAt: 1 })
    .lean();
  if (!acct) throw new Error('No active Dashboard Account available for preview');
  return acct._id;
}

export async function materializeDispute(
  input: MaterializeInput,
): Promise<MaterializeManifest> {
  const id = recordId(input.botId, input.disputeId);

  // Idempotent: reuse an existing materialization if present.
  const existing = await DisputeMaterializationModel.findById(id).lean();
  if (existing) {
    return { sides: existing.sides.map((s) => ({ side: s.side, contentType: s.contentType })) };
  }

  const botIdentity = await getBotUsernameAndId(input.botId);
  if (!botIdentity) throw new Error('Could not resolve the bot (missing token or getMe failed)');

  const accountId = await pickPreviewAccount();
  const account = await loadDecryptedAccount(accountId);
  const accountArgs = { apiId: account.apiId, apiHash: account.apiHash, sessionString: account.sessionString };

  // 1. Ensure the account has an open chat with the bot.
  const started = await runPyScript('start_bot.py', { ...accountArgs, botUsername: botIdentity.username });
  if (!started.ok) {
    throw new Error(`Dashboard Account could not /start the bot: ${(started as any).message || (started as any).error}`);
  }

  // 2. Bot sends each side's media (by file_id) into the account DM.
  const sent: { side: PreviewSide; messageId: number }[] = [];
  for (const s of input.sides) {
    const r = await sendBotMediaByFileId(input.botId, account.telegramUserId, s.fileId, s.mediaType);
    if (!r.ok || r.messageId == null) {
      throw new Error(`Failed to send ${s.side} media to the Dashboard Account: ${r.error}`);
    }
    sent.push({ side: s.side, messageId: r.messageId });
  }

  // 3. Account downloads those fresh DM messages via MTProto.
  const destDir = tempDirFor(input.botId, input.disputeId);
  const dl = await runPyScript(
    'download_messages.py',
    { ...accountArgs, botUsername: botIdentity.username, messageIds: sent.map((x) => x.messageId), destDir },
    { timeoutMs: DOWNLOAD_TIMEOUT_MS },
  );
  if (!dl.ok) {
    throw new Error(`MTProto download failed: ${(dl as any).message || (dl as any).error}`);
  }

  // Map downloaded files back to sides via messageId.
  const byMsg = new Map<number, { path: string; mimeType: string; size: number }>();
  for (const f of (dl as any).files as { messageId: number; path: string; mimeType: string; size: number }[]) {
    byMsg.set(f.messageId, { path: f.path, mimeType: f.mimeType, size: f.size });
  }
  const sides: IDisputeMaterializationSide[] = [];
  for (const x of sent) {
    const f = byMsg.get(x.messageId);
    if (!f) continue;
    sides.push({ side: x.side, botDmMessageId: x.messageId, tempPath: f.path, contentType: f.mimeType, size: f.size });
  }
  if (sides.length === 0) throw new Error('No media could be downloaded for this dispute');

  await DisputeMaterializationModel.findOneAndUpdate(
    { _id: id },
    { _id: id, botId: input.botId, disputeId: input.disputeId, accountId, botUserId: botIdentity.id, botUsername: botIdentity.username, sides, createdAt: Date.now() },
    { upsert: true },
  );

  return { sides: sides.map((s) => ({ side: s.side, contentType: s.contentType })) };
}

async function deleteDmAndTemp(rec: IDisputeMaterialization): Promise<void> {
  // Best-effort DM revoke via the account.
  try {
    const account = await loadDecryptedAccount(rec.accountId);
    const messageIds = rec.sides.map((s) => s.botDmMessageId);
    // botUsername may be absent on records created before the username-resolution
    // fix; skip the remote revoke in that case (temp files are still cleaned).
    if (messageIds.length && rec.botUsername) {
      await runPyScript('delete_messages.py', {
        apiId: account.apiId, apiHash: account.apiHash, sessionString: account.sessionString,
        botUsername: rec.botUsername, messageIds,
      });
    }
  } catch { /* account may be gone/logged out — proceed to local cleanup */ }
  // Remove temp dir for this dispute.
  try {
    await rm(tempDirFor(rec.botId, rec.disputeId), { recursive: true, force: true });
  } catch { /* ignore */ }
}

export async function cleanupDisputePreview(botId: string, disputeId: number): Promise<void> {
  const id = recordId(botId, disputeId);
  const rec = await DisputeMaterializationModel.findById(id).lean();
  if (!rec) return;
  await deleteDmAndTemp(rec);
  await DisputeMaterializationModel.deleteOne({ _id: id });
}

export async function sweepStaleMaterializations(maxAgeMs: number): Promise<number> {
  const cutoff = Date.now() - maxAgeMs;
  const stale = await DisputeMaterializationModel.find({ createdAt: { $lt: cutoff } }).lean();
  let cleaned = 0;
  for (const rec of stale) {
    await deleteDmAndTemp(rec);
    await DisputeMaterializationModel.deleteOne({ _id: rec._id });
    cleaned++;
  }
  return cleaned;
}
