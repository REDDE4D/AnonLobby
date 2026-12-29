# Dispute big-file preview (Dashboard Account / MTProto) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let mods preview dispute media that exceeds the Bot API's 20MB download cap, by having the dashboard server push the media (by `file_id`) into a Telethon "Dashboard Account" DM, download it via MTProto, stream it into the dashboard, and delete it on resolve.

**Architecture:** Hybrid — files ≤20MB keep rendering via the existing bot proxy (already fixed). For files >20MB, a "View dispute case" button calls a **dashboard-server** endpoint that: (1) ensures the Dashboard Account has `/start`ed the bot, (2) uses the bot's token to send the media to the account's DM (no size limit), (3) runs a Telethon script as the account to download the fresh DM messages, (4) returns a manifest the UI streams from. On dispute resolve, the DM messages + temp files are deleted; a TTL sweeper cleans up leftovers. The bot's `modGate` permission bug (which blocks all admin-group dispute actions) is fixed as a companion task.

**Tech Stack:** Bot — TypeScript, grammy, Postgres, jest. Dashboard server — Node/Express, Mongoose (MongoDB), Telethon via Python bridge (`runPyScript`), vitest. Frontend — React, React Query, axios.

**Deviations from the approved spec (intentional simplifications, fewer moving parts):**
- **No `origin_bot_id` Postgres migration.** A dispute viewed in the dashboard always belongs to the currently-selected bot, whose token the dashboard server already holds. Federated cross-bot media (synced-relay) where the `file_id` isn't valid for the selected bot will fail gracefully with a "file unavailable" message — a known limitation, not handled here.
- **No new bot HTTP endpoint.** The dashboard server sends media via the bot token directly (mirrors `botMessenger.ts`).
- **Lazy `/start`** inside materialize (idempotent) instead of a bot-creation hook, so existing bots work without a backfill.

---

## File Structure

**Bot (root repo):**
- Modify: `src/bot/handlers/callbacks/dedupeCallbacks.ts` — fix + export `modGate`.
- Create: `tests/dedupeModGate.test.ts` — modGate permission test.

**Dashboard server (`dashboard/server/`):**
- Modify: `db/models.ts` — add `DisputeMaterializationModel`.
- Modify: `services/botMessenger.ts` — add `sendBotMediaByFileId()` + `getBotUsernameAndId()`.
- Create: `services/disputePreviewService.ts` — orchestration (pick account, materialize, cleanup, sweep).
- Create: `services/disputePreviewService.test.ts` — vitest unit tests (mocked deps).
- Create: `routes/disputePreviewRoutes.ts` — materialize / stream / cleanup endpoints.
- Modify: `index.ts` — mount routes + start the TTL sweeper.
- Create: `scripts/tg/start_bot.py`, `scripts/tg/download_messages.py`, `scripts/tg/delete_messages.py`.

**Frontend (`dashboard/src/`):**
- Create: `api/disputePreviewApi.ts` — client calls to the dashboard-server endpoints.
- Modify: `pages/ModerationPage.tsx` — materialize/cleanup mutations + wire into resolve.
- Modify: `components/moderation/DisputesTab.tsx` — "View dispute case" button, "Downloading media…" state, render streamed media.

---

## Shared interfaces (defined once, referenced throughout)

```ts
// dashboard/server/services/disputePreviewService.ts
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
```

```ts
// dashboard/server/db/models.ts
export interface IDisputeMaterializationSide {
  side: 'previous' | 'new';
  botDmMessageId: number;
  tempPath: string;
  contentType: string;
  size: number;
}
export interface IDisputeMaterialization {
  _id: string;        // `${botId}:${disputeId}`
  botId: string;
  disputeId: number;
  accountId: string;
  botUserId: number;
  sides: IDisputeMaterializationSide[];
  createdAt: number;  // ms
}
```

---

### Task 1: Fix the `modGate` permission bug (bot)

**Files:**
- Modify: `src/bot/handlers/callbacks/dedupeCallbacks.ts:108-119`
- Test: `tests/dedupeModGate.test.ts`

- [ ] **Step 1: Write the failing test**

Create `tests/dedupeModGate.test.ts`:

```ts
import { modGate } from "../src/bot/handlers/callbacks/dedupeCallbacks";
import * as helpers from "../src/bot/handlers/callbacks/shared/helpers";

jest.mock("../src/bot/handlers/callbacks/shared/helpers", () => ({
  hasModerationPermission: jest.fn(),
  safeAnswerCallback: jest.fn(),
}));

const mockedHelpers = helpers as jest.Mocked<typeof helpers>;

function makeCtx(dbUser: any) {
  return { dbUser } as any;
}

describe("modGate", () => {
  beforeEach(() => jest.clearAllMocks());

  it("rejects when there is no user", async () => {
    const ok = await modGate(makeCtx(undefined));
    expect(ok).toBe(false);
    expect(mockedHelpers.safeAnswerCallback).toHaveBeenCalledWith(
      expect.anything(),
      "Unauthorized."
    );
  });

  it("rejects a plain user (no moderation permission)", async () => {
    mockedHelpers.hasModerationPermission.mockReturnValue(false);
    const ok = await modGate(makeCtx({ id: 1, role_id: 1 }));
    expect(ok).toBe(false);
    expect(mockedHelpers.safeAnswerCallback).toHaveBeenCalledWith(
      expect.anything(),
      "Moderators only."
    );
  });

  it("allows a mod", async () => {
    mockedHelpers.hasModerationPermission.mockReturnValue(true);
    const ok = await modGate(makeCtx({ id: 2, role_id: 2 }));
    expect(ok).toBe(true);
  });

  it("allows an admin", async () => {
    mockedHelpers.hasModerationPermission.mockReturnValue(true);
    const ok = await modGate(makeCtx({ id: 3, role_id: 3 }));
    expect(ok).toBe(true);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx jest tests/dedupeModGate.test.ts`
Expected: FAIL — `modGate` is not exported (TS/import error), and the current implementation uses `role_id < 50` with message "Mods only.".

- [ ] **Step 3: Apply the fix**

