# Maintainability Cleanup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Delete confirmed-dead code and split four oversized live files into focused modules, with no behavior changes.

**Architecture:** Pure refactor. Dead files are removed outright. Live large files are split using the "barrel" pattern — the file becomes a directory whose `index.ts` re-exports the original public surface, so every existing importer resolves unchanged. The relay hot-path files are split most carefully, with characterization tests written before touching the untested one.

**Tech Stack:** TypeScript (strict), Node, Telegraf, BullMQ, PostgreSQL (`pg`), Jest + ts-jest.

**Verification rules (apply to every task):**
- Build gate: `npm run build` (full `tsc -b` build mode) must pass. Do NOT gate on `npm run lint` (repo lint config is broken).
- Test command: `npx jest <path>` for a single file, `npx jest` for all.
- This is a refactor: the safety net is "the same tests pass before AND after." Exports, signatures, and logic must be byte-for-byte equivalent in behavior — you are MOVING code, not rewriting it.
- Preserve every existing try/catch, error-code check, comment, and fail-safe default verbatim when moving code.

**Branch:** `refactor/maintainability-cleanup` (already created; spec committed here).

---

## Phase 1 — Delete dead code (zero risk)

### Task 1: Remove the three orphaned pre-refactor monoliths

These were verified to have **0 references** across `src`, `tests`, `dist`, `dashboard`, `package.json`, and `ecosystem.config.cjs`. The live app mounts `routes/users/` and `routes/moderation/` barrels (see `src/api/index.ts:168,171`); `moderationCallbacks.ts` was superseded by the `callbacks/` subdir reorg.

**Files:**
- Delete: `src/api/routes/userRoutes.ts` (2,244 lines)
- Delete: `src/api/routes/moderationRoutes.ts` (2,089 lines)
- Delete: `src/bot/handlers/callbacks/moderationCallbacks.ts` (697 lines)

- [ ] **Step 1: Re-verify zero references (guard against drift since planning)**

Run:
```bash
grep -rn --include="*.ts" --include="*.js" --include="*.cjs" --include="*.json" \
  -E "routes/userRoutes|routes/moderationRoutes|callbacks/moderationCallbacks" \
  src tests dashboard package.json ecosystem.config.cjs 2>/dev/null \
  | grep -vE "/(userRoutes|moderationRoutes|moderationCallbacks)\.ts:"
```
Expected: **no output** (empty). If anything prints, STOP — a reference exists; do not delete that file.

- [ ] **Step 2: Delete the three files**

Run:
```bash
git rm src/api/routes/userRoutes.ts src/api/routes/moderationRoutes.ts src/bot/handlers/callbacks/moderationCallbacks.ts
```

- [ ] **Step 3: Build to confirm nothing broke**

Run: `npm run build`
Expected: PASS (no TS errors). If it fails referencing a deleted file, restore with `git checkout HEAD -- <file>` and investigate.

- [ ] **Step 4: Run the full test suite**

