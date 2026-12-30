// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Repro test: `/ban <alias>` (no reason) replies with "❌ An error occurred."
 * while `/ban <alias> <reason>` works.
 *
 * This test runs the handler in pure-logic mode with all side-effects mocked
 * to succeed. If both paths return the success reply identically, the bug is
 * NOT in the handler's pure logic — it must be in a real service call we
 * mocked away. We then narrow it by un-mocking suspects.
 *
 * Strategy:
 *   1. Hook Composer.prototype.command to capture the callback.
 *   2. Mock every external dep to a no-op success.
 *   3. Track which mock was last called, so that if `await` throws we can
 *      identify which one.
 */

import { jest } from "@jest/globals";

// ── Per-mock probe ─────────────────────────────────────────────────────────
const callOrder: string[] = [];
function probe<T extends (...args: any[]) => any>(name: string, impl: T): T {
  return ((...args: any[]) => {
    callOrder.push(name);
    return impl(...args);
  }) as unknown as T;
}

// ── Mocks ──────────────────────────────────────────────────────────────────

jest.mock("../../src/bot/services/user", () => ({
  getUserByAlias: probe("getUserByAlias", async (alias: string) => {
    if (alias === "Foo") {
      return {
        id: 42,
        telegram_id: 1234,
        alias: "Foo",
        role_id: 1,
        role: "user",
        is_banned: false,
        is_whitelisted: false,
        reputation: 0,
      };
    }
    return null;
  }),
  unbanUser: probe("unbanUser", async () => undefined),
  findSimilarAliases: probe("findSimilarAliases", async () => []),
  getUserByTelegramId: probe("getUserByTelegramId", async () => null),
  getUserByUsername: probe("getUserByUsername", async () => null),
}));

jest.mock("../../src/bot/services/moderationService", () => ({
  executeBan: probe("executeBan", async (userId: number) => ({
    id: 99,
    user_id: userId,
    reason: "x",
  })),
}));

jest.mock("../../src/bot/services/evidenceService", () => ({
  captureEvidence: probe("captureEvidence", async () => undefined),
}));

jest.mock("../../src/bot/services/moderationNotificationService", () => ({
  sendBanNotification: probe("sendBanNotification", async () => undefined),
  sendBanLobbyNotification: probe("sendBanLobbyNotification", async () => undefined),
}));

jest.mock("../../src/bot/services/userArchiveService", () => ({
  createPrebanArchive: probe("createPrebanArchive", async () => 1),
  findActivePreban: probe("findActivePreban", async () => null),
  markArchiveAsRestored: probe("markArchiveAsRestored", async () => undefined),
}));

jest.mock("../../src/bot/services/topicService", () => ({
  syncTopicsIfEnabled: probe("syncTopicsIfEnabled", async () => undefined),
}));

jest.mock("../../src/bot/services/roleService", () => ({
  canModerate: () => true,
  hasPermission: () => true,
  hasAnyPermission: () => true,
  roleCache: { getById: () => null },
}));

jest.mock("../../src/utils/auditLog", () => ({
  auditModAction: probe("auditModAction", async () => undefined),
  logCriticalError: probe("logCriticalError", async () => undefined),
}));

jest.mock("../../src/utils/logger", () => ({
  logModAction: jest.fn(),
  logger: {
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
  },
}));

// shared.ts also pulls in user/db modules; mock the relevant exports.
jest.mock("../../src/bot/handlers/moderation/shared", () => ({
  isMod: () => true,
  extractAliasAndArgs: probe("extractAliasAndArgs", async (parts: string[]) => {
    for (let i = parts.length; i >= 1; i--) {
      const potentialAlias = parts.slice(0, i).join(" ");
      if (potentialAlias === "Foo") {
        return { alias: "Foo", remainingArgs: parts.slice(i) };
      }
    }
    return { alias: null, remainingArgs: [], searchedAlias: parts.join(" ") };
  }),
  getAliasFromReply: probe("getAliasFromReply", async () => ({ alias: null })),
  sendLobbyNotification: probe("sendLobbyNotification", async () => undefined),
  isAdmin: () => true,
  isOwner: () => false,
}));

jest.mock("../../src/utils/telegram", () => ({
  escapeHtml: (s: string) => s,
}));

// ── Capture the registered callback via a Composer shim ────────────────────
let banCallback: ((ctx: any) => Promise<void>) | null = null;
let unbanCallback: ((ctx: any) => Promise<void>) | null = null;

jest.mock("grammy", () => {
  return {
    Composer: class {
      command(name: string, fn: (ctx: any) => Promise<void>) {
        if (name === "ban") banCallback = fn;
        if (name === "unban") unbanCallback = fn;
      }
    },
    InlineKeyboard: class {},
  };
});

function makeCtx(text: string) {
  const replies: Array<{ text: string; opts?: any }> = [];
  return {
    dbUser: {
      id: 7,
      telegram_id: 9999,
      alias: "ModAlice",
      role: "admin",
      role_id: 100,
      reputation: 0,
    },
    message: { text, message_id: 1, chat: { id: 9999 } },
    chat: { id: 9999, type: "private" },
    from: { id: 9999 },
    api: {} as any,
    reply: async (text: string, opts?: any) => {
      replies.push({ text, opts });
    },
    _replies: replies,
  };
}

describe("banCommand — `/ban <alias>` (no reason) repro", () => {
  beforeAll(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    require("../../src/bot/handlers/moderation/userModeration/banCommand");
  });

  beforeEach(() => {
    callOrder.length = 0;
  });

  it("registers ban + unban callbacks", () => {
    expect(banCallback).toBeTruthy();
    expect(unbanCallback).toBeTruthy();
  });

  it("`/ban Foo bar` (with reason) — control: succeeds", async () => {
    const ctx = makeCtx("/ban Foo bar");
    await banCallback!(ctx);
    // eslint-disable-next-line no-console
    console.log("[CONTROL with reason] callOrder:", callOrder);
    // eslint-disable-next-line no-console
    console.log("[CONTROL with reason] replies:", ctx._replies.map((r) => r.text));
    const last = ctx._replies[ctx._replies.length - 1];
    expect(last?.text).toMatch(/has been banned/);
  });

  it("`/ban Foo` (no reason) — repro: should also succeed in pure logic", async () => {
    const ctx = makeCtx("/ban Foo");
    await banCallback!(ctx);
    // eslint-disable-next-line no-console
    console.log("[REPRO no reason] callOrder:", callOrder);
    // eslint-disable-next-line no-console
    console.log("[REPRO no reason] replies:", ctx._replies.map((r) => r.text));
    const last = ctx._replies[ctx._replies.length - 1];
    // If this fails with "❌ An error occurred." the bug is reproducible at
    // the handler-logic level. If it passes, the bug is in a service we
    // mocked — and `callOrder` in the failing path tells us where to look.
    expect(last?.text).toMatch(/has been banned/);
  });
});