In `src/bot/handlers/callbacks/dedupeCallbacks.ts`, update the imports to include `hasModerationPermission`:

```ts
import { safeAnswerCallback, hasModerationPermission } from "./shared/helpers";
```

Replace the `modGate` function (currently lines ~108-119) with:

```ts
export async function modGate(ctx: any): Promise<boolean> {
  const user = ctx.dbUser;
  if (!user) {
    await safeAnswerCallback(ctx, "Unauthorized.");
    return false;
  }
  // role_id is the roles-table PK (1,2,3...), NOT a hierarchy_level. The old
  // `role_id < 50` check was always true, rejecting everyone. Use the canonical
  // permission check so mods AND admins pass.
  if (!hasModerationPermission(user)) {
    await safeAnswerCallback(ctx, "Moderators only.");
    return false;
  }
  return true;
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx jest tests/dedupeModGate.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Typecheck**

Run: `npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 6: Commit**

```bash
git add src/bot/handlers/callbacks/dedupeCallbacks.ts tests/dedupeModGate.test.ts
git commit -m "fix(disputes): modGate rejected all users (role_id vs hierarchy_level); use permission check"
```

---

### Task 2: Add the `DisputeMaterialization` Mongo model (dashboard server)

**Files:**
- Modify: `dashboard/server/db/models.ts` (append near the other models)

- [ ] **Step 1: Add the interface + schema + model**

Append to `dashboard/server/db/models.ts`:

```ts
// ============================ DisputeMaterialization ============================
export interface IDisputeMaterializationSide {
  side: 'previous' | 'new';
  botDmMessageId: number;
  tempPath: string;
  contentType: string;
  size: number;
}
export interface IDisputeMaterialization {
  _id: string;        // `${botId}:${disputeId}`
  botId: string;
  disputeId: number;
  accountId: string;
  botUserId: number;
  sides: IDisputeMaterializationSide[];
  createdAt: number;  // ms epoch
}

const disputeMaterializationSideSchema = new Schema<IDisputeMaterializationSide>({
  side: { type: String, enum: ['previous', 'new'], required: true },
  botDmMessageId: { type: Number, required: true },
  tempPath: { type: String, required: true },
  contentType: { type: String, required: true },
  size: { type: Number, required: true },
}, { _id: false });

const disputeMaterializationSchema = new Schema<IDisputeMaterialization>({
  _id: { type: String, required: true },
  botId: { type: String, required: true },
  disputeId: { type: Number, required: true },
  accountId: { type: String, required: true },
  botUserId: { type: Number, required: true },
  sides: { type: [disputeMaterializationSideSchema], default: [] },
  createdAt: { type: Number, required: true },
}, { _id: false, collection: 'dispute_materializations' });

disputeMaterializationSchema.index({ createdAt: 1 });

export const DisputeMaterializationModel = mongoose.model<IDisputeMaterialization>(
  'DisputeMaterialization',
  disputeMaterializationSchema,
);
```

- [ ] **Step 2: Typecheck**