Run: `npx jest`
Expected: same pass/fail baseline as before deletion (deletions touch no tested code path).

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "refactor: remove orphaned pre-refactor route/callback monoliths (~5030 lines dead code)"
```

---

## Phase 2 — Barrel-split the low-risk pair

### Task 2: Split `src/queue/index.ts` (1,026 lines → barrel)

Current public surface (all must remain exported from the new `index.ts`):
10 queue instances (`relayQueue`, `mediaGroupRelayQueue`, `adminOpsQueue`, `approvalOpsQueue`, `ratingUpdateQueue`, `backupInviteQueue`, `messageMappingPersistQueue`, `archiveDeliveryQueue`, `federationFanoutQueue`, `perceptualHashQueue`); interfaces `QueueStats`, `EnqueueResult`; functions `enqueueRelayJob`, `enqueueMediaGroupRelayJob`, `enqueueAdminOpsJob`, `enqueueApprovalOpsJob`, `enqueuePerceptualHashJob`, `enqueueRatingUpdateJob`, `enqueueBackupInviteJob`, `enqueueMessageMappingPersistJob`, `enqueueArchiveDeliveryJob`, `enqueueFederationFanoutJob`, `getQueueStats`, `cleanupQueues`, `cancelAllJobsForUser`, `cancelRelayJobsForMessage`, `closeQueues`. Internal helper: `getRelayJobPriority` (used by enqueue functions).

**Files:**
- Create: `src/queue/queues.ts` — the 10 `new Queue(...)` instances + the `getRelayJobPriority` helper (it is shared by enqueue fns).
- Create: `src/queue/enqueue.ts` — all `enqueue*Job` functions + `EnqueueResult` interface.
- Create: `src/queue/management.ts` — `QueueStats` interface + `getQueueStats`, `cleanupQueues`, `cancelAllJobsForUser`, `cancelRelayJobsForMessage`, `closeQueues`.
- Modify: `src/queue/index.ts` — replace contents with a barrel that re-exports everything from the three new modules.
- Tests (existing, used as the safety net): `tests/mediaGroupRelayRetry.test.ts`, `tests/telegramRateLimitPriority.test.ts`, `tests/globalTelegramRateLimit.test.ts`, `tests/dynamicSettings.test.ts`, `tests/settingsManager.test.ts`, `tests/syncedRelay/controlBus.test.ts`, `tests/handlers/settingsTextHandler.lockout.test.ts`.

- [ ] **Step 1: Capture the green baseline (characterization)**

Run: `npx jest tests/mediaGroupRelayRetry.test.ts tests/telegramRateLimitPriority.test.ts tests/globalTelegramRateLimit.test.ts tests/dynamicSettings.test.ts tests/settingsManager.test.ts tests/syncedRelay/controlBus.test.ts tests/handlers/settingsTextHandler.lockout.test.ts`
Expected: record the PASS count. This is the bar the split must preserve.

- [ ] **Step 2: Create `src/queue/queues.ts`**

Move (cut, don't copy) from `index.ts`: the import block it needs (`Queue` from bullmq, `QueueNames`, the job-schema types, `defaultQueueOptions`, `roleCache`), the `getRelayJobPriority` function (lines ~21-46), and all 10 `export const ...Queue = new Queue(...)` declarations (lines ~48-147). Add a file header:
```ts
/**
 * BullMQ queue instances + job-priority helper.
 *
 * One Queue per job type; all share defaultQueueOptions except federationFanout
 * and perceptualHash, which override retry/backoff (see inline notes).
 */
```
Export `getRelayJobPriority` so `enqueue.ts` can import it.

- [ ] **Step 3: Create `src/queue/enqueue.ts`**

Move all `enqueue*Job` functions and the `EnqueueResult` interface here. Import the queue instances and `getRelayJobPriority` from `./queues`, plus their existing deps (`canEnqueueJob`/`RateLimitResult` from `./rateLimiter`, `logger`, `formatJobId`/`formatLockKey` from `../bot/middleware/relay/dedupKey`, `isRedisLocked` from `../utils/redisLock`, job-schema types). Add a header:
```ts
/**
 * Job enqueue functions — one per queue.
 *
 * Each returns an EnqueueResult. Dedup/lock checks happen here BEFORE the job
 * is added, so a duplicate never reaches a worker. Priority comes from
 * getRelayJobPriority (lower number = higher priority).
 */
```

- [ ] **Step 4: Create `src/queue/management.ts`**

Move `QueueStats` + `getQueueStats`, `cleanupQueues`, `cancelAllJobsForUser`, `cancelRelayJobsForMessage`, `closeQueues`. Import queue instances from `./queues`. Add a header:
```ts
/**
 * Queue lifecycle + stats: aggregate counts, cleanup, per-user/per-message
 * cancellation, and graceful shutdown.
 */
```

- [ ] **Step 5: Replace `src/queue/index.ts` with a barrel**

```ts
/**
 * Queue module barrel.
 *
 * Public interface for enqueueing jobs and managing BullMQ queues, used by the
 * main bot. Split into queues.ts (instances), enqueue.ts (producers), and
 * management.ts (stats/lifecycle). Re-exported here so existing
 * `from "../queue"` / `from "./queue"` imports keep working unchanged.
 */
