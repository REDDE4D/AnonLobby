// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Characterization tests for `handleSingleMessage`
 * (src/bot/middleware/relay/singleMessageProcessor.ts)
 *
 * PURPOSE: pin down the CURRENT observable behavior of this ~1,072-line relay
 * hot-path function BEFORE it is decomposed (Task 5b). These tests assert what
 * the code does TODAY, not what it "should" do. They MUST pass against the
 * unchanged source; if the source is later refactored, these tests prove the
 * refactor is behavior-preserving.
 *
 * ──────────────────────────────────────────────────────────────────────────
 * ORDERED SEAMS executed inside handleSingleMessage (mock/spy points for the
 * eventual split — each is a candidate extraction boundary):
 *
 *  1. resolveReplyChain(msg, userId, telegramId)
 *       → { replyToMessageId, repliedToAlias, quotedMessagePrefix }
 *  2. TOPIC GUARDS (only when settingsManager.getTopicsEnabled()):
 *       a. closed-topic reject (topicService.getTopicByThreadId → is_closed) → ctx.reply + return
 *       b. General-thread block when user has synced topics (userHasTopicMappings) → return
 *       c. unknown-thread reject (thread_id given, no matching topic) → return
 *  3. storeMessage(...) → dbMessage (persist row, get dbMessage.id / file_id)
 *  4. PERCEPTUAL DEDUPE enqueue (only when getPerceptualDedupeEnabled() &&
 *       dbMessage.file_id): markFilePhashStatus + enqueuePerceptualHashJob (async, best-effort)
 *  5. generateDedupKey(userId, dbMessage.id, type, file_unique_id) → dedupKey
 *  6. deleteMessageWithRetry(api, chatId, msg.message_id)  [early delete of original]
 *  7. CONFIRMATION / PROGRESS UI:
 *       - media: create/reuse userProgressTracker, sendMessage/editMessageText "Uploading…"
 *       - text: send "✓", schedule auto-delete
 *  8. QUOTA / ONBOARDING (skipped when ctx.state.federated):
 *       a. updateUserQuota(...) → if !shouldContinue:
 *            - rejectionReason → warn + return
 *            - shouldSendApproval → confirmInviteReservation + sendApprovalRequest + return
 *            - newCount → "Media N/M collected" + return
 *       b. text before initial quota: !canSendTextMessage(ctx) → warn + return
 *  9. checkUserMessagePermission(userId) → if PermissionError: warn (+optional keyboard) + return
 *       [muted / pending warning / quota warning / awaiting approval / needs reapproval / not approved]
 * 10. QUEUE-ENABLED RELAY (when dynamicSettings.getQueueEnabled()):
 *       - enqueueRelayJob({...}) with sender alias/role/reputation/dedupKey/etc.
 *       - if !success && rateLimit.allowed===false → "Slow Down" warn + return
 *       - else throw → caught → FALL THROUGH to legacy direct relay
 *       - on success: push jobId to tracker, RETURN (relay happens in worker)
 * 11. LEGACY DIRECT RELAY (queue disabled OR enqueue threw):
 *       - finalize progress tracker
 *       - getRecipientsForRelay(userId, topicId)
 *       - conversation boost (getChainRootForMessage / getChainParticipants / reorderForConversation)
 *       - topic thread map prefetch, getBlockedUsersFromList filter
 *       - federated alias/reputation override (ctx.state.federated)
 *       - >200 recipients: status "Sending to N users…"
 *       - getRelayedMessageIdsBatch (reply ids)
 *       - SENDER-FIRST: relaySenderSingleMessage + addMappingToCache + storeMessageMapping
 *       - processBatched(recipients … relaySingleMessageToRecipient) → mappings
 *       - addMappingsToCacheBatch + enqueueMessageMappingPersistJob (write-behind)
 *       - removeDeactivatedUsers, failure-rate notify
 * 12. FEDERATION FANOUT: query() for federated parent origin ref +
 *       maybeEnqueueFederationFanout(...) (best-effort, non-blocking)
 * 13. OUTER try/catch: logError + logCriticalError + "Message Relay Failed" to user
 *
 * COLLABORATORS MOCKED (module boundaries): config, logger, settingsManager,
 * dynamicSettings, mediaService, dedupKey, queue, quotaManager, approvalFlow,
 * replyResolver, topicService, mediaHandler, relayOrchestrator, messageMapper,
 * user service, rankService, rateLimit, roleService, blockedUsersCache,
 * deactivatedUserHandler, chainParticipantsService, conversationBoost,
 * syncedRelay/fanoutEnqueue, db, auditLog, telegram utils, invitationService.
 * ──────────────────────────────────────────────────────────────────────────
 */

