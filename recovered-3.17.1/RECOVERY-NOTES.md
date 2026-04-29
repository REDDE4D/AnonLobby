# 3.17.1 Source Recovery

The original TypeScript source for v3.17.1 (currently deployed to all 13 production
instances) was lost. It was never committed to git, never backed up, and the build
artifacts on the server (`dist/`) are the only surviving copy.

This directory is a best-effort reconstruction. **It is a starting point, not a finished
product.** Some manual work is needed before this can replace `src/`.

## What was on the local machine when recovery started

| Location | Version | State |
|---|---|---|
| Latest commit on `main` (reachable) | 1.81.0 | commit `1f212a5` |
| Latest dangling commit anywhere | 3.15.0 | commit `3c09020` (2026-04-26) |
| Local `src/` (uncommitted working tree) | 3.16.0 | — |
| Server `dist/` on all instances | 3.17.1 | compiled JS only |

`.git/HEAD` and `.git/config` were missing. They have been reconstructed.
The 3.16.0 → 3.17.1 changes existed only as compiled output on the server.

## What this directory contains

```
recovered-3.17.1/
├── src/                    Reconstructed 3.17.1 source
│   ├── …                   (everything from local src/ at 3.16.0, modified as below)
│   ├── bot/middleware/relay/conversationBoost.ts            ⇐ NEW (decompiled)
│   ├── bot/handlers/callbacks/admin/systemControl/          ⇐ NEW directory (decompiled)
│   │   ├── index.ts
│   │   ├── coreControl.ts
│   │   ├── maintenanceControl.ts
│   │   ├── queueControl.ts
│   │   ├── ratingsControl.ts
│   │   └── restrictionControl.ts
│   ├── bot/handlers/callbacks/admin/systemControl.ts        ⇐ DELETED (was at 3.16.0)
│   └── bot/handlers/moderation/admin/ticketArchiveCommands.ts ⇐ DELETED (was at 3.16.0)
│
├── _diffs/                 25 unified diffs of compiled JS (3.16.0 → 3.17.1)
│                           → use these to port small/surgical changes back into the
│                             original TypeScript files
│
├── _decompiled/            Full decompiled TS for the 25 modified files
│                           → use these as a reference when the diff is large or
│                             when you want to see the full 3.17.1 logic
│
└── RECOVERY-NOTES.md       (this file)
```

## Summary of changes 3.16.0 → 3.17.1

**+7 added files** (decompiled and placed in `src/`):
- `bot/middleware/relay/conversationBoost.ts` — new `reorderForConversation()` function
- `bot/handlers/callbacks/admin/systemControl/{index,coreControl,maintenanceControl,queueControl,ratingsControl,restrictionControl}.ts` — split of the old 1214-line `systemControl.ts`

**−2 removed files** (deleted from `src/`):
- `bot/handlers/callbacks/admin/systemControl.ts` (replaced by directory above)
- `bot/handlers/moderation/admin/ticketArchiveCommands.ts` (used `telegraf` which is no longer a dependency)

**~25 modified files** (LEFT AT 3.16.0; you must port the changes — see `_diffs/`):

### Theme A: thread `is_whitelisted` through topic-sync calls (small, mechanical)
| File | Change |
|---|---|
| `bot/handlers/callbacks/approval/approveFlow.ts` | +1/-1 |
| `bot/handlers/callbacks/approval/bulkOperations.ts` | +1/-1 |
| `bot/handlers/callbacks/admin/userManagement.ts` | +1/-1 |
| `bot/handlers/callbacks/didYouMeanCallbacks.ts` | +1/-1 |
| `bot/handlers/commands/aliasHandler.ts` | +1/-1 |
| `bot/handlers/commands/socialCommands.ts` | +1/-1 |
| `bot/handlers/moderation/admin/userManagement.ts` | +3/-3 |
| `bot/handlers/moderation/userModeration/banCommand.ts` | +3/-3 |
| `api/routes/users/userModerationRoutes.ts` | +1/-1 |
| `bot/handlers/commands/user/startCommand.ts` | +2/-2 |
| `workers/processors/admin/lobbyTopicSyncProcessor.ts` | +3/-3 |
| `workers/processors/admin/topicRenewalProcessor.ts` | +3/-3 |

These all add `user.is_whitelisted` (or similar) as a new last argument to
`syncAllTopicsForUser` / `syncTopicsIfEnabled`. Mechanical to port.