export * from "./queues";
export * from "./enqueue";
export * from "./management";
```

- [ ] **Step 6: Build**

Run: `npm run build`
Expected: PASS. Fix any circular-import error by ensuring `queues.ts` imports nothing from `enqueue.ts`/`management.ts` (dependency flows queues → enqueue/management only).

- [ ] **Step 7: Re-run the baseline tests**

Run the same command as Step 1.
Expected: identical PASS count to the baseline.

- [ ] **Step 8: Commit**

```bash
git add -A
git commit -m "refactor(queue): split index.ts into queues/enqueue/management modules behind barrel"
```

### Task 3: Split `src/bot/services/userArchiveService.ts` (1,035 lines → barrel)

Public surface to preserve: types `DeletionReason`, `ArchivedUserData`, `ArchivedUserDataExtended`; functions `archiveUser`, `batchArchiveUsers`, `createPrebanArchive`, `findArchivedUser`, `findActivePreban`, `findArchivedUserByAlias`, `findArchivedUserByUsername`, `markArchiveAsRestored`, `unarchiveUser`, `restoreArchivedBan`, `restoreArchivedUserByAdmin`, `isRestorableReason`, `isReapprovableReason`, `isBanArchiveReason`.

**Files:**
- Create dir `src/bot/services/userArchive/` with:
  - `types.ts` — `DeletionReason`, `ArchivedUserData`, `ArchivedUserDataExtended`.
  - `predicates.ts` — `isRestorableReason`, `isReapprovableReason`, `isBanArchiveReason` (pure functions; import `DeletionReason` from `./types`).
  - `archive.ts` — `archiveUser`, `batchArchiveUsers`, `createPrebanArchive`.
  - `find.ts` — `findArchivedUser`, `findActivePreban`, `findArchivedUserByAlias`, `findArchivedUserByUsername`.
  - `restore.ts` — `markArchiveAsRestored`, `unarchiveUser`, `restoreArchivedBan`, `restoreArchivedUserByAdmin`.
  - `index.ts` — barrel re-exporting all of the above.
- Delete: `src/bot/services/userArchiveService.ts` (after barrel exists).
- Tests (safety net): `tests/userCrud.test.ts`, `tests/approvalHistoryService.test.ts`, `tests/handlers/banCommand.noReason.test.ts`.

> **Importer note:** importers reference `from ".../services/userArchiveService"`. A directory `userArchive/` does NOT resolve that path. Two options — pick ONE and apply consistently:
> (a) Keep a thin shim file `src/bot/services/userArchiveService.ts` containing only `export * from "./userArchive";` (simplest, zero importer edits), OR
> (b) Update all 10 importers to `from ".../services/userArchive"`.
> **This plan uses option (a)** — the shim — to keep importers untouched and consistent with the queue split's barrel philosophy.

- [ ] **Step 1: Capture the green baseline**

Run: `npx jest tests/userCrud.test.ts tests/approvalHistoryService.test.ts tests/handlers/banCommand.noReason.test.ts`
Expected: record PASS count.

- [ ] **Step 2: Create `src/bot/services/userArchive/types.ts`**

Move the three type/interface declarations. Header:
```ts
/**
 * User-archive domain types. DeletionReason enumerates why a user row was
 * archived (quota, manual, federation transfer, preban, etc.); the data shapes
 * describe a restored archive record.
 */
```

- [ ] **Step 3: Create `src/bot/services/userArchive/predicates.ts`**

Move the three `is*Reason` pure functions; `import { DeletionReason } from "./types";`. Header:
```ts
/**
 * Reason predicates — classify a DeletionReason for restore/reapproval/ban
 * eligibility. Pure, no I/O.
 */
```

- [ ] **Step 4: Create `archive.ts`, `find.ts`, `restore.ts`**

Move the corresponding functions into each, importing types from `./types`, predicates from `./predicates` where used, and their existing deps (db helpers, logger, etc.) unchanged. Add a one-line purpose header to each file. Preserve all SQL-based expiry/race-condition guards verbatim.

- [ ] **Step 5: Create the barrel `src/bot/services/userArchive/index.ts`**

```ts
/**
 * User-archive service barrel: archive (write), find (read), restore
 * (un-archive), predicates (classification), and shared types.
 */
export * from "./types";
export * from "./predicates";
export * from "./archive";
export * from "./find";
export * from "./restore";
```

- [ ] **Step 6: Replace `userArchiveService.ts` with the shim**

Replace the whole file contents with:
```ts
/**
 * @deprecated module path — kept as a shim. Implementation moved to
 * ./userArchive/. Re-exported here so existing imports resolve unchanged.
 */