// --- config / cross-cutting -------------------------------------------------
jest.mock("../../src/utils/config", () => ({
  config: {
    botToken: "test_token",
    databaseUrl: "postgresql://test:test@localhost:5432/test",
    adminGroupChatId: -100123456789,
    lobbyName: "Test Lobby",
  },
}));

jest.mock("../../src/utils/logger", () => ({
  logger: { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() },
  logError: jest.fn(),
}));

jest.mock("../../src/utils/auditLog", () => ({
  logCriticalError: jest.fn().mockResolvedValue(undefined),
}));

const settingsManagerMock = {
  getTopicsEnabled: jest.fn().mockReturnValue(false),
  getPerceptualDedupeEnabled: jest.fn().mockReturnValue(false),
  getPerceptualDedupeMaxFileMb: jest.fn().mockReturnValue(50),
  getInitialMediaRequirement: jest.fn().mockReturnValue(5),
  getOrDefault: jest.fn().mockReturnValue(false),
  shouldProtectContent: jest.fn().mockReturnValue(false),
  getApprovalConfiguration: jest.fn().mockReturnValue({ mode: "manual" }),
};
jest.mock("../../src/utils/settingsManager", () => ({
  settingsManager: settingsManagerMock,
}));

const getQueueEnabledMock = jest.fn().mockReturnValue(true);
jest.mock("../../src/utils/dynamicSettings", () => ({
  getQueueEnabled: () => getQueueEnabledMock(),
}));

// --- DB / media -------------------------------------------------------------
const storeMessageMock = jest.fn();
const extractFileDataMock = jest.fn();
const markFilePhashStatusMock = jest.fn().mockResolvedValue(undefined);
jest.mock("../../src/bot/services/mediaService", () => ({
  storeMessage: (...a: any[]) => storeMessageMock(...a),
  extractFileData: (...a: any[]) => extractFileDataMock(...a),
  markFilePhashStatus: (...a: any[]) => markFilePhashStatusMock(...a),
}));

const queryMock = jest.fn().mockResolvedValue({ rows: [] });
jest.mock("../../src/db", () => ({
  query: (...a: any[]) => queryMock(...a),
}));

// --- dedup / queue ----------------------------------------------------------
jest.mock("../../src/bot/middleware/relay/dedupKey", () => ({
  generateDedupKey: jest.fn(() => "dedup:test:123"),
}));

const enqueueRelayJobMock = jest.fn();
const enqueueMessageMappingPersistJobMock = jest.fn().mockResolvedValue(undefined);
const enqueuePerceptualHashJobMock = jest.fn().mockResolvedValue(undefined);
jest.mock("../../src/queue", () => ({
  enqueueRelayJob: (...a: any[]) => enqueueRelayJobMock(...a),
  enqueueMessageMappingPersistJob: (...a: any[]) =>
    enqueueMessageMappingPersistJobMock(...a),
  enqueuePerceptualHashJob: (...a: any[]) => enqueuePerceptualHashJobMock(...a),
}));

// --- quota / approval -------------------------------------------------------
const updateUserQuotaMock = jest.fn();
const canSendTextMessageMock = jest.fn().mockReturnValue(true);
const checkUserMessagePermissionMock = jest.fn().mockResolvedValue(undefined);
jest.mock("../../src/bot/middleware/relay/quotaManager", () => ({
  updateUserQuota: (...a: any[]) => updateUserQuotaMock(...a),
  canSendTextMessage: (...a: any[]) => canSendTextMessageMock(...a),
  checkUserMessagePermission: (...a: any[]) => checkUserMessagePermissionMock(...a),
}));

const sendApprovalRequestMock = jest.fn().mockResolvedValue(undefined);
jest.mock("../../src/bot/middleware/relay/approvalFlow", () => ({
  sendApprovalRequest: (...a: any[]) => sendApprovalRequestMock(...a),
}));

const confirmInviteReservationMock = jest.fn().mockResolvedValue(undefined);
jest.mock("../../src/bot/services/invitationService", () => ({
  confirmInviteReservation: (...a: any[]) => confirmInviteReservationMock(...a),
}));

// --- reply / topics ---------------------------------------------------------
const resolveReplyChainMock = jest.fn().mockResolvedValue({
  replyToMessageId: undefined,
  repliedToAlias: undefined,
  quotedMessagePrefix: undefined,
});
jest.mock("../../src/bot/middleware/relay/replyResolver", () => ({
  resolveReplyChain: (...a: any[]) => resolveReplyChainMock(...a),
}));

