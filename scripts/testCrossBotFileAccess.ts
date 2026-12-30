// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * Test Script: Cross-Bot File Access on Self-Hosted Bot API
 *
 * Flow:
 *   1. Clears pending updates on Bot A
 *   2. Prompts you to send a photo to Bot A
 *   3. Bot A polls for the incoming photo and grabs the file_id
 *   4. Bot B tries to send that photo back to you using the file_id
 *
 * Usage:
 *   Set BOT_A_TOKEN, BOT_B_TOKEN, TEST_CHAT_ID, and BOT_API_URL in the environment.
 *   npx ts-node scripts/testCrossBotFileAccess.ts
 */

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing environment variable: ${name}`);
  }
  return value;
}

const BOT_A_TOKEN = requiredEnv("BOT_A_TOKEN");
const BOT_B_TOKEN = requiredEnv("BOT_B_TOKEN");
const TEST_CHAT_ID = requiredEnv("TEST_CHAT_ID");
const BOT_API_URL = requiredEnv("BOT_API_URL");

const POLL_TIMEOUT = 60; // seconds to wait for your photo

interface TelegramResponse<T = any> {
  ok: boolean;
  result?: T;
  description?: string;
  error_code?: number;
}

async function apiCall<T = any>(
  token: string,
  method: string,
  body?: Record<string, any>,
): Promise<TelegramResponse<T>> {
  const url = `${BOT_API_URL}/bot${token}/${method}`;
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  return res.json() as Promise<TelegramResponse<T>>;
}

// ─── Helpers ───

const PASS = "\x1b[32m✓ PASS\x1b[0m";
const FAIL = "\x1b[31m✗ FAIL\x1b[0m";
const INFO = "\x1b[36mℹ INFO\x1b[0m";
const WAIT = "\x1b[33m⏳ WAIT\x1b[0m";

let passed = 0;
let failed = 0;

function report(label: string, success: boolean, detail?: string) {
  if (success) {
    passed++;
    console.log(`  ${PASS}  ${label}${detail ? ` — ${detail}` : ""}`);
  } else {
    failed++;
    console.log(`  ${FAIL}  ${label}${detail ? ` — ${detail}` : ""}`);
  }
}

// ─── Main ───

async function run() {
  console.log("");
  console.log("╔══════════════════════════════════════════════════════════╗");
  console.log("║   Cross-Bot File Access Test (Self-Hosted Bot API)      ║");
  console.log("╚══════════════════════════════════════════════════════════╝");
  console.log("");
  console.log(`  Bot API URL:  ${BOT_API_URL}`);
  console.log(`  Test Chat:    ${TEST_CHAT_ID}`);
  console.log("");

  // 1. Verify both bots are reachable
  console.log("─── Step 1: Verify bot connectivity ───");

  const botAInfo = await apiCall(BOT_A_TOKEN, "getMe");
  const botBInfo = await apiCall(BOT_B_TOKEN, "getMe");

  if (!botAInfo.ok) {
    console.error(
      `  ${FAIL}  Bot A is not reachable: ${botAInfo.description}`,
    );
    process.exit(1);
  }
  if (!botBInfo.ok) {
    console.error(
      `  ${FAIL}  Bot B is not reachable: ${botBInfo.description}`,
    );
    process.exit(1);
  }

  const botAName = (botAInfo.result as any).username;
  const botBName = (botBInfo.result as any).username;
  console.log(`  ${INFO}  Bot A: @${botAName}`);
  console.log(`  ${INFO}  Bot B: @${botBName}`);
  console.log("");

  // 2. Clear any pending updates on Bot A so we only get fresh ones
  console.log("─── Step 2: Clear pending updates on Bot A ───");

  // getUpdates with offset=-1 to mark all previous updates as read
  const clearRes = await apiCall(BOT_A_TOKEN, "getUpdates", {
    offset: -1,
    limit: 1,
    timeout: 0,
  });
  if (clearRes.ok && clearRes.result && (clearRes.result as any[]).length > 0) {
    const lastUpdateId = (clearRes.result as any[])[0].update_id;
    await apiCall(BOT_A_TOKEN, "getUpdates", {
      offset: lastUpdateId + 1,
      limit: 1,
      timeout: 0,
    });
  }
  console.log(`  ${INFO}  Cleared old updates`);
  console.log("");

  // 3. Wait for user to send a photo to Bot A
  console.log("─── Step 3: Waiting for you to send a photo to Bot A ───");
  console.log(`  ${WAIT}  Send a photo to @${botAName} now...`);
  console.log(`  ${INFO}  (timeout: ${POLL_TIMEOUT}s)`);
  console.log("");

  let fileIdFromBotA: string | null = null;
  let fileUniqueId: string | null = null;

  const startTime = Date.now();
  let offset = 0;

  while (Date.now() - startTime < POLL_TIMEOUT * 1000) {
    const updates = await apiCall(BOT_A_TOKEN, "getUpdates", {
      offset,
      limit: 10,
      timeout: 5, // long-poll 5s per request
      allowed_updates: ["message"],
    });

    if (!updates.ok || !updates.result) continue;

    for (const update of updates.result as any[]) {
      offset = update.update_id + 1;
      const msg = update.message;

      if (!msg) continue;
      if (String(msg.chat.id) !== TEST_CHAT_ID) continue;

      if (msg.photo && msg.photo.length > 0) {
        const largest = msg.photo[msg.photo.length - 1];
        fileIdFromBotA = largest.file_id;
        fileUniqueId = largest.file_unique_id;
        console.log(`  ${PASS}  Photo received from chat ${msg.chat.id}`);
        console.log(
          `  ${INFO}  file_id:        ${fileIdFromBotA!.substring(0, 40)}...`,
        );
        console.log(`  ${INFO}  file_unique_id: ${fileUniqueId}`);
        break;
      }
    }

    if (fileIdFromBotA) break;
  }

  if (!fileIdFromBotA) {
    console.error(
      `  ${FAIL}  No photo received within ${POLL_TIMEOUT}s. Aborting.`,
    );
    process.exit(1);
  }
  console.log("");

  // 4. Bot B tries to send that photo back to you
  console.log("─── Step 4: Bot B sends the photo back using Bot A's file_id ───");

  // 4a. getFile
  const botBGetFile = await apiCall(BOT_B_TOKEN, "getFile", {
    file_id: fileIdFromBotA,
  });
  report(
    "Bot B getFile(botA_file_id)",
    botBGetFile.ok,
    botBGetFile.ok
      ? "file_id accepted"
      : `rejected — ${botBGetFile.description}`,
  );

  // 4b. sendPhoto
  const botBSendPhoto = await apiCall(BOT_B_TOKEN, "sendPhoto", {
    chat_id: TEST_CHAT_ID,
    photo: fileIdFromBotA,
    caption: `[Cross-bot test] Bot B (@${botBName}) re-sending Bot A's file_id`,
  });
  report(
    "Bot B sendPhoto(botA_file_id)",
    botBSendPhoto.ok,
    botBSendPhoto.ok
      ? `sent as msg ${(botBSendPhoto.result as any).message_id}`
      : `failed — ${botBSendPhoto.description}`,
  );

  console.log("");

  // ─── Summary ───
  console.log("══════════════════════════════════════════════════════════");
  console.log(`  Results: ${passed} passed, ${failed} failed`);
  console.log("");

  if (failed === 0) {
    console.log(
      "  \x1b[32mAll tests passed — cross-bot file access works!\x1b[0m",
    );
    console.log(
      "  Bots on the same self-hosted Bot API CAN share file_ids.",
    );
  } else {
    console.log(
      "  \x1b[33mSome tests failed — cross-bot file access is restricted.\x1b[0m",
    );
    console.log(
      "  file_ids are scoped per-bot even on self-hosted Bot API.",
    );
  }
  console.log("══════════════════════════════════════════════════════════");
  console.log("");

  process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
  console.error("Unexpected error:", err);
  process.exit(1);
});