export * from "./userArchive";
```

- [ ] **Step 7: Build**

Run: `npm run build`
Expected: PASS.

- [ ] **Step 8: Re-run baseline tests**

Run the Step 1 command.
Expected: identical PASS count.

- [ ] **Step 9: Commit**

```bash
git add -A
git commit -m "refactor(userArchive): split service into types/archive/find/restore/predicates behind shim"
```

---

## Phase 3 — Relay hot path (careful)

### Task 4: Split `src/bot/middleware/relay/mediaGroup/processor.ts` (1,194 lines)

Current top-level functions: `deleteMessagesWithBatchedLogging` (66), `sendOrUpdateProgressMessage` (102), `sendProcessingMessage` (164), **export** `handleMediaGroupItem` (209, ~613 lines), **export** `processMediaGroup` (823), `processMediaGroupInternal` (955). Exports `handleMediaGroupItem` and `processMediaGroup` must keep identical signatures.

**Files:**
- Create: `src/bot/middleware/relay/mediaGroup/progressMessages.ts` — `deleteMessagesWithBatchedLogging`, `sendOrUpdateProgressMessage`, `sendProcessingMessage` (the 3 self-contained UI/util helpers).
- Modify: `src/bot/middleware/relay/mediaGroup/processor.ts` — import the 3 helpers from `./progressMessages`; keep `handleMediaGroupItem`, `processMediaGroup`, `processMediaGroupInternal` here.
- Tests (safety net): `tests/mediaGroupRelayRetry.test.ts`, `tests/syncedRelay/integrationFanout.test.ts`.

> Scope note: the two exported functions are large but are single cohesive flows; we do NOT carve them apart in this task (high risk, low reward). We only extract the 3 genuinely independent helpers and add navigational comments. This keeps `processor.ts` under the 1,000-line mandatory-split line while leaving the hot flow intact.

- [ ] **Step 1: Capture the green baseline**

Run: `npx jest tests/mediaGroupRelayRetry.test.ts tests/syncedRelay/integrationFanout.test.ts`
Expected: record PASS count.

- [ ] **Step 2: Create `progressMessages.ts` and move the 3 helpers**

Cut `deleteMessagesWithBatchedLogging`, `sendOrUpdateProgressMessage`, `sendProcessingMessage` and their required imports into the new file. Header:
```ts
/**
 * Media-group progress UI helpers: batched delete-with-logging and the
 * "processing…" progress message that's edited in place as an album buffers.
 * Extracted from processor.ts; no behavior change.
 */
```
Export all three.

- [ ] **Step 3: Wire the import in `processor.ts`**

Add at the top of `processor.ts`:
```ts
import {
  deleteMessagesWithBatchedLogging,
  sendOrUpdateProgressMessage,
  sendProcessingMessage,
} from "./progressMessages";
```
Remove the now-moved function bodies. Add inline "why" notes to the remaining hot path where the synced-relay sentinel alias/rank rule applies and where the 1-second album buffer matters.

- [ ] **Step 4: Build**

Run: `npm run build`
Expected: PASS.

- [ ] **Step 5: Re-run baseline tests**

Run the Step 1 command.
Expected: identical PASS count.

- [ ] **Step 6: Confirm processor.ts is now under threshold**

Run: `wc -l src/bot/middleware/relay/mediaGroup/processor.ts`
Expected: < 1000.

- [ ] **Step 7: Commit**

```bash
git add -A
git commit -m "refactor(relay): extract media-group progress helpers from processor.ts"
```

### Task 5: Characterization tests for `handleSingleMessage`, THEN split

`src/bot/middleware/relay/singleMessageProcessor.ts` is a single ~1,000-line exported `handleSingleMessage` with **no direct tests**. Per decision: write characterization tests first, then decompose.

**Files:**
- Create: `tests/relay/singleMessageProcessor.characterization.test.ts`
- Create (in split step): `src/bot/middleware/relay/singleMessage/` modules + barrel.
- Modify: `singleMessageProcessor.ts` → shim or thin orchestrator.

- [ ] **Step 1: Read the function and list its observable steps**

Read `src/bot/middleware/relay/singleMessageProcessor.ts` fully. Write down (as a comment block in the test file) the ordered seams it executes — e.g. validation/guards, duplicate detection, spam/throttle checks, quota handling, relay enqueue, sender echo, message-mapping persistence. Identify each external collaborator it calls (these become mock/spy points).

- [ ] **Step 2: Write the failing characterization test skeleton**

Create `tests/relay/singleMessageProcessor.characterization.test.ts`. Model it on the existing relay tests (study `tests/mediaGroupRelayRetry.test.ts` for how the relay collaborators are mocked in this repo). Write tests asserting CURRENT behavior for the main branches, e.g.:
```ts
import { handleSingleMessage } from "../../src/bot/middleware/relay/singleMessageProcessor";