jest.mock("../../src/bot/services/topicService", () => ({
  getTopicByThreadId: jest.fn().mockResolvedValue(null),
  userHasTopicMappings: jest.fn().mockResolvedValue(false),
  getThreadIdsForRecipients: jest.fn().mockResolvedValue(new Map()),
  ensureThreadIdForRecipient: jest.fn().mockResolvedValue(undefined),
  getTopicById: jest.fn().mockResolvedValue(null),
  deleteThreadMapping: jest.fn().mockResolvedValue(undefined),
  createTopicInUserChat: jest.fn().mockResolvedValue(undefined),
}));

// --- relay collaborators ----------------------------------------------------
const getRecipientsForRelayMock = jest.fn().mockResolvedValue([]);
jest.mock("../../src/bot/services/user", () => ({
  getRecipientsForRelay: (...a: any[]) => getRecipientsForRelayMock(...a),
}));

jest.mock("../../src/bot/services/rankService", () => ({
  getRankEmoji: jest.fn(() => "🥉"),
}));

const sendMessageRateLimitedMock = jest.fn().mockResolvedValue({ message_id: 5000 });
jest.mock("../../src/bot/services/rateLimit", () => ({
  sendMessageRateLimited: (...a: any[]) => sendMessageRateLimitedMock(...a),
}));

jest.mock("../../src/bot/services/roleService", () => ({
  roleCache: { hasPermission: jest.fn().mockReturnValue(false) },
}));

const relaySenderSingleMessageMock = jest.fn().mockResolvedValue({ message: null });
const relaySingleMessageToRecipientMock = jest
  .fn()
  .mockResolvedValue({ message: null, isDeactivated: false });
jest.mock("../../src/bot/middleware/relay/mediaHandler/index", () => ({
  relaySenderSingleMessage: (...a: any[]) => relaySenderSingleMessageMock(...a),
  relaySingleMessageToRecipient: (...a: any[]) =>
    relaySingleMessageToRecipientMock(...a),
}));

// Use a deterministic processBatched that simply maps the callback over items.
jest.mock("../../src/bot/middleware/relay/relayOrchestrator", () => ({
  RELAY_BATCH_SIZE: 75,
  PARALLEL_BATCHES: 3,
  processBatched: jest.fn(async (items: any[], _size: number, fn: any) => {
    const out: PromiseSettledResult<any>[] = [];
    for (const item of items) {
      try {
        out.push({ status: "fulfilled", value: await fn(item) } as any);
      } catch (e) {
        out.push({ status: "rejected", reason: e } as any);
      }
    }
    return out;
  }),
}));

const getRelayedMessageIdMock = jest.fn().mockResolvedValue(undefined);
const getRelayedMessageIdsBatchMock = jest.fn().mockResolvedValue(new Map());
const storeMessageMappingMock = jest.fn().mockResolvedValue(undefined);
const addMappingToCacheMock = jest.fn().mockResolvedValue(undefined);
const addMappingsToCacheBatchMock = jest.fn().mockResolvedValue(undefined);
jest.mock("../../src/bot/middleware/relay/messageMapper", () => ({
  getRelayedMessageId: (...a: any[]) => getRelayedMessageIdMock(...a),
  getRelayedMessageIdsBatch: (...a: any[]) => getRelayedMessageIdsBatchMock(...a),
  storeMessageMapping: (...a: any[]) => storeMessageMappingMock(...a),
  addMappingToCache: (...a: any[]) => addMappingToCacheMock(...a),
  addMappingsToCacheBatch: (...a: any[]) => addMappingsToCacheBatchMock(...a),
}));

const maybeEnqueueFederationFanoutMock = jest.fn().mockResolvedValue(undefined);
jest.mock("../../src/bot/services/syncedRelay/fanoutEnqueue", () => ({
  maybeEnqueueFederationFanout: (...a: any[]) =>
    maybeEnqueueFederationFanoutMock(...a),
}));

jest.mock("../../src/bot/middleware/relay/deactivatedUserHandler", () => ({
  removeDeactivatedUsers: jest.fn().mockResolvedValue(undefined),
  countDeactivatedRelays: jest.fn().mockReturnValue(0),
  markUserAsBlockedImmediate: jest.fn().mockResolvedValue(undefined),
}));

jest.mock("../../src/utils/blockedUsersCache", () => ({
  getBlockedUsersFromList: jest.fn().mockResolvedValue(new Set()),
}));

jest.mock("../../src/bot/services/chainParticipantsService", () => ({
  getChainRootForMessage: jest.fn().mockResolvedValue(null),
  getChainParticipants: jest.fn().mockResolvedValue(new Set()),
}));

jest.mock("../../src/bot/middleware/relay/conversationBoost", () => ({
  reorderForConversation: jest.fn((recips: any[]) => recips),
}));