### Theme B: integrate `conversationBoost` into the relay pipeline (medium)
| File | Change |
|---|---|
| `bot/middleware/relay/index.ts` | +17/-19 |
| `bot/middleware/relay/singleMessageProcessor.ts` | +29/-2 |
| `bot/middleware/relay/mediaGroup/processor.ts` | +8/-1 |
| `bot/middleware/relay/mediaGroup/relay.ts` | +28/-3 |
| `bot/services/user/recipientFilter.ts` | +2/-1 |
| `bot/services/chainParticipantsService.ts` | +9/-0 (pure additions) |

These call `reorderForConversation()` (from the new `conversationBoost.ts`) on
the recipient list to give boosted users priority within each role tier.

### Theme C: dashboard / API improvements (larger, refactor-style)
| File | Change |
|---|---|
| `api/routes/users/archiveRoutes.ts` | +166/-76 (significant refactor) |
| `api/routes/federationRoutes.ts` | +75/-46 |
| `api/routes/systemRoutes.ts` | +33/-0 (pure additions) |
| `api/routes/userRoutes.ts` | +30/-15 |
| `api/routes/users/userListRoutes.ts` | +15/-3 |
| `bot/services/mediaService.ts` | +15/-2 |
| `bot/handlers/callbacks/shared/mediaRelay.ts` | +3/-6 |

For these, the unified diff in `_diffs/` is the best starting point. For
`archiveRoutes` and `federationRoutes`, consider replacing the file outright
with the decompiled version in `_decompiled/` and restoring types manually —
the diff is too large to apply by hand cleanly.

## How to use this recovery to get back to 3.17.1 source

1. **Inspect the new files** in `src/bot/middleware/relay/conversationBoost.ts` and
   `src/bot/handlers/callbacks/admin/systemControl/`. They were auto-decompiled —
   you'll need to:
   - Add type annotations (parameters, return types, generics)
   - Verify the imports resolve in your codebase
   - Re-add any JSDoc that was lost (most was preserved)
   - Match codebase formatting/style

2. **For each modified file in Theme A**, open `_diffs/<file>.diff` and apply
   the change to the corresponding `src/<file>.ts`. These are 1-3 line changes —
   each takes a minute.

3. **For each modified file in Theme B**, the change involves new imports
   (typically `from "./conversationBoost"`) and a call to `reorderForConversation`.
   Port from the diff.

4. **For each modified file in Theme C**, the change is large enough that
   reading `_decompiled/<file>.ts` is faster than applying the diff. Replace
   the file content from `_decompiled/`, then restore type annotations.

5. **Bump `package.json` version** to `3.17.1`.

6. **Build** with `npm run build` and verify the output is functionally equivalent
   to the server's `dist/` (re-run `bash /tmp/real-diff.sh` after updating).

7. **Commit** with a message noting this recovery (`chore(recovery): reconstruct
   v3.16.0 → v3.17.1 from server compiled output`).

## Caveats

- **No tests were preserved** as part of any 3.16.0 → 3.17.1 changes (no test files
  appear in the diff). Real test changes may exist that we cannot recover.
- **Type signatures are guesses.** The decompiler emits `any` (implicit) for
  function parameters. You must restore types — most of them can be inferred from
  the call sites in your existing codebase.
- **JSDoc was preserved** where it survived compilation. Some inline comments
  may have been stripped.
- **Some changes may be tsc-version artifacts**, not source-level changes. The
  25-file set has been filtered to remove obvious false positives (sourcemap
  footer differences, class-field rendering differences) but the diffs may still
  contain a few cosmetic deltas you can ignore.
- **Git was partially reconstructed.** `.git/HEAD` and `.git/config` were
  missing and have been restored to working state. The repo's HEAD is at the
  latest reachable commit on `main`, which is still v1.81.0. Several dangling
  commits exist up to v3.15.0 (visible via `git fsck --dangling`); recovering
  those into proper branches is left to you.

## Files added during recovery (root of repo)

- `tsconfig.json` — was missing locally; created with reasonable defaults so
  `npm run build` works again
- `.git/HEAD`, `.git/config` — reconstructed (were missing)

## Cleanup

You can delete these once recovery is complete:
- `recovered-3.17.1/` (this whole directory)
- `/tmp/anonlobby-remote-dist/` (cached copy of server dist)
- `/tmp/truly-changed.txt`, `/tmp/truly-identical.txt`, `/tmp/dist-diff.txt`,
  `/tmp/real-diff.sh`, `/tmp/gen-diffs.sh`, `/tmp/js-to-ts.sh`, `/tmp/compare-fp*.sh`
