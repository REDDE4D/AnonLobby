# Maintainability Cleanup: Dead-Code Removal + Large-File Splits

**Date:** 2026-06-08
**Status:** Design — awaiting review
**Author:** Sebastian (with Claude)

## Goal

Improve maintainability of the AnonLobby bot codebase by (1) deleting confirmed
dead code that no longer runs, and (2) splitting genuinely-large *live* files into
focused modules, adding explanatory comments to every file we touch.

This is a pure refactor: **no behavior changes.** Success = identical runtime
behavior with a smaller, more navigable codebase that `npm run build` accepts.

## Background / Discovery

An initial "split these big files" request surfaced that the two largest source
files were already split — the monoliths are orphaned leftovers from a prior
refactor that the live app no longer imports.

Verification performed (grep across `src`, `tests`, `dist`, `dashboard`,
`package.json`, `ecosystem.config.cjs`):

| File | Lines | Status |
|---|---|---|
| `src/api/routes/userRoutes.ts` | 2,244 | **0 refs — dead.** Live app mounts `routes/users/` (barrel of 8 files). |
| `src/api/routes/moderationRoutes.ts` | 2,089 | **0 refs — dead.** Live app mounts `routes/moderation/` (barrel of 11 files). |
| `src/bot/handlers/callbacks/moderationCallbacks.ts` | 697 | **0 refs — dead.** Superseded by `callbacks/` subdir reorg. |

The live app mounts `./routes/users` and `./routes/moderation` (their `index.ts`
barrels) in `src/api/index.ts:168,171`.

## Scope

### In scope
- Phase 1: delete the 3 confirmed-dead files above.
- Phase 2: split 2 low-risk live files via the barrel pattern.
- Phase 3: split 2 relay-hot-path files (one careful, one tests-first).
- Comments: JSDoc headers + per-export docs + inline "why" notes on every file
  touched.

### Out of scope
- Unrelated refactoring of files we are not already touching.
- Logic/behavior changes of any kind.
- Splitting other 400–800 line files (verified live; left as-is for now).
- Dashboard code (this pass is bot/`src` only).

## Design

### Guiding technique: the barrel split

The existing `src/api/routes/users/` directory is the template. A large file
`foo.ts` becomes a directory `foo/` containing focused modules plus an
`index.ts` that re-exports the public surface. Because the import path
(`from ".../foo"`) resolves to `foo/index.ts`, **every existing importer keeps
working unchanged.** This is the safest way to split without touching call sites.

### Phase 1 — Delete dead code (zero risk)

Delete:
- `src/api/routes/userRoutes.ts`
- `src/api/routes/moderationRoutes.ts`
- `src/bot/handlers/callbacks/moderationCallbacks.ts`

~5,030 lines removed. Verify with `npm run build` (tsc build mode — catches
errors `--noEmit` misses).

### Phase 2 — Split the low-risk pair (barrel pattern)

**`src/queue/index.ts` (1,026 lines, 40 importers, well-tested)** → `src/queue/`:
- `queues.ts` — the 10 `Queue` instances + their shared options/config.
- `enqueue.ts` — the ~13 `enqueue*Job` functions + `EnqueueResult`.
- `management.ts` — `getQueueStats`, `cleanupQueues`, `cancelAllJobsForUser`,
  `cancelRelayJobsForMessage`, `closeQueues`, `QueueStats`.
- `index.ts` — barrel re-exporting the full current public surface.
- (Note: `src/queue/` already contains other files; new modules live alongside;
  the existing `index.ts` is replaced by the barrel.)

**`src/bot/services/userArchiveService.ts` (1,035 lines, 10 importers, tested)**
→ `src/bot/services/userArchive/`:
- `types.ts` — `DeletionReason`, `ArchivedUserData`, `ArchivedUserDataExtended`.
- `archive.ts` — `archiveUser`, `batchArchiveUsers`, `createPrebanArchive`.
- `find.ts` — `findArchivedUser`, `findActivePreban`,
  `findArchivedUserByAlias`, `findArchivedUserByUsername`.
- `restore.ts` — `markArchiveAsRestored`, `unarchiveUser`,
  `restoreArchivedBan`, `restoreArchivedUserByAdmin`.
- `predicates.ts` — `isRestorableReason`, `isReapprovableReason`,
  `isBanArchiveReason`.
- `index.ts` — barrel.

After each split: `npm run build` + run the relevant existing test files.

### Phase 3 — The relay hot path (careful)

**`src/bot/middleware/relay/mediaGroup/processor.ts` (1,194 lines)** — 2 exports
(`handleMediaGroupItem`, `processMediaGroup`) + 7 internal helpers. Extract the
internal helpers into sibling modules (e.g. `helpers/`), keep the two exported
function signatures identical. Verify with existing integration tests
(`tests/mediaGroupRelayRetry.test.ts`, `tests/syncedRelay/integrationFanout.test.ts`)
plus `npm run build`. Higher care: this is on the relay critical path.

**`src/bot/middleware/relay/singleMessageProcessor.ts` (1,072 lines)** — a single
1,000-line `handleSingleMessage` function with **zero direct tests** on the relay
hot path. Approach (user decision: **tests-first**):
1. Write characterization tests that capture current observable behavior of
   `handleSingleMessage` (the seams: validation, dedup/crosspost, spam/throttle,
   relay enqueue, sender echo, mapping persistence).
2. Decompose the function into named step-functions across sibling modules,
   keeping the `handleSingleMessage` export identical.
3. Re-run the characterization tests — they must stay green (proves no behavior
   drift).
4. `npm run build`.

### Comments (every touched file)

- File-level JSDoc header stating the module's single purpose.
- Per-export doc comment: what it does, key params, return.
- Inline **"why" notes** for non-obvious decisions and gotchas, e.g.:
  - static-route-before-`/:id` ordering (already noted in `users/index.ts`),
  - BullMQ queue priority/ordering constraints,
  - archive restore race conditions / SQL-based expiry checks,
  - synced-relay sentinel alias/rank rules in the relay processors.

## Error handling

No new error paths. Preserve every existing try/catch, error code check, and
fail-safe default verbatim during extraction. Moving code ≠ changing it.

## Testing & verification

- **Primary gate:** `npm run build` (full `tsc -b` build mode) must pass after
  every phase. Do **not** gate on `npm run lint` (repo lint config is broken).
- Run the existing test files that touch each split target (listed per phase).
- Phase 3 `singleMessageProcessor`: new characterization tests are the gate.
- Behavioral equivalence is the bar: same exports, same signatures, same logic.

## Risks & mitigations

- **Hot-path regression (relay):** mitigated by barrel pattern (no caller
  changes), tests-first on the untested file, and build verification per phase.
- **Circular imports after splitting:** keep shared types in a `types.ts` leaf
  module; barrels import from leaves, never the reverse.
- **Hidden references to "dead" files:** already verified 0 refs across src/
  tests/dist/dashboard/configs; re-verify with build after deletion.

## Rollout

Phases are independent and ordered by risk (1 → 2 → 3). Each phase is a
self-contained, separately-verifiable unit of work on a feature branch; the
maintainer merges between branches (codeberg remote, manual merge).
