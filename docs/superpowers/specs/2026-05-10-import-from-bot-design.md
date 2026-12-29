# Import Rules / Rejection Reasons From Another Bot

**Date:** 2026-05-10
**Status:** Approved (design)
**Scope:** Dashboard frontend only — no backend, API, or DB changes

## Problem

The dashboard already supports copying rules and rejection reasons **from the currently-viewed bot to another bot** ("push" direction). When the operator is configuring a freshly added bot, they have to navigate away to the source bot, click Copy, and pick the new bot as a target. The natural mental model on a new/empty bot is the inverse: "pull these settings in from bot X."

## Goal

Add a second entry point on the destination bot's view that opens a modal letting the operator pick a **source** bot to import from. Both directions (push and pull) should coexist.

## Non-goals

- No backend changes. The endpoints `POST /api/cross-bot-rules/copy` and `POST /api/cross-bot-rules/copy-rejection-reasons` already accept `sourceBotId` + `targetBotId` symmetrically.
- No new API-client functions. The existing `copyRulesToBot(sourceBotId, targetBotId, replaceExisting)` and `copyRejectionReasonsToBot(...)` are reused with arguments swapped at the call site.
- No abstraction over copy/import modals. Two siblings per content type stays consistent with the existing inline-modal pattern; building a parameterized component for two more variants would be premature.
- No bulk import (multi-source merge). One source at a time, mirroring the existing copy flow.

## User flow

On the destination bot's Rules page (or Rejection Reasons tab):

1. Operator clicks new **"Import from bot…"** button next to the existing **"Copy to bot…"** button.
2. Modal opens listing other connected bots as **source** candidates (current bot omitted).
3. Operator selects a source bot, optionally toggles **"Replace existing"** (now meaning "delete existing rules/reasons on **this** bot first"), and clicks **Import**.
4. Backend call goes out: `copyRulesToBot(pickedSourceId, currentBotId, replaceExisting)`.
5. Result modal shows succeeded/failed counts, with the source-name → target-name banner reading `<picked bot> → <current bot>`.

Empty state ("No other connected bots available") and error display are reused as-is from the existing copy modals.

## Components

### `ImportRulesModal` (inline in `dashboard/src/pages/RulesPage.tsx`)
Mirrors the existing `CopyRulesModal` already in that file. Differences:
- Props receive `currentBotId` + `currentBotName` (target side, fixed) instead of `sourceBotId` + `sourceBotName`.
- The bot-picker list selects the **source**.
- Copy headline + button label say "Import" instead of "Copy".
- The "Replace existing" helper text says "Delete existing rules on this bot first" instead of "…on the target bot first".
- Mutation calls `copyRulesToBot(pickedSourceId, currentBotId, replaceExisting)`.

### `ImportRejectionReasonsModal` (new file: `dashboard/src/components/rejectionReasons/ImportRejectionReasonsModal.tsx`)
Sibling to `CopyRejectionReasonsModal.tsx`. Same prop/label/mutation differences as above, calling `copyRejectionReasonsToBot`.

### Host page wiring
- `RulesPage.tsx`: add `showImportModal` state, an "Import from bot…" button alongside the existing "Copy to bot…" button, and conditionally render `<ImportRulesModal>`.
- `ManageReasonsTab.tsx`: same pattern — `showImportModal` state, button, conditional render of `<ImportRejectionReasonsModal>`.

## Backend (unchanged)

- `POST /api/cross-bot-rules/copy` — already symmetric.
- `POST /api/cross-bot-rules/copy-rejection-reasons` — already symmetric.
- Permission check (`rules.manage` required on **both** bots) carries over to the import direction unchanged. A user without `rules.manage` on the chosen source bot will get a 403 from the backend, surfaced in the modal's error block (same path as today).

## Edge cases / behavior

- **Source bot has no content.** Backend returns `400` with "Source bot has no rules to copy" / similar — surfaces in the existing error block.
- **Replace + import fails midway.** Same partial-failure semantics as existing copy: per-item results returned, summary shown.
- **Permission missing on source.** 403 returned by backend; existing error UI displays it.
- **Network error.** Standard mutation error path; existing error UI handles it.
- **Only one bot connected.** Empty state renders ("No other connected bots available").

## Estimated diff

| File | Lines added |
|------|-------------|
| `dashboard/src/pages/RulesPage.tsx` (button + state + inline `ImportRulesModal`) | ~150 |
| `dashboard/src/components/rejectionReasons/ImportRejectionReasonsModal.tsx` (new) | ~150 |
| `dashboard/src/components/rejectionReasons/ManageReasonsTab.tsx` (button + state) | ~15 |

No deletions, no migrations, no version-bump required beyond the standard patch bump for the change.

## Testing

- Manual: on a freshly added bot, open Rules → click "Import from bot…" → pick a source → verify rules appear; repeat with "Replace existing" checked; verify error path by picking a bot the user lacks `rules.manage` on.
- Same flow for Rejection Reasons.
- No automated tests exist for the existing copy modals; not adding new ones for symmetry.