// telegram utils (dynamically imported inside the function)
const deleteMessageWithRetryMock = jest
  .fn()
  .mockResolvedValue({ success: true, isPermanent: false });
jest.mock("../../src/utils/telegram", () => ({
  deleteMessageWithRetry: (...a: any[]) => deleteMessageWithRetryMock(...a),
}));

import { handleSingleMessage } from "../../src/bot/middleware/relay/singleMessageProcessor";
import {
  userProgressTrackers,
  SINGLE_MEDIA_BATCH_WINDOW_MS,
} from "../../src/bot/middleware/relay/userProgressTracker";

// ──────────────────────────────────────────────────────────────────────────
// Helpers
// ──────────────────────────────────────────────────────────────────────────

function makeUser(overrides: Partial<any> = {}) {
  return {
    id: 1,
    telegram_id: 111,
    alias: "tester",
    role_id: 1,
    is_whitelisted: false,
    reputation: 0,
    initial_media_count: 10, // already past initial quota by default
    is_approved: true,
    ...overrides,
  };
}

function makeCtx(user: any, overrides: Partial<any> = {}) {
  return {
    dbUser: user,
    chat: { id: 999 },
    api: {
      sendMessage: jest.fn().mockResolvedValue({ message_id: 7000 }),
      editMessageText: jest.fn().mockResolvedValue(undefined),
      deleteMessage: jest.fn().mockResolvedValue(undefined),
    },
    reply: jest.fn().mockResolvedValue(undefined),
    ...overrides,
  } as any;
}

function makeTextMessage(): any {
  return { message_id: 42, text: "hello world", chat: { id: 999 } };
}

function resetAll() {
  jest.clearAllMocks();
  // Restore default resolved values cleared by clearAllMocks.
  settingsManagerMock.getTopicsEnabled.mockReturnValue(false);
  settingsManagerMock.getPerceptualDedupeEnabled.mockReturnValue(false);
  settingsManagerMock.getInitialMediaRequirement.mockReturnValue(5);
  settingsManagerMock.getOrDefault.mockReturnValue(false);
  settingsManagerMock.shouldProtectContent.mockReturnValue(false);
  getQueueEnabledMock.mockReturnValue(true);

  storeMessageMock.mockResolvedValue({ id: 555, file_id: null });
  extractFileDataMock.mockReturnValue(undefined);
  resolveReplyChainMock.mockResolvedValue({
    replyToMessageId: undefined,
    repliedToAlias: undefined,
    quotedMessagePrefix: undefined,
  });
  updateUserQuotaMock.mockResolvedValue({
    shouldContinue: true,
    shouldSendApproval: false,
  });
  canSendTextMessageMock.mockReturnValue(true);
  checkUserMessagePermissionMock.mockResolvedValue(undefined);
  enqueueRelayJobMock.mockResolvedValue({
    success: true,
    jobId: "job-1",
    rateLimit: { allowed: true },
  });
  deleteMessageWithRetryMock.mockResolvedValue({ success: true, isPermanent: false });
  sendMessageRateLimitedMock.mockResolvedValue({ message_id: 5000 });
  getRecipientsForRelayMock.mockResolvedValue([]);
  relaySenderSingleMessageMock.mockResolvedValue({ message: null });
  relaySingleMessageToRecipientMock.mockResolvedValue({
    message: null,
    isDeactivated: false,
  });
}

// ──────────────────────────────────────────────────────────────────────────
// Tests
// ──────────────────────────────────────────────────────────────────────────