describe("handleSingleMessage (characterization)", () => {
  it("enqueues a relay job for a valid text message and echoes to sender", async () => {
    // arrange: mocked ctx + collaborators per repo's existing relay test patterns
    // act: await handleSingleMessage(...)
    // assert: relay enqueue called with expected args; sender echo path hit
  });

  it("does not enqueue when duplicate detection rejects the message", async () => {
    // assert: enqueue NOT called
  });

  it("blocks/handles a spam-scoring message per current thresholds", async () => {
    // assert: current observable outcome
  });
});
```
Fill the arrange/act/assert with real mocks matching the repo. Cover at minimum: happy path, duplicate-rejected, spam-rejected, and one quota/guard branch.

- [ ] **Step 3: Run the tests against the UNCHANGED function — they must PASS**

Run: `npx jest tests/relay/singleMessageProcessor.characterization.test.ts`
Expected: PASS. (Characterization tests describe existing behavior, so they pass before any refactor. If one fails, your assertion was wrong about current behavior — fix the test to match reality, not the code.)

- [ ] **Step 4: Commit the tests alone (locks in the safety net)**

```bash
git add tests/relay/singleMessageProcessor.characterization.test.ts
git commit -m "test(relay): characterization tests for handleSingleMessage before split"
```

- [ ] **Step 5: Decompose into step modules**

Create `src/bot/middleware/relay/singleMessage/` with one module per cohesive step identified in Step 1 (e.g. `guards.ts`, `dedup.ts`, `spamThrottle.ts`, `relayDispatch.ts`, `senderEcho.ts`). Move the corresponding code blocks out of `handleSingleMessage` into named functions, importing shared types from `../types`. `handleSingleMessage` becomes a thin orchestrator that calls them in the same order with the same data. Keep its export and signature identical. Add file headers + inline "why" notes (synced-relay sentinel alias/rank, spam thresholds, ordering constraints).

- [ ] **Step 6: Build**

Run: `npm run build`
Expected: PASS. Resolve circular imports by keeping shared types in `../types`.

- [ ] **Step 7: Re-run the characterization tests — must STILL pass**

Run: `npx jest tests/relay/singleMessageProcessor.characterization.test.ts`
Expected: identical PASS result to Step 3. This proves the decomposition preserved behavior.

- [ ] **Step 8: Confirm file size + full suite**

Run: `wc -l src/bot/middleware/relay/singleMessageProcessor.ts` (expect < 1000), then `npx jest` (expect baseline pass count).

- [ ] **Step 9: Commit**

```bash
git add -A
git commit -m "refactor(relay): decompose handleSingleMessage into single-step modules"
```

---

## Phase 4 — Final verification

### Task 6: Whole-repo sanity check

- [ ] **Step 1: Full build**

Run: `npm run build`
Expected: PASS.

- [ ] **Step 2: Full test suite**

Run: `npx jest`
Expected: same or better pass count than the pre-refactor baseline; zero new failures.

- [ ] **Step 3: Confirm no file over the 1,000-line mandatory-split threshold remains among the targets**

Run:
```bash
wc -l src/queue/*.ts src/bot/services/userArchive/*.ts \
  src/bot/middleware/relay/mediaGroup/processor.ts \
  src/bot/middleware/relay/singleMessageProcessor.ts 2>/dev/null | sort -rn | head
```
Expected: every listed file < 1000 lines.

- [ ] **Step 4: Final commit / ready for merge**

The branch `refactor/maintainability-cleanup` is ready for the maintainer to merge (codeberg remote, manual merge between branches).

---

## Self-Review notes (author)

- **Spec coverage:** Phase 1 = spec Phase 1 (3 deletions ✓). Task 2 = queue split ✓. Task 3 = userArchive split ✓ (shim added to solve the path-resolution gap the spec implied but didn't spell out). Task 4 = mediaGroup processor ✓ (scoped to safe helper extraction to clear the 1k line). Task 5 = tests-first singleMessageProcessor ✓ (matches user decision). Comments called out per touched file ✓.
- **Placeholder scan:** Phase 3 extraction steps necessarily describe MOVES of existing code rather than quoting 600+ lines verbatim; this is intentional for a refactor (the source already exists). All NEW code (headers, barrels, shim, test skeleton) is shown literally.
- **Type consistency:** export names in each split task copied directly from the current files' export maps; barrels use `export *` so no signature can drift.