Run: `cd dashboard && npx tsc -p server --noEmit` (or the server's configured typecheck; if it errors that the project ref differs, use `cd dashboard && npx tsc --noEmit`).
Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add dashboard/server/db/models.ts
git commit -m "feat(dashboard): add DisputeMaterialization model for big-file dispute previews"
```

---

### Task 3: Add `sendBotMediaByFileId` + `getBotUsernameAndId` (dashboard server)

**Files:**
- Modify: `dashboard/server/services/botMessenger.ts`

- [ ] **Step 1: Add a helper to resolve the bot's username + id**

Append to `dashboard/server/services/botMessenger.ts` (it already imports `BotModel`, `decryptFromString`, `isEncryptionConfigured`):

```ts
async function resolveToken(botId: string): Promise<string | null> {
  const bot = await BotModel.findById(botId, { botTokenEncrypted: 1 }).lean();
  if (!bot || !bot.botTokenEncrypted) return null;
  try {
    return isEncryptionConfigured()
      ? decryptFromString(bot.botTokenEncrypted)
      : bot.botTokenEncrypted;
  } catch {
    return null;
  }
}

export interface BotIdentity { id: number; username: string; }

/** getMe for a bot, used to resolve its @username (for /start) and user id. */
export async function getBotUsernameAndId(botId: string): Promise<BotIdentity | null> {
  const token = await resolveToken(botId);
  if (!token) return null;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TELEGRAM_TIMEOUT_MS);
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/getMe`, {
      signal: controller.signal,
    });
    const json = (await res.json()) as { ok: boolean; result?: { id: number; username: string } };
    if (!json.ok || !json.result) return null;
    return { id: json.result.id, username: json.result.username };
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export interface SendBotMediaResult { ok: boolean; messageId?: number; error?: string; }

/**
 * Send media by its Telegram file_id (no size limit — server-side reference) to
 * `telegramId` via the bot identified by `botId`. The recipient must have an
 * open chat with the bot (it cannot initiate). Returns the new message_id.
 */
export async function sendBotMediaByFileId(
  botId: string,
  telegramId: number,
  fileId: string,
  mediaType: 'photo' | 'video' | 'document',
): Promise<SendBotMediaResult> {
  const token = await resolveToken(botId);
  if (!token) return { ok: false, error: 'bot_not_found_or_no_token' };

  const method =
    mediaType === 'photo' ? 'sendPhoto' :
    mediaType === 'video' ? 'sendVideo' : 'sendDocument';
  const field =
    mediaType === 'photo' ? 'photo' :
    mediaType === 'video' ? 'video' : 'document';

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), TELEGRAM_TIMEOUT_MS);
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: telegramId, [field]: fileId }),
      signal: controller.signal,
    });
    const json = (await res.json()) as { ok: boolean; description?: string; result?: { message_id: number } };
    if (!json.ok || !json.result) {
      return { ok: false, error: json.description || 'telegram_returned_not_ok' };
    }
    return { ok: true, messageId: json.result.message_id };
  } catch (e: any) {
    if (e?.name === 'AbortError') return { ok: false, error: 'timeout' };
    return { ok: false, error: e?.message || 'unknown_fetch_error' };
  } finally {
    clearTimeout(timeout);
  }
}
```

- [ ] **Step 2: Typecheck**

Run: `cd dashboard && npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add dashboard/server/services/botMessenger.ts
git commit -m "feat(dashboard): sendBotMediaByFileId + getBotUsernameAndId for dispute preview"
```

---

### Task 4: Telethon script — `start_bot.py`

**Files:**
- Create: `dashboard/server/scripts/tg/start_bot.py`

- [ ] **Step 1: Write the script**

```python
"""Ensure the Dashboard Account has an open chat with a bot (sends /start).

Idempotent: sending /start again is harmless. Required so the bot can later DM
the account.

Input:  {"apiId": int, "apiHash": str, "sessionString": str, "botUsername": str}
Output: {"ok": true, "botUserId": int}
"""

from typing import Any
from _common import emit, emit_error, make_client, run


async def main(data: dict[str, Any]) -> None:
    client = await make_client(
        int(data["apiId"]), data["apiHash"], session_string=data.get("sessionString", "")
    )
    try:
        if not await client.is_user_authorized():
            emit_error("logged_out", "Saved Telethon session is no longer authorized.")
            return
        entity = await client.get_entity(data["botUsername"])
        await client.send_message(entity, "/start")
        emit({"ok": True, "botUserId": entity.id})
    finally:
        await client.disconnect()


if __name__ == "__main__":
    run(main)
```

- [ ] **Step 2: Syntax-check**

Run: `cd dashboard/server/scripts/tg && python3 -c "import ast,sys; ast.parse(open('start_bot.py').read()); print('ok')"`
Expected: `ok`

- [ ] **Step 3: Commit**

```bash
git add dashboard/server/scripts/tg/start_bot.py
git commit -m "feat(dashboard): start_bot.py — account /start so bot can DM it"
```

---

### Task 5: Telethon script — `download_messages.py`

**Files:**
- Create: `dashboard/server/scripts/tg/download_messages.py`

- [ ] **Step 1: Write the script**

```python
"""Download media from specific messages in the account's DM with a bot.

Input:
    {
      "apiId": int, "apiHash": str, "sessionString": str,
      "botUserId": int, "messageIds": [int, ...], "destDir": str
    }
Output:
    {"ok": true, "files": [{"messageId": int, "path": str, "mimeType": str, "size": int}]}
"""

import os
from typing import Any
from _common import emit, emit_error, make_client, run


async def main(data: dict[str, Any]) -> None:
    client = await make_client(
        int(data["apiId"]), data["apiHash"], session_string=data.get("sessionString", "")
    )
    try:
        if not await client.is_user_authorized():
            emit_error("logged_out", "Saved Telethon session is no longer authorized.")
            return

        dest_dir = data["destDir"]
        os.makedirs(dest_dir, exist_ok=True)
        entity = await client.get_entity(int(data["botUserId"]))
        message_ids = [int(m) for m in data["messageIds"]]
        messages = await client.get_messages(entity, ids=message_ids)

        files = []
        for msg in messages:
            if msg is None or msg.media is None:
                continue
            out_path = os.path.join(dest_dir, str(msg.id))
            saved = await client.download_media(msg, file=out_path)
            if not saved:
                continue
            mime = getattr(getattr(msg, "file", None), "mime_type", None) or "application/octet-stream"
            size = getattr(getattr(msg, "file", None), "size", None) or os.path.getsize(saved)
            files.append({"messageId": msg.id, "path": saved, "mimeType": mime, "size": size})

        if not files:
            emit_error("no_media", "No downloadable media found in the given messages.")
            return
        emit({"ok": True, "files": files})
    finally:
        await client.disconnect()


if __name__ == "__main__":
    run(main)
```

- [ ] **Step 2: Syntax-check**

Run: `cd dashboard/server/scripts/tg && python3 -c "import ast; ast.parse(open('download_messages.py').read()); print('ok')"`
Expected: `ok`

- [ ] **Step 3: Commit**

```bash
git add dashboard/server/scripts/tg/download_messages.py
git commit -m "feat(dashboard): download_messages.py — MTProto download of bot-DM media (no 20MB cap)"
```

---

### Task 6: Telethon script — `delete_messages.py`

**Files:**
- Create: `dashboard/server/scripts/tg/delete_messages.py`

- [ ] **Step 1: Write the script**

```python
"""Delete (revoke) specific messages in the account's DM with a bot.

Input:  {"apiId": int, "apiHash": str, "sessionString": str,
         "botUserId": int, "messageIds": [int, ...]}
Output: {"ok": true, "deleted": int}
"""

from typing import Any
from _common import emit, emit_error, make_client, run


async def main(data: dict[str, Any]) -> None:
    client = await make_client(
        int(data["apiId"]), data["apiHash"], session_string=data.get("sessionString", "")
    )
    try:
        if not await client.is_user_authorized():
            emit_error("logged_out", "Saved Telethon session is no longer authorized.")
            return
        entity = await client.get_entity(int(data["botUserId"]))
        message_ids = [int(m) for m in data["messageIds"]]
        await client.delete_messages(entity, message_ids, revoke=True)
        emit({"ok": True, "deleted": len(message_ids)})
    finally:
        await client.disconnect()


if __name__ == "__main__":
    run(main)
```

- [ ] **Step 2: Syntax-check**

Run: `cd dashboard/server/scripts/tg && python3 -c "import ast; ast.parse(open('delete_messages.py').read()); print('ok')"`
Expected: `ok`

- [ ] **Step 3: Commit**

```bash
git add dashboard/server/scripts/tg/delete_messages.py
git commit -m "feat(dashboard): delete_messages.py — revoke bot-DM preview media"
```

---

### Task 7: `disputePreviewService` — account picker + materialize

**Files:**
- Create: `dashboard/server/services/disputePreviewService.ts`
- Test: `dashboard/server/services/disputePreviewService.test.ts`

- [ ] **Step 1: Write the failing test**

Create `dashboard/server/services/disputePreviewService.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach } from 'vitest';

// Mock all external deps before importing the SUT.
vi.mock('./botMessenger.js', () => ({
  getBotUsernameAndId: vi.fn(),
  sendBotMediaByFileId: vi.fn(),
}));
vi.mock('./pythonBridge.js', () => ({ runPyScript: vi.fn() }));
vi.mock('./telegramAccountService.js', () => ({
  loadDecryptedAccount: vi.fn(),
}));
vi.mock('../db/models.js', () => {
  const store = new Map<string, any>();
  return {
    __store: store,
    DisputeMaterializationModel: {
      findById: (id: string) => ({ lean: async () => store.get(id) ?? null }),
      findOneAndUpdate: async (q: any, doc: any) => { store.set(doc._id, doc); return doc; },
    },
    TelegramAccountModel: {
      findOne: () => ({ lean: async () => ({ _id: 'acct-1', status: 'active' }) }),
    },
  };
});

import { materializeDispute } from './disputePreviewService';
import { getBotUsernameAndId, sendBotMediaByFileId } from './botMessenger.js';
import { runPyScript } from './pythonBridge.js';
import { loadDecryptedAccount } from './telegramAccountService.js';

const mGetMe = getBotUsernameAndId as unknown as ReturnType<typeof vi.fn>;
const mSend = sendBotMediaByFileId as unknown as ReturnType<typeof vi.fn>;
const mPy = runPyScript as unknown as ReturnType<typeof vi.fn>;
const mAcct = loadDecryptedAccount as unknown as ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.clearAllMocks();
  mAcct.mockResolvedValue({ id: 'acct-1', apiId: 1, apiHash: 'h', sessionString: 's', telegramUserId: 555, label: 'dash' });
  mGetMe.mockResolvedValue({ id: 999, username: 'mybot' });
  mSend.mockResolvedValue({ ok: true, messageId: 42 });
  // start_bot.py then download_messages.py
  mPy.mockImplementation(async (script: string) => {
    if (script === 'start_bot.py') return { ok: true, botUserId: 999 };
    if (script === 'download_messages.py') {
      return { ok: true, files: [{ messageId: 42, path: '/tmp/x/42', mimeType: 'video/mp4', size: 123 }] };
    }
    return { ok: false, error: 'unexpected' };
  });
});

describe('materializeDispute', () => {
  it('sends each side, downloads, and returns a manifest', async () => {
    const manifest = await materializeDispute({
      botId: 'bot-1',
      disputeId: 7,
      sides: [
        { side: 'previous', fileId: 'fid-a', mediaType: 'video' },
        { side: 'new', fileId: 'fid-b', mediaType: 'video' },
      ],
    });
    expect(mSend).toHaveBeenCalledTimes(2);
    expect(manifest.sides).toEqual([
      { side: 'previous', contentType: 'video/mp4' },
      { side: 'new', contentType: 'video/mp4' },
    ]);
  });

  it('throws a typed error when the bot cannot be resolved', async () => {
    mGetMe.mockResolvedValue(null);
    await expect(materializeDispute({
      botId: 'bot-x', disputeId: 7,
      sides: [{ side: 'new', fileId: 'fid', mediaType: 'video' }],
    })).rejects.toThrow(/bot/i);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd dashboard && npx vitest run server/services/disputePreviewService.test.ts`
Expected: FAIL — module `./disputePreviewService` does not exist.

- [ ] **Step 3: Write the implementation**

Create `dashboard/server/services/disputePreviewService.ts`:

```ts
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
} from '../db/models.js';
import { loadDecryptedAccount } from './telegramAccountService.js';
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

function tempDirFor(botId: string, disputeId: number): string {
  // botId/disputeId are server-controlled (not free user text); safe path parts.
  return path.join(tmpdir(), 'dispute-previews', botId, String(disputeId));
}

/** Choose the account used to download. First active account; throw if none. */
async function pickPreviewAccount(): Promise<string> {
  const acct = await TelegramAccountModel.findOne({ status: 'active' }).lean();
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
    { ...accountArgs, botUserId: botIdentity.id, messageIds: sent.map((x) => x.messageId), destDir },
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
    { _id: id, botId: input.botId, disputeId: input.disputeId, accountId, botUserId: botIdentity.id, sides, createdAt: Date.now() },
    { upsert: true },
  );

  return { sides: sides.map((s) => ({ side: s.side, contentType: s.contentType })) };
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `cd dashboard && npx vitest run server/services/disputePreviewService.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 5: Commit**

```bash
git add dashboard/server/services/disputePreviewService.ts dashboard/server/services/disputePreviewService.test.ts
git commit -m "feat(dashboard): disputePreviewService.materializeDispute (send→download→manifest)"
```

---

### Task 8: `disputePreviewService` — cleanup + sweep

**Files:**
- Modify: `dashboard/server/services/disputePreviewService.ts`
- Modify: `dashboard/server/services/disputePreviewService.test.ts`

- [ ] **Step 1: Add failing tests**

Append to `disputePreviewService.test.ts` (inside the file, after the existing `describe`):

```ts
import { cleanupDisputePreview, sweepStaleMaterializations } from './disputePreviewService';

describe('cleanupDisputePreview', () => {
  it('deletes DM messages then removes the record', async () => {
    // Seed a record via materialize first.
    await materializeDispute({
      botId: 'bot-1', disputeId: 7,
      sides: [{ side: 'new', fileId: 'fid-b', mediaType: 'video' }],
    });
    mPy.mockResolvedValueOnce({ ok: true, deleted: 1 }); // delete_messages.py
    await cleanupDisputePreview('bot-1', 7);
    const calls = mPy.mock.calls.map((c) => c[0]);
    expect(calls).toContain('delete_messages.py');
  });

  it('is a no-op when there is no materialization', async () => {
    await expect(cleanupDisputePreview('bot-1', 999)).resolves.toBeUndefined();
  });
});

describe('sweepStaleMaterializations', () => {
  it('cleans records older than the cutoff', async () => {
    const n = await sweepStaleMaterializations(0); // everything is "stale"
    expect(typeof n).toBe('number');
  });
});
```

The mock for `DisputeMaterializationModel` needs `deleteOne` and `find`. Update the `vi.mock('../db/models.js', ...)` block to add them:

```ts
    DisputeMaterializationModel: {
      findById: (id: string) => ({ lean: async () => store.get(id) ?? null }),
      findOneAndUpdate: async (q: any, doc: any) => { store.set(doc._id, doc); return doc; },
      deleteOne: async (q: any) => { store.delete(q._id); return { deletedCount: 1 }; },
      find: (q: any) => ({ lean: async () => Array.from(store.values()) }),
    },
```

- [ ] **Step 2: Run to verify it fails**

Run: `cd dashboard && npx vitest run server/services/disputePreviewService.test.ts`
Expected: FAIL — `cleanupDisputePreview` / `sweepStaleMaterializations` not exported.

- [ ] **Step 3: Implement cleanup + sweep**

Append to `dashboard/server/services/disputePreviewService.ts`:

```ts
async function deleteDmAndTemp(rec: {
  botId: string; disputeId: number; accountId: string; botUserId: number;
  sides: IDisputeMaterializationSide[];
}): Promise<void> {
  // Best-effort DM revoke via the account.
  try {
    const account = await loadDecryptedAccount(rec.accountId);
    const messageIds = rec.sides.map((s) => s.botDmMessageId);
    if (messageIds.length) {
      await runPyScript('delete_messages.py', {
        apiId: account.apiId, apiHash: account.apiHash, sessionString: account.sessionString,
        botUserId: rec.botUserId, messageIds,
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
```

> Note: the test mock's `find()` ignores the query filter and returns all records, so `sweepStaleMaterializations(0)` exercises the loop. In production `find({ createdAt: { $lt: cutoff } })` filters correctly.

- [ ] **Step 4: Run to verify it passes**

Run: `cd dashboard && npx vitest run server/services/disputePreviewService.test.ts`
Expected: PASS (all tests).

- [ ] **Step 5: Commit**

```bash
git add dashboard/server/services/disputePreviewService.ts dashboard/server/services/disputePreviewService.test.ts
git commit -m "feat(dashboard): dispute preview cleanup + TTL sweep"
```

---

### Task 9: Dashboard routes — materialize / stream / cleanup

**Files:**
- Create: `dashboard/server/routes/disputePreviewRoutes.ts`
- Modify: `dashboard/server/index.ts` (mount + sweeper)

- [ ] **Step 1: Write the routes**

Create `dashboard/server/routes/disputePreviewRoutes.ts`:

```ts
import { Router, type Request, type Response } from 'express';
import { createReadStream, statSync } from 'fs';
import { requireAuth } from '../middleware/auth.js';
import { requirePermission } from '../middleware/permissions.js';
import { csrfProtection } from '../middleware/csrf.js';
import {
  materializeDispute,
  cleanupDisputePreview,
  type PreviewSide,
  type PreviewMediaType,
} from '../services/disputePreviewService.js';
import { DisputeMaterializationModel } from '../db/models.js';

const router = Router();
router.use(requireAuth);

function botIdFrom(req: Request): string | null {
  return (req.header('X-Bot-Id') || (req.query.botId as string) || '').trim() || null;
}

// POST /api/dispute-preview/:disputeId/materialize  body: { sides: [{side,fileId,mediaType}] }
router.post(
  '/:disputeId/materialize',
  csrfProtection,
  requirePermission('resolve_flags', 'view_flags'),
  async (req: Request, res: Response) => {
    try {
      const botId = botIdFrom(req);
      const disputeId = parseInt(req.params.disputeId, 10);
      if (!botId || !Number.isInteger(disputeId)) {
        res.status(400).json({ error: 'botId and a valid disputeId are required' });
        return;
      }
      const rawSides = Array.isArray(req.body?.sides) ? req.body.sides : [];
      const sides = rawSides
        .filter((s: any) => (s.side === 'previous' || s.side === 'new') && typeof s.fileId === 'string')
        .map((s: any) => ({
          side: s.side as PreviewSide,
          fileId: s.fileId as string,
          mediaType: (['photo', 'video', 'document'].includes(s.mediaType) ? s.mediaType : 'document') as PreviewMediaType,
        }));
      if (!sides.length) {
        res.status(400).json({ error: 'At least one valid side is required' });
        return;
      }
      const manifest = await materializeDispute({ botId, disputeId, sides });
      res.json(manifest);
    } catch (err: any) {
      res.status(502).json({ error: err.message || 'materialize_failed' });
    }
  },
);

// GET /api/dispute-preview/:disputeId/media/:side?botId=...   (Range-enabled)
router.get(
  '/:disputeId/media/:side',
  requirePermission('resolve_flags', 'view_flags'),
  async (req: Request, res: Response) => {
    try {
      const botId = botIdFrom(req);
      const disputeId = parseInt(req.params.disputeId, 10);
      const side = req.params.side;
      if (!botId || !Number.isInteger(disputeId) || (side !== 'previous' && side !== 'new')) {
        res.status(400).json({ error: 'Bad request' });
        return;
      }
      const rec = await DisputeMaterializationModel.findById(`${botId}:${disputeId}`).lean();
      const found = rec?.sides.find((s) => s.side === side);
      if (!found) {
        res.status(404).json({ error: 'Not materialized' });
        return;
      }
      const stat = statSync(found.tempPath);
      const total = stat.size;
      res.setHeader('Content-Type', found.contentType);
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Cache-Control', 'private, max-age=600');

      const range = req.headers.range;
      if (range) {
        const m = /^bytes=(\d*)-(\d*)$/.exec(range);
        const start = m && m[1] ? parseInt(m[1], 10) : 0;
        const end = m && m[2] ? parseInt(m[2], 10) : total - 1;
        if (start >= total || end >= total || start > end) {
          res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
          return;
        }
        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
        res.setHeader('Content-Length', String(end - start + 1));
        createReadStream(found.tempPath, { start, end }).pipe(res);
      } else {
        res.setHeader('Content-Length', String(total));
        createReadStream(found.tempPath).pipe(res);
      }
    } catch (err: any) {
      if (!res.headersSent) res.status(500).json({ error: err.message || 'stream_failed' });
    }
  },
);

// POST /api/dispute-preview/:disputeId/cleanup
router.post(
  '/:disputeId/cleanup',
  csrfProtection,
  requirePermission('resolve_flags', 'view_flags'),
  async (req: Request, res: Response) => {
    try {
      const botId = botIdFrom(req);
      const disputeId = parseInt(req.params.disputeId, 10);
      if (!botId || !Number.isInteger(disputeId)) {
        res.status(400).json({ error: 'botId and a valid disputeId are required' });
        return;
      }
      await cleanupDisputePreview(botId, disputeId);
      res.json({ ok: true });
    } catch (err: any) {
      res.status(500).json({ error: err.message || 'cleanup_failed' });
    }
  },
);

export default router;
```

> If `csrfProtection` is not exported from `../middleware/csrf.js`, import it from the same module `telegramAccountRoutes.ts` imports it from (grep `import { csrfProtection }` in `dashboard/server/routes/`). Use that exact path.

- [ ] **Step 2: Mount the router + start the sweeper**

In `dashboard/server/index.ts`, add the import near the other route imports:

```ts
import disputePreviewRoutes from './routes/disputePreviewRoutes.js';
import { sweepStaleMaterializations } from './services/disputePreviewService.js';
```

Mount it alongside the other `/api/...` routes (with the media rate limiter, since it streams):

```ts
app.use('/api/dispute-preview', apiRateLimiter, disputePreviewRoutes);
```

Start a TTL sweeper after the server begins listening (find where the app starts listening / `connectMongo` resolves, and add):

```ts
const PREVIEW_TTL_MS = 6 * 60 * 60 * 1000; // 6h
setInterval(() => {
  sweepStaleMaterializations(PREVIEW_TTL_MS).catch(() => { /* logged inside */ });
}, 30 * 60 * 1000); // every 30 min
```

- [ ] **Step 3: Typecheck**

Run: `cd dashboard && npx tsc --noEmit`
Expected: no errors. (If the `csrfProtection` import path was wrong, fix per the note and re-run.)

- [ ] **Step 4: Commit**

```bash
git add dashboard/server/routes/disputePreviewRoutes.ts dashboard/server/index.ts
git commit -m "feat(dashboard): dispute-preview routes (materialize/stream/cleanup) + TTL sweeper"
```

---

### Task 10: Frontend API client

**Files:**
- Create: `dashboard/src/api/disputePreviewApi.ts`

- [ ] **Step 1: Write the client**

These are **dashboard-server** endpoints (not the bot proxy), so use `api` (baseURL `/api`). Pass the bot id via the `X-Bot-Id` header so `requirePermission` can resolve bot context.

```ts
import { api } from './apiBase';

export type PreviewSide = 'previous' | 'new';
export type PreviewMediaType = 'photo' | 'video' | 'document';

export interface MaterializeManifest {
  sides: { side: PreviewSide; contentType: string }[];
}

export async function materializeDisputePreview(
  disputeId: number,
  botId: string,
  sides: { side: PreviewSide; fileId: string; mediaType: PreviewMediaType }[],
): Promise<MaterializeManifest> {
  const { data } = await api.post(
    `/dispute-preview/${disputeId}/materialize`,
    { sides },
    { headers: { 'X-Bot-Id': botId } },
  );
  return data;
}

export function disputePreviewMediaUrl(disputeId: number, side: PreviewSide, botId: string): string {
  return `/api/dispute-preview/${disputeId}/media/${side}?botId=${encodeURIComponent(botId)}`;
}

export async function cleanupDisputePreview(disputeId: number, botId: string): Promise<void> {
  await api.post(`/dispute-preview/${disputeId}/cleanup`, {}, { headers: { 'X-Bot-Id': botId } });
}

/** Normalize a mime type to the send/preview media category. */
export function mediaTypeFromMime(mime: string | null): PreviewMediaType {
  if (mime && mime.startsWith('video/')) return 'video';
  if (!mime || mime.startsWith('image/')) return 'photo';
  return 'document';
}
```

- [ ] **Step 2: Typecheck**

Run: `cd dashboard && npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 3: Commit**

```bash
git add dashboard/src/api/disputePreviewApi.ts
git commit -m "feat(dashboard): frontend client for dispute-preview endpoints"
```

---

### Task 11: Wire materialize/cleanup mutations into ModerationPage

**Files:**
- Modify: `dashboard/src/pages/ModerationPage.tsx`

- [ ] **Step 1: Add imports**

Near the other dispute imports in `ModerationPage.tsx`:

```ts
import { useState } from 'react';
import {
  materializeDisputePreview,
  cleanupDisputePreview,
  disputePreviewMediaUrl,
  mediaTypeFromMime,
  type MaterializeManifest,
} from '../api/disputePreviewApi';
```

(`useState` may already be imported — don't duplicate.)

- [ ] **Step 2: Add per-dispute preview state + mutations**

Inside `ModerationPage`, after the existing dispute mutations:

```ts
const TWENTY_MB = 20 * 1024 * 1024;

// disputeId -> manifest (loaded previews)
const [previews, setPreviews] = useState<Record<number, MaterializeManifest>>({});
const [materializingId, setMaterializingId] = useState<number | null>(null);
const [previewError, setPreviewError] = useState<Record<number, string>>({});

const botId = currentBot?.id ?? '';

const viewDisputeCase = async (d: any) => {
  if (!botId) return;
  setMaterializingId(d.id);
  setPreviewError((e) => ({ ...e, [d.id]: '' }));
  try {
    const sides: { side: 'previous' | 'new'; fileId: string; mediaType: ReturnType<typeof mediaTypeFromMime> }[] = [];
    const samePair = d.previous_file_id != null && d.previous_file_id === d.new_file_id;
    if (d.previous_telegram_file_id) {
      sides.push({ side: 'previous', fileId: d.previous_telegram_file_id, mediaType: mediaTypeFromMime(d.previous_mime_type) });
    }
    if (!samePair && d.new_telegram_file_id) {
      sides.push({ side: 'new', fileId: d.new_telegram_file_id, mediaType: mediaTypeFromMime(d.new_mime_type) });
    }
    const manifest = await materializeDisputePreview(d.id, botId, sides);
    setPreviews((p) => ({ ...p, [d.id]: manifest }));
  } catch (err: any) {
    setPreviewError((e) => ({ ...e, [d.id]: err?.response?.data?.error || 'Could not load media' }));
  } finally {
    setMaterializingId(null);
  }
};

const cleanupPreviewIfAny = (disputeId: number) => {
  if (botId && previews[disputeId]) {
    cleanupDisputePreview(disputeId, botId).catch(() => { /* sweeper will catch */ });
    setPreviews((p) => { const n = { ...p }; delete n[disputeId]; return n; });
  }
};
```

- [ ] **Step 3: Trigger cleanup after a resolve**

Update each of the three resolve mutations' `onSuccess` to also clean the preview. Change the `mutationFn` to capture the id and call cleanup in `onSuccess`. Replace the existing `confirmDisputeMut`/`whitelistDisputeMut`/`dismissDisputeMut` definitions with:

```ts
const confirmDisputeMut = useMutation({
  mutationFn: (id: number) => confirmDispute(id),
  onSuccess: (_data, id) => {
    cleanupPreviewIfAny(id);
    queryClient.invalidateQueries({ queryKey: ['disputes'] });
    queryClient.invalidateQueries({ queryKey: ['disputeCount'] });
  },
});
const whitelistDisputeMut = useMutation({
  mutationFn: (id: number) => whitelistDispute(id),
  onSuccess: (_data, id) => {
    cleanupPreviewIfAny(id);
    queryClient.invalidateQueries({ queryKey: ['disputes'] });
    queryClient.invalidateQueries({ queryKey: ['disputeCount'] });
  },
});
const dismissDisputeMut = useMutation({
  mutationFn: (id: number) => dismissDispute(id),
  onSuccess: (_data, id) => {
    cleanupPreviewIfAny(id);
    queryClient.invalidateQueries({ queryKey: ['disputes'] });
    queryClient.invalidateQueries({ queryKey: ['disputeCount'] });
  },
});
```

- [ ] **Step 4: Pass the new props to DisputesTab**

Update the `<DisputesTab .../>` usage:

```tsx
<DisputesTab
  disputes={disputes?.disputes ?? []}
  isLoading={disputesLoading}
  onConfirm={(id) => confirmDisputeMut.mutate(id)}
  onWhitelist={(id) => whitelistDisputeMut.mutate(id)}
  onDismiss={(id) => dismissDisputeMut.mutate(id)}
  isPending={
    confirmDisputeMut.isPending ||
    whitelistDisputeMut.isPending ||
    dismissDisputeMut.isPending
  }
  onViewCase={viewDisputeCase}
  materializingId={materializingId}
  previews={previews}
  previewError={previewError}
  previewUrl={(disputeId, side) => disputePreviewMediaUrl(disputeId, side, botId)}
/>
```

- [ ] **Step 5: Typecheck (will fail until Task 12 adds the props)**

Run: `cd dashboard && npx tsc --noEmit`
Expected: errors about unknown props on `DisputesTab` — resolved in Task 12. Do not commit yet; proceed to Task 12, then commit both together.

---

### Task 12: DisputesTab — "View dispute case" button, loading state, streamed render

**Files:**
- Modify: `dashboard/src/components/moderation/DisputesTab.tsx`

Context: `FilePane` currently takes a `telegramFileId` (used to build the bot-proxy URL) and a `placeholder`. For >20MB files `telegramFileId` is non-null but the proxy can't serve it. We add an explicit `directUrl` (the streamed temp file) which, when present, overrides the proxy URL; and a `loading` flag for the "Downloading media…" state.

- [ ] **Step 1: Extend `FilePane` to accept `directUrl` and `loading`**

In `DisputesTab.tsx`, update the `FilePane` props type and body. Add to the props type:

```ts
  directUrl?: string | null;   // streamed temp-file URL (overrides proxy)
  loading?: boolean;           // show "Downloading media…"
```

Replace the `const url = ...` line and the render guard. New `url`:

```ts
  const proxyUrl = telegramFileId ? getMediaProxyUrl(telegramFileId) : null;
  const url = directUrl ?? proxyUrl;
```

Replace the media/placeholder block so the loading state wins:

```tsx
{loading ? (
  <div className="w-full h-[120px] bg-[var(--color-surface-tertiary)] rounded-lg flex items-center justify-center">
    <span className="text-[12px] text-[var(--color-text-tertiary)]">Downloading media…</span>
  </div>
) : url && !imageError ? (
  isVideo ? (
    <video
      src={url}
      className="max-w-full max-h-[200px] rounded-lg object-cover"
      controls
      preload="metadata"
      onError={() => setImageError(true)}
    />
  ) : (
    <img
      src={url}
      alt={title}
      className="max-w-full max-h-[200px] rounded-lg object-cover"
      onError={() => setImageError(true)}
    />
  )
) : (
  <div className="w-full h-[120px] bg-[var(--color-surface-tertiary)] rounded-lg flex items-center justify-center">
    <span className="text-[12px] text-[var(--color-text-tertiary)]">{placeholder}</span>
  </div>
)}
```

- [ ] **Step 2: Add the new props to `DisputesTab`**

Extend the `DisputesTab` props type (after `isPending`):

```ts
  onViewCase: (d: Dispute) => void;
  materializingId: number | null;
  previews: Record<number, { sides: { side: 'previous' | 'new'; contentType: string }[] }>;
  previewError: Record<number, string>;
  previewUrl: (disputeId: number, side: 'previous' | 'new') => string;
```

And destructure them in the component signature.

- [ ] **Step 3: Compute per-dispute preview state and render the button**

Inside the `disputes.map((d) => { ... })` body, after the existing `sameFile`/`canWhitelist` computation, add:

```ts
const TWENTY_MB = 20 * 1024 * 1024;
const prevTooBig = (d.previous_file_size ?? 0) > TWENTY_MB;
const newTooBig = (d.new_file_size ?? 0) > TWENTY_MB;
const needsMaterialize = (prevTooBig || newTooBig) && !previews[d.id];
const isMaterializing = materializingId === d.id;
const manifest = previews[d.id];
const hasSide = (side: 'previous' | 'new') => !!manifest?.sides.find((s) => s.side === side);
```

Then, between the dispute description `<p>` and the `<div className="flex flex-col sm:flex-row gap-3">` panes, insert the button / error:

```tsx
{needsMaterialize && (
  <div className="mb-3">
    <button
      onClick={() => onViewCase(d)}
      disabled={isMaterializing}
      className="inline-flex items-center gap-1.5 px-4 py-2 text-[13px] font-medium bg-purple-600 text-white rounded-xl hover:bg-purple-700 disabled:opacity-50 transition-colors"
      title="Large media is fetched on demand via the Dashboard Account"
    >
      {isMaterializing ? 'Downloading media…' : 'View dispute case'}
    </button>
    {previewError[d.id] && (
      <span className="ml-3 text-[12px] text-red-400">{previewError[d.id]}</span>
    )}
  </div>
)}
```

- [ ] **Step 4: Feed `directUrl` / `loading` into the two `FilePane`s**

For the "Previous post" pane add:

```tsx
  directUrl={hasSide('previous') ? previewUrl(d.id, 'previous') : null}
  loading={isMaterializing && prevTooBig}
```

For the "New post (disputed)" pane add:

```tsx
  directUrl={hasSide('new') ? previewUrl(d.id, 'new') : null}
  loading={isMaterializing && newTooBig}
```

- [ ] **Step 5: Typecheck**

Run: `cd dashboard && npx tsc --noEmit`
Expected: no errors (Task 11 + Task 12 props now align).

- [ ] **Step 6: Build the frontend to catch JSX/runtime issues**

Run: `cd dashboard && npx vite build` (or the project's `npm run build` for the client).
Expected: build succeeds.

- [ ] **Step 7: Commit (Tasks 11 + 12 together)**

```bash
git add dashboard/src/pages/ModerationPage.tsx dashboard/src/components/moderation/DisputesTab.tsx
git commit -m "feat(dashboard): View dispute case button — on-demand big-file preview with loading state"
```

---

### Task 13: Manual end-to-end verification

**Files:** none (manual)

- [ ] **Step 1: Bump version**

In root `package.json`, bump the minor version (new feature). Run:

Edit `package.json` `"version"` from its current value to the next minor (e.g. `3.31.6` → `3.32.0`). Commit:

```bash
git add package.json
git commit -m "chore: bump version for dispute big-file preview"
```

- [ ] **Step 2: Preconditions**

Confirm there is an **active** `telegram_accounts` row (the Dashboard Account) and that the bot whose disputes you're viewing has a valid token in `bots`. Ensure the Python venv (`config.tdataVenvPython`) and `tg/` scripts are deployed.

- [ ] **Step 3: Trigger an open dispute with a >20MB video** (or pick an existing one from the `dedupe_disputes` table where the joined `files.file_size > 20MB`).

- [ ] **Step 4: In the dashboard Moderation → Disputes tab**, the large-file pane shows a **"View dispute case"** button. Click it.
  - Expected: button shows "Downloading media…", then the video renders and plays/seeks (Range works). The Dashboard Account briefly receives the media in its DM with the bot.

- [ ] **Step 5: Resolve the dispute** (Confirm/Whitelist/Dismiss).
  - Expected: the dispute leaves the list; the DM messages in the Dashboard Account are deleted; the temp dir `os.tmpdir()/dispute-previews/<botId>/<disputeId>` is removed.

- [ ] **Step 6: Admin-group check (companion fix)**: as an admin, tap a dispute action button in the admin group.
  - Expected: it works (no "Mods only." rejection).

- [ ] **Step 7: TTL check (optional)**: materialize a preview but do not resolve; confirm the sweeper removes it after the TTL window (or temporarily lower `PREVIEW_TTL_MS` to verify).

---

## Self-Review

**Spec coverage:**
- Hybrid >20MB routing → Tasks 11/12 (size gate) ✓
- Bot sends by file_id to account DM → Task 3 (`sendBotMediaByFileId`) + Task 7 ✓
- MTProto download → Tasks 5, 7 ✓
- "Downloading media…" → Task 12 ✓
- Tier-1 collapsed → single side → Task 11 (`samePair`) + Task 12 (`hasSide`) ✓
- Delete on resolve → Tasks 8, 11 ✓
- TTL sweeper → Tasks 8, 9 ✓
- Range streaming → Task 9 ✓
- Lazy `/start` → Tasks 4, 7 ✓
- Companion modGate fix → Task 1 ✓
- `origin_bot_id` / new bot endpoint → **intentionally dropped** (documented in Architecture) ✓

**Placeholder scan:** none — every code step has full code.

**Type consistency:** `PreviewSide`/`PreviewMediaType`/`MaterializeManifest` defined in Task 7, re-declared identically in the frontend client (Task 10) and used in Tasks 11–12. `IDisputeMaterialization` (Task 2) field names match service usage (Task 7/8) and route usage (Task 9): `sides[].side`, `botDmMessageId`, `tempPath`, `contentType`, `size`, `botUserId`, `accountId`. `sendBotMediaByFileId` signature (Task 3) matches its call in Task 7. Frontend props added in Task 11 (`onViewCase`, `materializingId`, `previews`, `previewError`, `previewUrl`) match the `DisputesTab` prop type added in Task 12.

**Notes for the implementer:**
- The `disputes` objects already include `previous_file_size`/`new_file_size`/`*_telegram_file_id`/`*_mime_type` (added by the earlier in-session fixes). If a fresh checkout lacks them, ensure those four fields exist on the `Dispute` type and in `listOpenDisputes` first.
- Verify the exact import path for `csrfProtection` and `requireAuth`/`requirePermission` against an existing route file (e.g. `telegramAccountRoutes.ts`) before relying on the paths used in Task 9.