describe("handleSingleMessage — characterization", () => {
  beforeEach(() => {
    jest.useFakeTimers();
    resetAll();
  });
  afterEach(() => {
    for (const tracker of userProgressTrackers.values()) {
      clearTimeout(tracker.timeout);
    }
    userProgressTrackers.clear();
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  describe("media progress lifecycle", () => {
    it.each(["photo", "sticker"] as const)(
      "does not recreate a %s processing status after fast worker delivery",
      async (messageType) => {
        const ctx = makeCtx(makeUser());
        const msg = { message_id: 42, chat: { id: 999 } };
        await handleSingleMessage(ctx, msg as any, messageType);
        expect(enqueueRelayJobMock.mock.calls[0][0].progressMessageId).toBe(7000);
        expect(ctx.api.sendMessage).toHaveBeenCalledTimes(1);

        // Simulate the worker completing before the 3s debounce fires.
        await ctx.api.deleteMessage(ctx.chat.id, 7000);
        ctx.api.editMessageText.mockRejectedValue({
          description: "Bad Request: message to edit not found",
        });
        await jest.advanceTimersByTimeAsync(SINGLE_MEDIA_BATCH_WINDOW_MS);

        expect(ctx.api.editMessageText).toHaveBeenCalledWith(
          999, 7000, expect.stringContaining("PROCESSING")
        );
        expect(ctx.api.sendMessage).toHaveBeenCalledTimes(1);
        expect(userProgressTrackers.has(1)).toBe(false);
      }
    );

    it("tracks a replacement status for a new upload when the previous worker already deleted its status", async () => {
      const ctx = makeCtx(makeUser());
      ctx.api.sendMessage.mockResolvedValueOnce({ message_id: 7000 })
        .mockResolvedValueOnce({ message_id: 7001 });
      await handleSingleMessage(ctx, { message_id: 42 } as any, "photo");
      ctx.api.editMessageText.mockRejectedValueOnce({
        description: "Bad Request: message to edit not found",
      });

      await handleSingleMessage(ctx, { message_id: 43 } as any, "sticker");

      expect(enqueueRelayJobMock.mock.calls.map(([data]) => data.progressMessageId))
        .toEqual([7000, 7001]);
      expect(userProgressTrackers.get(1)?.progressMessageId).toBe(7001);
      expect(userProgressTrackers.get(1)?.jobIds).toEqual(["job-1"]);

      await jest.advanceTimersByTimeAsync(SINGLE_MEDIA_BATCH_WINDOW_MS);
      expect(ctx.api.editMessageText).toHaveBeenLastCalledWith(
        999, 7001, expect.stringContaining("PROCESSING")
      );
      expect(ctx.api.sendMessage).toHaveBeenCalledTimes(2);
    });

    it("cleans up the status when direct relay finishes", async () => {
      getQueueEnabledMock.mockReturnValue(false);
      const ctx = makeCtx(makeUser());
      await handleSingleMessage(ctx, { message_id: 42 } as any, "photo");

      expect(relaySenderSingleMessageMock).toHaveBeenCalled();
      expect(deleteMessageWithRetryMock).toHaveBeenCalledWith(ctx.api, 999, 7000);
      expect(userProgressTrackers.has(1)).toBe(false);
      await jest.advanceTimersByTimeAsync(SINGLE_MEDIA_BATCH_WINDOW_MS);
      expect(ctx.api.sendMessage).toHaveBeenCalledTimes(1);
    });

    it("cleans up the status when the queue refuses a media upload", async () => {
      enqueueRelayJobMock.mockResolvedValue({
        success: false,
        rateLimit: { allowed: false, reason: "Too many jobs" },
      });
      const ctx = makeCtx(makeUser());
      await handleSingleMessage(ctx, { message_id: 42 } as any, "sticker");

      expect(deleteMessageWithRetryMock).toHaveBeenCalledWith(ctx.api, 999, 7000);
      expect(userProgressTrackers.has(1)).toBe(false);
      await jest.advanceTimersByTimeAsync(SINGLE_MEDIA_BATCH_WINDOW_MS);
      expect(ctx.api.editMessageText).not.toHaveBeenCalled();
    });
  });

  describe("happy path (queue enabled): valid text message", () => {
    it("stores the message, then enqueues a relay job with sender identity + dedup key, and does NOT fall through to direct relay", async () => {
      const user = makeUser();
      const ctx = makeCtx(user);
      const msg = makeTextMessage();

      await handleSingleMessage(ctx, msg, "text" as any);

      // Seam 3: message persisted before any relay.
      expect(storeMessageMock).toHaveBeenCalledTimes(1);
      expect(storeMessageMock).toHaveBeenCalledWith(
        user.id,
        msg.message_id,
        "text",
        "hello world", // caption derived from text
        undefined,
        undefined, // replyToMessageId
        undefined, // repliedToAlias
        undefined, // fileData
        null // lobbyTopicId
      );

      // Seam 6: original message deleted early.
      expect(deleteMessageWithRetryMock).toHaveBeenCalledWith(
        ctx.api,
        ctx.chat.id,
        msg.message_id
      );

      // Seam 10: relay job enqueued with expected core args.
      expect(enqueueRelayJobMock).toHaveBeenCalledTimes(1);
      const job = enqueueRelayJobMock.mock.calls[0][0];
      expect(job).toMatchObject({
        userId: user.id,
        chatId: ctx.chat.id,
        dbMessageId: 555,
        messageType: "text",
        caption: "hello world",
        senderAlias: "tester",
        senderRoleId: user.role_id,
        senderReputation: user.reputation,
        dedupKey: "dedup:test:123",
      });

      // Queue path RETURNS before direct relay — these are the proof points.
      expect(getRecipientsForRelayMock).not.toHaveBeenCalled();
      expect(relaySingleMessageToRecipientMock).not.toHaveBeenCalled();
      expect(addMappingsToCacheBatchMock).not.toHaveBeenCalled();
    });

    it("sends a text confirmation ('✓') to the sender's chat", async () => {
      const user = makeUser();
      const ctx = makeCtx(user);

      await handleSingleMessage(ctx, makeTextMessage(), "text" as any);

      // Seam 7 (text confirmation echo).
      expect(ctx.api.sendMessage).toHaveBeenCalledWith(ctx.chat.id, "✓");
    });
  });

  describe("duplicate-detected → NOT enqueued/relayed (early return)", () => {
    it("when topics are enabled and the message targets a CLOSED topic, replies and returns before storeMessage", async () => {
      // This is the cleanest deterministic early-return guard the function owns.
      settingsManagerMock.getTopicsEnabled.mockReturnValue(true);
      const topicService = require("../../src/bot/services/topicService");
      topicService.getTopicByThreadId.mockResolvedValue({
        id: 9,
        is_closed: true,
      });

      const user = makeUser();
      const ctx = makeCtx(user);
      const msg = { message_id: 42, text: "hi", message_thread_id: 1234 };

      await handleSingleMessage(ctx, msg as any, "text" as any);

      expect(ctx.reply).toHaveBeenCalledWith(
        "This topic is currently closed.",
        { message_thread_id: 1234 }
      );
      // Early return: nothing downstream runs.
      expect(storeMessageMock).not.toHaveBeenCalled();
      expect(enqueueRelayJobMock).not.toHaveBeenCalled();
    });

    it("when enqueueRelayJob reports a NOT-allowed rate limit (dedupe/backpressure), warns the sender and does NOT fall through to direct relay", async () => {
      enqueueRelayJobMock.mockResolvedValue({
        success: false,
        rateLimit: { allowed: false, reason: "duplicate / too fast" },
      });

      const user = makeUser();
      const ctx = makeCtx(user);

      await handleSingleMessage(ctx, makeTextMessage(), "text" as any);

      expect(enqueueRelayJobMock).toHaveBeenCalledTimes(1);
      // Observable: a "Slow Down" warning, then early return.
      const warnings = sendMessageRateLimitedMock.mock.calls.map((c) => c[2]);
      expect(warnings.some((w: string) => /Slow Down/.test(w))).toBe(true);
      // Did NOT fall through to direct relay.
      expect(getRecipientsForRelayMock).not.toHaveBeenCalled();
      expect(relaySingleMessageToRecipientMock).not.toHaveBeenCalled();
    });
  });

  describe("quota / onboarding branch", () => {
    it("when updateUserQuota returns a rejectionReason (invalid initial media type), sends that reason and returns without enqueueing", async () => {
      updateUserQuotaMock.mockResolvedValue({
        shouldContinue: false,
        shouldSendApproval: false,
        rejectionReason: "⚠️ Invalid Media Type",
      });

      const user = makeUser({ initial_media_count: 0 });
      const ctx = makeCtx(user);
      const msg = { message_id: 42, chat: { id: 999 } };

      await handleSingleMessage(ctx, msg as any, "document" as any);

      // The rejection reason is surfaced to the user.
      const sent = sendMessageRateLimitedMock.mock.calls.map((c) => c[2]);
      expect(sent).toContain("⚠️ Invalid Media Type");
      // No relay.
      expect(enqueueRelayJobMock).not.toHaveBeenCalled();
      expect(getRecipientsForRelayMock).not.toHaveBeenCalled();
    });

    it("when quota completes onboarding (shouldSendApproval), confirms invite + sends approval request and returns without relaying", async () => {
      updateUserQuotaMock.mockResolvedValue({
        shouldContinue: false,
        shouldSendApproval: true,
        allInitialMediaIds: [1, 2, 3, 4, 5],
      });

      const user = makeUser({ initial_media_count: 4 });
      const ctx = makeCtx(user);
      const msg = { message_id: 42, chat: { id: 999 } };

      await handleSingleMessage(ctx, msg as any, "photo" as any);

      expect(confirmInviteReservationMock).toHaveBeenCalledWith(user.id);
      expect(sendApprovalRequestMock).toHaveBeenCalledWith(
        ctx,
        user,
        [1, 2, 3, 4, 5]
      );
      expect(enqueueRelayJobMock).not.toHaveBeenCalled();
    });
  });

  describe("permission guard branch", () => {
    it("when checkUserMessagePermission returns a PermissionError (e.g. muted/awaiting approval), sends that message and returns without relaying", async () => {
      checkUserMessagePermissionMock.mockResolvedValue({
        message: "🔇 You Are Muted",
      });

      const user = makeUser();
      const ctx = makeCtx(user);

      await handleSingleMessage(ctx, makeTextMessage(), "text" as any);

      const sent = sendMessageRateLimitedMock.mock.calls.map((c) => c[2]);
      expect(sent).toContain("🔇 You Are Muted");
      // Permission gate sits before the relay enqueue.
      expect(enqueueRelayJobMock).not.toHaveBeenCalled();
      expect(getRecipientsForRelayMock).not.toHaveBeenCalled();
    });
  });

  describe("legacy direct-relay path (queue disabled)", () => {
    it("relays sender-first and to each recipient, then batches mappings to cache + persistence", async () => {
      getQueueEnabledMock.mockReturnValue(false);
      getRecipientsForRelayMock.mockResolvedValue([
        { id: 2, telegram_id: 222, alias: "bob", role_id: 1, is_whitelisted: false },
      ]);
      relaySenderSingleMessageMock.mockResolvedValue({
        message: { message_id: 8001 },
      });
      relaySingleMessageToRecipientMock.mockResolvedValue({
        message: { message_id: 8002 },
        isDeactivated: false,
      });

      const user = makeUser();
      const ctx = makeCtx(user);

      await handleSingleMessage(ctx, makeTextMessage(), "text" as any);

      // No queue enqueue in legacy mode.
      expect(enqueueRelayJobMock).not.toHaveBeenCalled();

      // Sender-first relay happened.
      expect(relaySenderSingleMessageMock).toHaveBeenCalledTimes(1);
      // Sender mapping persisted (sender got message_id 8001).
      expect(storeMessageMappingMock).toHaveBeenCalledWith(
        user.telegram_id,
        8001,
        555,
        user.id,
        undefined
      );

      // Recipient relay happened.
      expect(relaySingleMessageToRecipientMock).toHaveBeenCalledTimes(1);

      // Mappings batched to cache + persistence queue.
      expect(addMappingsToCacheBatchMock).toHaveBeenCalledTimes(1);
      expect(addMappingsToCacheBatchMock.mock.calls[0][0]).toEqual([
        {
          recipientTelegramId: 222,
          relayedMessageId: 8002,
          originalMessageDbId: 555,
        },
      ]);
      expect(enqueueMessageMappingPersistJobMock).toHaveBeenCalledTimes(1);
    });
  });

  describe("outer error handling", () => {
    it("when storeMessage throws, notifies the user with 'Message Relay Failed' and swallows the error", async () => {
      storeMessageMock.mockRejectedValue(new Error("db down"));

      const user = makeUser();
      const ctx = makeCtx(user);

      await expect(
        handleSingleMessage(ctx, makeTextMessage(), "text" as any)
      ).resolves.toBeUndefined();

      const sent = sendMessageRateLimitedMock.mock.calls.map((c) => c[2]);
      expect(sent.some((w: string) => /Message Relay Failed/.test(w))).toBe(true);
    });
  });

  // ── Seams added under TEST-FIRST rule (not previously exercised) ───────────

  describe("perceptual dedupe enqueue (seam 4, best-effort)", () => {
    it("for a hashable media file, marks phash 'pending' and enqueues a perceptual-hash job (never throwing)", async () => {
      settingsManagerMock.getPerceptualDedupeEnabled.mockReturnValue(true);
      settingsManagerMock.getPerceptualDedupeMaxFileMb.mockReturnValue(50);
      storeMessageMock.mockResolvedValue({ id: 555, file_id: "filedb-1" });
      extractFileDataMock.mockReturnValue({
        file_id: "tg-file-1",
        file_unique_id: "uniq-1",
        file_size: 1234,
      });

      const user = makeUser();
      const ctx = makeCtx(user);
      const msg = { message_id: 42, chat: { id: 999 } };

      await handleSingleMessage(ctx, msg as any, "photo" as any);

      expect(markFilePhashStatusMock).toHaveBeenCalledWith("filedb-1", "pending");
      expect(enqueuePerceptualHashJobMock).toHaveBeenCalledTimes(1);
      expect(enqueuePerceptualHashJobMock.mock.calls[0][0]).toMatchObject({
        fileId: "filedb-1",
        telegramFileId: "tg-file-1",
        fileSizeBytes: 1234,
        mediaType: "photo",
      });
    });

    it("for a non-hashable (document) file, marks phash 'skipped' and does NOT enqueue a hash job", async () => {
      settingsManagerMock.getPerceptualDedupeEnabled.mockReturnValue(true);
      storeMessageMock.mockResolvedValue({ id: 555, file_id: "filedb-2" });
      extractFileDataMock.mockReturnValue({
        file_id: "tg-file-2",
        file_unique_id: "uniq-2",
        file_size: 1234,
      });

      const user = makeUser();
      const ctx = makeCtx(user);
      const msg = { message_id: 42, chat: { id: 999 } };

      await handleSingleMessage(ctx, msg as any, "document" as any);

      expect(markFilePhashStatusMock).toHaveBeenCalledWith("filedb-2", "skipped");
      expect(enqueuePerceptualHashJobMock).not.toHaveBeenCalled();
    });
  });

  describe("topic resync self-healing (legacy relay)", () => {
    it("when SENDER relay reports isThreadNotFound, recreates the topic and retries once with the new thread id", async () => {
      getQueueEnabledMock.mockReturnValue(false);
      settingsManagerMock.getTopicsEnabled.mockReturnValue(true);

      const topicService = require("../../src/bot/services/topicService");
      // Sender targets a known, open topic (id 9 → lobbyTopicId set).
      topicService.getTopicByThreadId.mockResolvedValue({
        id: 9,
        is_closed: false,
      });
      topicService.ensureThreadIdForRecipient.mockResolvedValue(700);
      topicService.getTopicById.mockResolvedValue({ id: 9, name: "Random" });
      topicService.createTopicInUserChat.mockResolvedValue(701);
      getRecipientsForRelayMock.mockResolvedValue([]);

      // First sender relay → thread-not-found; retry → success.
      relaySenderSingleMessageMock
        .mockResolvedValueOnce({ message: null, isThreadNotFound: true })
        .mockResolvedValueOnce({ message: { message_id: 8500 } });

      const user = makeUser();
      const ctx = makeCtx(user);
      const msg = { message_id: 42, text: "hi", message_thread_id: 1234, chat: { id: 999 } };

      await handleSingleMessage(ctx, msg as any, "text" as any);

      // Self-healing path: delete stale mapping, recreate topic.
      expect(topicService.deleteThreadMapping).toHaveBeenCalledWith(user.id, 9);
      expect(topicService.createTopicInUserChat).toHaveBeenCalled();
      // Retried exactly once with new thread id.
      expect(relaySenderSingleMessageMock).toHaveBeenCalledTimes(2);
      expect(relaySenderSingleMessageMock.mock.calls[1][0]).toMatchObject({
        messageThreadId: 701,
      });
      // Retry succeeded → sender mapping stored.
      expect(storeMessageMappingMock).toHaveBeenCalledWith(
        user.telegram_id,
        8500,
        555,
        user.id,
        undefined
      );
    });

    it("when a RECIPIENT relay reports isThreadNotFound, recreates the topic and retries once with the new thread id", async () => {
      getQueueEnabledMock.mockReturnValue(false);
      settingsManagerMock.getTopicsEnabled.mockReturnValue(true);

      const topicService = require("../../src/bot/services/topicService");
      topicService.getTopicByThreadId.mockResolvedValue({
        id: 9,
        is_closed: false,
      });
      topicService.ensureThreadIdForRecipient.mockResolvedValue(700);
      // Recipient has a thread mapping (id 800) so the resync guard arms.
      topicService.getThreadIdsForRecipients.mockResolvedValue(
        new Map([[2, 800]])
      );
      topicService.getTopicById.mockResolvedValue({ id: 9, name: "Random" });
      topicService.createTopicInUserChat.mockResolvedValue(802);
      getRecipientsForRelayMock.mockResolvedValue([
        { id: 2, telegram_id: 222, alias: "bob", role_id: 1, is_whitelisted: false },
      ]);

      // Sender relay fine; recipient first → thread-not-found, retry → success.
      relaySenderSingleMessageMock.mockResolvedValue({ message: { message_id: 8001 } });
      relaySingleMessageToRecipientMock
        .mockResolvedValueOnce({ message: null, isDeactivated: false, isThreadNotFound: true })
        .mockResolvedValueOnce({ message: { message_id: 8002 }, isDeactivated: false });

      const user = makeUser();
      const ctx = makeCtx(user);
      const msg = { message_id: 42, text: "hi", message_thread_id: 1234, chat: { id: 999 } };

      await handleSingleMessage(ctx, msg as any, "text" as any);

      // Self-healing for the recipient.
      expect(topicService.deleteThreadMapping).toHaveBeenCalledWith(2, 9);
      expect(relaySingleMessageToRecipientMock).toHaveBeenCalledTimes(2);
      expect(relaySingleMessageToRecipientMock.mock.calls[1][0]).toMatchObject({
        messageThreadId: 802,
      });
      // Retried mapping is the one batched to cache.
      expect(addMappingsToCacheBatchMock.mock.calls[0][0]).toEqual([
        {
          recipientTelegramId: 222,
          relayedMessageId: 8002,
          originalMessageDbId: 555,
        },
      ]);
    });
  });
});
