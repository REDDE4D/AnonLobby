// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Federation Fanout Job Processor
 *
 * Processes federation-fanout jobs, sending bot-to-bot messages to peer
 * bots in a synced-relay federation via Bot API 10.0.
 *
 * One job per (peer, originMessage). Jobs older than DEFAULT_TTL_MS are
 * silently dropped (marked complete, no retry) to avoid stale relay.
 * Telegram errors propagate to trigger BullMQ's exponential-backoff retry.
 */

import { Job } from "bullmq";
import { Bot } from "grammy";
import type { FederationFanoutJobData } from "../../queue/jobSchemas";
import { sendToPeer } from "../../bot/services/syncedRelay/peerSender";
import { getActiveSecrets } from "../../bot/services/syncedRelay/peerAllowlist";
import { getWorkerBotClient } from "../shared/botClient";
import { logger } from "../../utils/logger";
import { sendAuditLog } from "../../utils/auditLog";

const DEFAULT_TTL_MS = 5 * 60 * 1000; // 5 minutes

/**
 * Process a federation-fanout job.
 *
 * TTL semantics: if the job is older than DEFAULT_TTL_MS we return (success)
 * without sending — avoids relaying stale messages after a worker restart.
 *
 * Retry semantics: Telegram errors are re-thrown so BullMQ's backoff config
 * (2s, 8s, 32s) handles transient failures.
 */
export async function processFederationFanoutJob(
  job: Job<FederationFanoutJobData>,
): Promise<void> {
  const data = job.data;

  // TTL guard — drop jobs that sat in the queue too long
  const ageMs = Date.now() - data.createdAt;
  if (ageMs > DEFAULT_TTL_MS) {
    logger.warn("[metric] federation.fanout.dropped", {
      jobId: job.id,
      ageMs,
      peer: data.peerBotId,
      originMessageId: data.originMessageId,
    });
    return; // Resolve as success — no retry
  }

  // Secrets guard — refuse to send if federation info hasn't been loaded yet
  const secrets = getActiveSecrets();
  if (secrets.length === 0) {
    throw new Error(
      "[FANOUT_WORKER] No active peer secrets — federation info not loaded yet; will retry",
    );
  }

  logger.debug("[FANOUT_WORKER] Sending to peer", {
    jobId: job.id,
    peer: data.peerBotId,
    peerUsername: data.peerBotUsername,
    originMessageId: data.originMessageId,
    messageType: data.messageType,
  });

  // Build a duck-typed bot adapter: peerSender uses bot.api.* only,
  // and getWorkerBotClient() returns an Api instance directly.
  const api = getWorkerBotClient();
  const bot = { api } as unknown as Bot;

  // Translate snake_case FileData → camelCase PeerFileData
  const peerFileData =
    data.fileData?.file_id
      ? {
          fileId: data.fileData.file_id,
          fileUniqueId: data.fileData.file_unique_id,
        }
      : undefined;

  // Build the sentinel envelope, including optional reply-resolution fields
  // (Task 5.3) when this message is a reply to a federated parent.
  const envelope = {
    v: 1 as const,
    k: "relay" as const,
    o: data.originBotId,
    m: data.originMessageId,
    a: data.originAlias,
    r: data.originReputation,
    h: 0 as const,
    ...(data.replyToOriginMessageId !== undefined && { rOM: data.replyToOriginMessageId }),
    ...(data.replyToOriginBotId !== undefined && { rOB: data.replyToOriginBotId }),
  };

  try {
    await sendToPeer(bot, {
      peerUsername: data.peerBotUsername,
      envelope,
      body: data.body ?? "",
      secret: secrets[0],
      messageType: data.messageType,
      fileData: peerFileData,
    });
  } catch (err: any) {
    const errorCode = err?.error_code ?? err?.response?.error_code;

    // 403 means the peer bot has revoked its opt-in — degrade gracefully and
    // do NOT retry (return without throwing).
    if (errorCode === 403) {
      await sendAuditLog(
        `Federation peer ${data.peerBotId} blocked us — synced relay degraded for this peer.`,
        { jobId: job.id ?? "", peer: data.peerBotId },
      ).catch(() => {});
      return;
    }

    // All other errors are retry-able — log the metric before re-throwing.
    logger.warn("[metric] federation.fanout.retried", {
      jobId: job.id,
      attempt: job.attemptsMade,
      peer: data.peerBotId,
      errorCode,
    });
    throw err;
  }

  logger.info("[FANOUT_WORKER] Successfully sent to peer", {
    jobId: job.id,
    peer: data.peerBotId,
    peerUsername: data.peerBotUsername,
    originMessageId: data.originMessageId,
  });
}
