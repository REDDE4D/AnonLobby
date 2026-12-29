# Import Rules / Rejection Reasons From Another Bot — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an "Import from another bot" entry point on the Rules page and the Rejection Reasons tab so the operator can pull configuration into the currently-viewed bot from a chosen source bot, mirroring the existing "Copy to bot" push direction.

**Architecture:** Frontend-only addition. The existing backend endpoints (`POST /api/cross-bot-rules/copy` and `POST /api/cross-bot-rules/copy-rejection-reasons`) already accept `sourceBotId` + `targetBotId` symmetrically and check `rules.manage` permission on both bots, so the import flow reuses them with arguments swapped. Two new modal components mirror the existing two copy modals; no new API client functions, no abstraction layer.

**Tech Stack:** React 18, TypeScript, @tanstack/react-query, Tailwind CSS. Dashboard build via `tsc -b && vite build` from `dashboard/`.

**Spec:** [docs/superpowers/specs/2026-05-10-import-from-bot-design.md](../specs/2026-05-10-import-from-bot-design.md)

**Testing approach:** No automated tests. The existing `CopyRulesModal` and `CopyRejectionReasonsModal` have no unit tests, and the spec deliberately mirrors that pattern to avoid scope creep. Verification is manual (browser) plus `tsc` typecheck via the dashboard build.

---

## File map

| Path | Action | Responsibility |
|------|--------|----------------|
| `dashboard/src/components/rejectionReasons/ImportRejectionReasonsModal.tsx` | **Create** | Sibling modal to `CopyRejectionReasonsModal` for the import direction |
| `dashboard/src/components/rejectionReasons/ManageReasonsTab.tsx` | **Modify** | Add "Import from Bot" button + `showImportModal` state + render `<ImportRejectionReasonsModal>` |
| `dashboard/src/pages/RulesPage.tsx` | **Modify** | Add `ImportRulesModal` inline component + "Import from Bot" button + `showImportModal` state + render |
| `package.json` | **Modify** | Patch-bump version |

The two host pages already host their copy modals (one inline, one imported). The import modals follow the same pattern per file.

---

## Task 1: Create `ImportRejectionReasonsModal` component

**Files:**
- Create: `dashboard/src/components/rejectionReasons/ImportRejectionReasonsModal.tsx`

This mirrors [CopyRejectionReasonsModal.tsx](../../../dashboard/src/components/rejectionReasons/CopyRejectionReasonsModal.tsx) with three differences:
- Props expose `currentBotId` + `currentBotName` (the **target**, fixed) instead of `sourceBotId` + `sourceBotName`.
- The bot picker selects the **source** (`sourceBotId` state).
- The mutation calls `copyRejectionReasonsToBot(sourceBotId, currentBotId, replaceExisting)` — note source first, current bot as target.
- Labels say "Import" instead of "Copy"; the replace-existing helper text says "Delete existing reasons on this bot first".

The empty-state branch ("No other connected bots available") and the result-view branch are functionally identical to the copy modal, just with different headlines.

- [ ] **Step 1: Create the file with the full component**

Write to `dashboard/src/components/rejectionReasons/ImportRejectionReasonsModal.tsx`:

```tsx
import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { copyRejectionReasonsToBot } from '../../api/client';

export function ImportRejectionReasonsModal({
 currentBotId,
 currentBotName,
 otherBots,
 onClose,
}: {
 currentBotId: string;
 currentBotName: string;
 otherBots: { id: string; name: string; lobbyName?: string; status: string }[];
 onClose: () => void;
}) {
 const [sourceBotId, setSourceBotId] = useState('');
 const [replaceExisting, setReplaceExisting] = useState(false);
 const [result, setResult] = useState<{ summary: { total: number; succeeded: number; failed: number }; results: { text: string; success: boolean; error?: string }[]; sourceBotName: string; targetBotName: string } | null>(null);

 const importMutation = useMutation({
 mutationFn: () => copyRejectionReasonsToBot(sourceBotId, currentBotId, replaceExisting),
 onSuccess: (data) => setResult(data),
 });

 if (otherBots.length === 0) {
 return (
 <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center z-50">
 <div className="glass-panel rounded-2xl shadow-2xl max-w-md w-full mx-4 p-6">
 <h3 className="text-[17px] font-semibold text-[var(--color-text-primary)] mb-3">Import Rejection Reasons</h3>
 <p className="text-[14px] text-[var(--color-text-secondary)]">No other connected bots available.</p>
 <div className="flex justify-end mt-5">
 <button onClick={onClose} className="px-4 py-2.5 text-[14px] font-medium text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-tertiary)] rounded-xl transition-colors">Close</button>
 </div>
 </div>
 </div>
 );
 }

 if (result) {
 return (
 <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center z-50">
 <div className="glass-panel rounded-2xl shadow-2xl max-w-md w-full mx-4 p-6">
 <h3 className="text-[17px] font-semibold text-[var(--color-text-primary)] mb-4">
 {result.summary.failed === 0 ? 'Reasons Imported' : 'Import Complete'}
 </h3>
 <div className="flex items-center gap-3 mb-4">
 <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${result.summary.failed === 0 ? 'bg-green-500/10' : 'bg-amber-500/10'}`}>
 {result.summary.failed === 0 ? (
 <svg className="w-6 h-6 text-green-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" /></svg>
 ) : (
 <svg className="w-6 h-6 text-amber-500" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
 )}
 </div>
 <div>
 <p className="text-[14px] text-[var(--color-text-primary)]">
 <span className="font-semibold">{result.summary.succeeded}</span> of {result.summary.total} reasons imported
 </p>
 <p className="text-[12px] text-[var(--color-text-tertiary)]">{result.sourceBotName} → {result.targetBotName}</p>
 </div>
 </div>
 {result.summary.failed > 0 && (
 <div className="space-y-1.5 mb-4 max-h-40 overflow-y-auto">
 {result.results.filter(r => !r.success).map((r, i) => (
 <div key={i} className="px-3 py-2 bg-red-500/10 rounded-lg">
 <span className="text-[13px] text-red-400">{r.text}: {r.error}</span>
 </div>
 ))}
 </div>
 )}
 <div className="flex justify-end">
 <button onClick={onClose} className="px-5 py-2.5 text-[14px] font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-xl transition-colors">Done</button>
 </div>
 </div>
 </div>
 );
 }

 return (
 <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center z-50">
 <div className="glass-panel rounded-2xl shadow-2xl max-w-md w-full mx-4 p-6">
 <h3 className="text-[17px] font-semibold text-[var(--color-text-primary)] mb-1">Import Rejection Reasons</h3>
 <p className="text-[13px] text-[var(--color-text-secondary)] mb-5">
 Import active reasons into <span className="font-medium text-[var(--color-text-primary)]">{currentBotName}</span> from another bot
 </p>

 <div className="mb-4">
 <label className="block text-[13px] text-[var(--color-text-secondary)] mb-2">Source Bot</label>
 <div className="space-y-2">
 {otherBots.map((bot) => (
 <button
 key={bot.id}
 onClick={() => setSourceBotId(bot.id)}
 className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl border text-left transition-all ${
 sourceBotId === bot.id
 ? 'border-blue-500 bg-blue-500/10'
 : 'border-[var(--color-border-default)] hover:bg-[var(--color-surface-tertiary)]'
 }`}
 >
 <div className={`w-2.5 h-2.5 rounded-full shrink-0 ${sourceBotId === bot.id ? 'bg-blue-500' : 'bg-[var(--color-border-strong)]'}`} />
 <span className="text-[14px] text-[var(--color-text-primary)] font-medium">{bot.lobbyName || bot.name}</span>
 </button>
 ))}
 </div>
 </div>

 <label className="flex items-center gap-3 px-4 py-3 rounded-xl bg-[var(--color-surface-secondary)] mb-5 cursor-pointer">
 <input
 type="checkbox"
 checked={replaceExisting}
 onChange={(e) => setReplaceExisting(e.target.checked)}
 className="w-4 h-4 rounded border-[var(--color-border-strong)] text-blue-600 focus:ring-blue-500/40"
 />
 <div>
 <span className="text-[14px] text-[var(--color-text-primary)] font-medium">Replace existing reasons</span>
 <p className="text-[12px] text-[var(--color-text-tertiary)]">Delete existing reasons on this bot first</p>
 </div>
 </label>

 {importMutation.isError && (
 <div className="bg-red-500/10 border border-red-500/20 rounded-xl p-3 mb-4">
 <p className="text-[13px] text-red-400">
 {(importMutation.error as any)?.response?.data?.error || 'Failed to import reasons'}
 </p>
 </div>
 )}

 <div className="flex gap-3 justify-end">
 <button onClick={onClose} disabled={importMutation.isPending} className="px-5 py-2.5 text-[14px] font-medium text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-tertiary)] rounded-xl transition-colors">Cancel</button>
 <button
 onClick={() => importMutation.mutate()}
 disabled={!sourceBotId || importMutation.isPending}
 className="px-5 py-2.5 text-[14px] font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-xl transition-colors disabled:opacity-50"
 >
 {importMutation.isPending ? 'Importing...' : 'Import Reasons'}
 </button>
 </div>
 </div>
 </div>
 );
}
```

- [ ] **Step 2: Verify the file typechecks**

Run from the repo root:

```bash
cd dashboard && npx tsc -b
```

Expected: exits 0 with no errors. The new file should compile cleanly because all imports (`useState`, `useMutation`, `copyRejectionReasonsToBot`) already exist in the codebase and `copyRejectionReasonsToBot` already accepts `(sourceBotId, targetBotId, replaceExisting)`.

If you see "Cannot find module" — confirm the file path is exactly `dashboard/src/components/rejectionReasons/ImportRejectionReasonsModal.tsx` and that `copyRejectionReasonsToBot` is exported from `dashboard/src/api/client.ts` (it is — line 126 re-exports from `moderationApi.ts`).

- [ ] **Step 3: Commit**

```bash
git add dashboard/src/components/rejectionReasons/ImportRejectionReasonsModal.tsx
git commit -m "feat(dashboard): add ImportRejectionReasonsModal component"
```

---

## Task 2: Wire `ImportRejectionReasonsModal` into `ManageReasonsTab`

**Files:**
- Modify: `dashboard/src/components/rejectionReasons/ManageReasonsTab.tsx`

We need three edits in this file:
1. Import the new modal (line 13 area, alongside `CopyRejectionReasonsModal`).
2. Add `showImportModal` useState (line 23 area, alongside `showCopyModal`).
3. Add the "Import from Bot" button in the header actions row (line 92–114) and the modal render (line 360–368).

The Import button is gated on `isMultiBot` only — *not* on `reasons.length > 0` (importing makes sense precisely when local reasons are empty). The modal itself handles the "no other connected bots" empty state.

- [ ] **Step 1: Add the import**

Find the existing line in `dashboard/src/components/rejectionReasons/ManageReasonsTab.tsx`:

```tsx
import { CopyRejectionReasonsModal } from './CopyRejectionReasonsModal';
```

Replace with:

```tsx
import { CopyRejectionReasonsModal } from './CopyRejectionReasonsModal';
import { ImportRejectionReasonsModal } from './ImportRejectionReasonsModal';
```

- [ ] **Step 2: Add the state**

Find:

```tsx
 const [showCopyModal, setShowCopyModal] = useState(false);
```

Replace with:

```tsx
 const [showCopyModal, setShowCopyModal] = useState(false);
 const [showImportModal, setShowImportModal] = useState(false);
```

- [ ] **Step 3: Add the button**

Find the existing Copy-to-Bot button block (the `{isMultiBot && reasons.length > 0 && (...)}` branch in the header `<div className="flex items-center gap-2">`):

```tsx
 {isMultiBot && reasons.length > 0 && (
 <button
 onClick={() => setShowCopyModal(true)}
 className="flex items-center gap-2 px-4 py-2.5 border border-[var(--color-border-default)] text-[var(--color-text-secondary)] rounded-xl hover:bg-[var(--color-surface-tertiary)] transition-colors text-[14px] font-medium"
 >
 <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7v8a2 2 0 002 2h6M8 7V5a2 2 0 012-2h4.586a1 1 0 01.707.293l4.414 4.414a1 1 0 01.293.707V15a2 2 0 01-2 2h-2M8 7H6a2 2 0 00-2 2v10a2 2 0 002 2h8a2 2 0 002-2v-2" />
 </svg>
 Copy to Bot
 </button>
 )}
```

Replace with (adds the Import button immediately after, sharing the same conditional gate so they appear/disappear together — but Import only requires `isMultiBot`, no rules count):

```tsx
 {isMultiBot && reasons.length > 0 && (
 <button
 onClick={() => setShowCopyModal(true)}
 className="flex items-center gap-2 px-4 py-2.5 border border-[var(--color-border-default)] text-[var(--color-text-secondary)] rounded-xl hover:bg-[var(--color-surface-tertiary)] transition-colors text-[14px] font-medium"
 >
 <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7v8a2 2 0 002 2h6M8 7V5a2 2 0 012-2h4.586a1 1 0 01.707.293l4.414 4.414a1 1 0 01.293.707V15a2 2 0 01-2 2h-2M8 7H6a2 2 0 00-2 2v10a2 2 0 002 2h8a2 2 0 002-2v-2" />
 </svg>
 Copy to Bot
 </button>
 )}
 {isMultiBot && (
 <button
 onClick={() => setShowImportModal(true)}
 className="flex items-center gap-2 px-4 py-2.5 border border-[var(--color-border-default)] text-[var(--color-text-secondary)] rounded-xl hover:bg-[var(--color-surface-tertiary)] transition-colors text-[14px] font-medium"
 >
 <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2M7 10l5 5m0 0l5-5m-5 5V3" />
 </svg>
 Import from Bot
 </button>
 )}
```

(The `<svg>` path is a standard Heroicons download/inbox-down arrow, distinct from the duplicate icon used for Copy.)

- [ ] **Step 4: Add the modal render**

Find the existing copy-modal render block at the bottom of the JSX:

```tsx
 {/* Copy Rejection Reasons Modal */}
 {showCopyModal && currentBot && (
 <CopyRejectionReasonsModal
 sourceBotId={currentBot.id}
 sourceBotName={currentBot.lobbyName || currentBot.name}
 reasonsCount={activeCount}
 otherBots={bots.filter(b => b.id !== currentBot.id && b.status === 'connected')}
 onClose={() => setShowCopyModal(false)}
 />
 )}
```

Replace with (adds the Import modal render directly below):

```tsx
 {/* Copy Rejection Reasons Modal */}
 {showCopyModal && currentBot && (
 <CopyRejectionReasonsModal
 sourceBotId={currentBot.id}
 sourceBotName={currentBot.lobbyName || currentBot.name}
 reasonsCount={activeCount}
 otherBots={bots.filter(b => b.id !== currentBot.id && b.status === 'connected')}
 onClose={() => setShowCopyModal(false)}
 />
 )}

 {/* Import Rejection Reasons Modal */}
 {showImportModal && currentBot && (
 <ImportRejectionReasonsModal
 currentBotId={currentBot.id}
 currentBotName={currentBot.lobbyName || currentBot.name}
 otherBots={bots.filter(b => b.id !== currentBot.id && b.status === 'connected')}
 onClose={() => {
 setShowImportModal(false);
 queryClient.invalidateQueries({ queryKey: ['rejection-reasons-all'] });
 queryClient.invalidateQueries({ queryKey: ['rejection-reason-stats'] });
 }}
 />
 )}
```

The `onClose` callback invalidates the relevant queries so newly-imported reasons appear in the list immediately. (`queryClient` is already in scope at line 16: `const queryClient = useQueryClient();`.)

- [ ] **Step 5: Verify typecheck**

Run:

```bash
cd dashboard && npx tsc -b
```

Expected: exits 0.

- [ ] **Step 6: Commit**

```bash
git add dashboard/src/components/rejectionReasons/ManageReasonsTab.tsx
git commit -m "feat(dashboard): wire Import Rejection Reasons button into ManageReasonsTab"
```

---

## Task 3: Add `ImportRulesModal` and wire into `RulesPage`

**Files:**
- Modify: `dashboard/src/pages/RulesPage.tsx`

The existing `CopyRulesModal` is defined inline in this same file (line 314 onward). The new `ImportRulesModal` follows the same pattern: defined inline below `CopyRulesModal`, wired into the page header buttons, and rendered conditionally. Four edits:

1. Add `showImportModal` state (~line 28).
2. Add "Import from Bot" button in the header actions (~line 113–123).
3. Add `<ImportRulesModal>` render (~line 300–309).
4. Add the `ImportRulesModal` function definition below `CopyRulesModal` (after line 484).

- [ ] **Step 1: Add the state**

Find:

```tsx
 const [showCopyModal, setShowCopyModal] = useState(false);
```

Replace with:

```tsx
 const [showCopyModal, setShowCopyModal] = useState(false);
 const [showImportModal, setShowImportModal] = useState(false);
```

- [ ] **Step 2: Add the button**

Find the existing Copy-to-Bot button block in the `actions={...}` prop:

```tsx
 {isMultiBot && rules.length > 0 && (
 <button
 onClick={() => setShowCopyModal(true)}
 className="flex items-center gap-2 px-4 py-2.5 border border-[var(--color-border-default)] text-[var(--color-text-secondary)] rounded-xl hover:bg-[var(--color-surface-tertiary)] transition-colors text-[14px] font-medium"
 >
 <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7v8a2 2 0 002 2h6M8 7V5a2 2 0 012-2h4.586a1 1 0 01.707.293l4.414 4.414a1 1 0 01.293.707V15a2 2 0 01-2 2h-2M8 7H6a2 2 0 00-2 2v10a2 2 0 002 2h8a2 2 0 002-2v-2" />
 </svg>
 Copy to Bot
 </button>
 )}
```

Replace with:

```tsx
 {isMultiBot && rules.length > 0 && (
 <button
 onClick={() => setShowCopyModal(true)}
 className="flex items-center gap-2 px-4 py-2.5 border border-[var(--color-border-default)] text-[var(--color-text-secondary)] rounded-xl hover:bg-[var(--color-surface-tertiary)] transition-colors text-[14px] font-medium"
 >
 <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7v8a2 2 0 002 2h6M8 7V5a2 2 0 012-2h4.586a1 1 0 01.707.293l4.414 4.414a1 1 0 01.293.707V15a2 2 0 01-2 2h-2M8 7H6a2 2 0 00-2 2v10a2 2 0 002 2h8a2 2 0 002-2v-2" />
 </svg>
 Copy to Bot
 </button>
 )}
 {isMultiBot && (
 <button
 onClick={() => setShowImportModal(true)}
 className="flex items-center gap-2 px-4 py-2.5 border border-[var(--color-border-default)] text-[var(--color-text-secondary)] rounded-xl hover:bg-[var(--color-surface-tertiary)] transition-colors text-[14px] font-medium"
 >
 <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2M7 10l5 5m0 0l5-5m-5 5V3" />
 </svg>
 Import from Bot
 </button>
 )}
```

- [ ] **Step 3: Add the modal render**

Find the existing copy-modal render:

```tsx
 {/* Copy Rules Modal */}
 {showCopyModal && currentBot && (
 <CopyRulesModal
 sourceBotId={currentBot.id}
 sourceBotName={currentBot.lobbyName || currentBot.name}
 rulesCount={rules.length}
 otherBots={bots.filter(b => b.id !== currentBot.id && b.status === 'connected')}
 onClose={() => setShowCopyModal(false)}
 />
 )}
```

Replace with:

```tsx
 {/* Copy Rules Modal */}
 {showCopyModal && currentBot && (
 <CopyRulesModal
 sourceBotId={currentBot.id}
 sourceBotName={currentBot.lobbyName || currentBot.name}
 rulesCount={rules.length}
 otherBots={bots.filter(b => b.id !== currentBot.id && b.status === 'connected')}
 onClose={() => setShowCopyModal(false)}
 />
 )}

 {/* Import Rules Modal */}
 {showImportModal && currentBot && (
 <ImportRulesModal
 currentBotId={currentBot.id}
 currentBotName={currentBot.lobbyName || currentBot.name}
 otherBots={bots.filter(b => b.id !== currentBot.id && b.status === 'connected')}
 onClose={() => {
 setShowImportModal(false);
 queryClient.invalidateQueries({ queryKey: ['rules'] });
 }}
 />
 )}
```

The `onClose` invalidates the `['rules']` query so freshly-imported rules render immediately.

- [ ] **Step 4: Add the `ImportRulesModal` function definition**

Find the end of the `CopyRulesModal` function definition (around line 484, the closing `}` after the `return (...);` of `CopyRulesModal`). Add this new component immediately after it, before the `RuleModal` function:

```tsx
function ImportRulesModal({
 currentBotId,
 currentBotName,
 otherBots,
 onClose,
}: {
 currentBotId: string;
 currentBotName: string;
 otherBots: { id: string; name: string; lobbyName?: string; status: string }[];
 onClose: () => void;
}) {
 const [sourceBotId, setSourceBotId] = useState('');
 const [replaceExisting, setReplaceExisting] = useState(false);
 const [result, setResult] = useState<CopyRulesResult | null>(null);

 const importMutation = useMutation({
 mutationFn: () => copyRulesToBot(sourceBotId, currentBotId, replaceExisting),
 onSuccess: (data) => setResult(data),
 });

 if (otherBots.length === 0) {
 return (
 <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center z-50">
 <div className="glass-panel rounded-2xl shadow-2xl max-w-md w-full mx-4 p-6">
 <h3 className="text-[17px] font-semibold text-[var(--color-text-primary)] mb-3">Import Rules</h3>
 <p className="text-[14px] text-[var(--color-text-secondary)]">No other connected bots available to import rules from.</p>
 <div className="flex justify-end mt-5">
 <button onClick={onClose} className="px-4 py-2.5 text-[14px] font-medium text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-tertiary)] rounded-xl transition-colors">
 Close
 </button>
 </div>
 </div>
 </div>
 );
 }

 if (result) {
 return (
 <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center z-50">
 <div className="glass-panel rounded-2xl shadow-2xl max-w-md w-full mx-4 p-6">
 <h3 className="text-[17px] font-semibold text-[var(--color-text-primary)] mb-4">
 {result.summary.failed === 0 ? 'Rules Imported' : 'Import Complete'}
 </h3>

 <div className="flex items-center gap-3 mb-4">
 <div className={`w-10 h-10 rounded-xl flex items-center justify-center ${
 result.summary.failed === 0
 ? 'bg-green-500/10'
 : 'bg-amber-500/10'
 }`}>
 {result.summary.failed === 0 ? (
 <svg className="w-6 h-6 text-green-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
 </svg>
 ) : (
 <svg className="w-6 h-6 text-amber-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
 </svg>
 )}
 </div>
 <div>
 <p className="text-[14px] text-[var(--color-text-primary)]">
 <span className="font-semibold">{result.summary.succeeded}</span> of {result.summary.total} rules imported
 </p>
 <p className="text-[12px] text-[var(--color-text-tertiary)]">
 {result.sourceBotName} → {result.targetBotName}
 </p>
 </div>
 </div>

 {result.summary.failed > 0 && (
 <div className="space-y-1.5 mb-4 max-h-40 overflow-y-auto">
 {result.results.filter(r => !r.success).map((r) => (
 <div key={r.ruleNumber} className="flex items-center gap-2 px-3 py-2 bg-red-500/10 rounded-lg">
 <span className="text-[13px] text-red-400">
 #{r.ruleNumber} {r.title}: {r.error}
 </span>
 </div>
 ))}
 </div>
 )}

 <div className="flex justify-end">
 <button onClick={onClose} className="px-5 py-2.5 text-[14px] font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-xl transition-colors">
 Done
 </button>
 </div>
 </div>
 </div>
 );
 }

 return (
 <div className="fixed inset-0 bg-black/40 backdrop-blur-sm flex items-center justify-center z-50">
 <div className="glass-panel rounded-2xl shadow-2xl max-w-md w-full mx-4 p-6">
 <h3 className="text-[17px] font-semibold text-[var(--color-text-primary)] mb-1">Import Rules from Another Bot</h3>
 <p className="text-[13px] text-[var(--color-text-secondary)] mb-5">
 Import rules into <span className="font-medium text-[var(--color-text-primary)]">{currentBotName}</span> from another bot
 </p>

 {/* Source bot selector */}
 <div className="mb-4">
 <label className="block text-[13px] text-[var(--color-text-secondary)] mb-2">Source Bot</label>
 <div className="space-y-2">
 {otherBots.map((bot) => (
 <button
 key={bot.id}
 onClick={() => setSourceBotId(bot.id)}
 className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl border text-left transition-all ${
 sourceBotId === bot.id
 ? 'border-blue-500 bg-blue-500/10'
 : 'border-[var(--color-border-default)] hover:bg-[var(--color-surface-tertiary)]'
 }`}
 >
 <div className={`w-2.5 h-2.5 rounded-full shrink-0 ${
 sourceBotId === bot.id ? 'bg-blue-500' : 'bg-[var(--color-border-strong)]'
 }`} />
 <span className="text-[14px] text-[var(--color-text-primary)] font-medium">
 {bot.lobbyName || bot.name}
 </span>
 </button>
 ))}
 </div>
 </div>

 {/* Replace option */}
 <label className="flex items-center gap-3 px-4 py-3 rounded-xl bg-[var(--color-surface-secondary)] mb-5 cursor-pointer">
 <input
 type="checkbox"
 checked={replaceExisting}
 onChange={(e) => setReplaceExisting(e.target.checked)}
 className="w-4 h-4 rounded border-[var(--color-border-strong)] text-blue-600 focus:ring-blue-500/40"
 />
 <div>
 <span className="text-[14px] text-[var(--color-text-primary)] font-medium">Replace existing rules</span>
 <p className="text-[12px] text-[var(--color-text-tertiary)]">Delete all rules on this bot before importing</p>
 </div>
 </label>

 {importMutation.isError && (
 <div className="bg-red-500/10 border border-red-500/20 rounded-xl p-3 mb-4">
 <p className="text-[13px] text-red-400">
 {(importMutation.error as any)?.response?.data?.error || 'Failed to import rules'}
 </p>
 </div>
 )}

 {/* Actions */}
 <div className="flex gap-3 justify-end">
 <button
 onClick={onClose}
 disabled={importMutation.isPending}
 className="px-5 py-2.5 text-[14px] font-medium text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-tertiary)] rounded-xl transition-colors"
 >
 Cancel
 </button>
 <button
 onClick={() => importMutation.mutate()}
 disabled={!sourceBotId || importMutation.isPending}
 className="px-5 py-2.5 text-[14px] font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-xl transition-colors disabled:opacity-50"
 >
 {importMutation.isPending ? 'Importing...' : 'Import Rules'}
 </button>
 </div>
 </div>
 </div>
 );
}
```

No new imports are needed — `useState`, `useMutation`, `copyRulesToBot`, and `CopyRulesResult` are already imported at the top of `RulesPage.tsx` (lines 1–13) for use by `CopyRulesModal`.

- [ ] **Step 5: Verify typecheck**

Run:

```bash
cd dashboard && npx tsc -b
```

Expected: exits 0.

- [ ] **Step 6: Commit**

```bash
git add dashboard/src/pages/RulesPage.tsx
git commit -m "feat(dashboard): add ImportRulesModal and wire Import button into RulesPage"
```

---

## Task 4: Manual verification in the browser

**Files:** none

The dashboard dev server runs from `dashboard/` via `npm run dev:all` (concurrently runs Vite and the API server). Verify the new flow end-to-end against a real local dashboard with at least two connected bots.

- [ ] **Step 1: Start dashboard dev mode**

From the repo root:

```bash
cd dashboard && npm run dev:all
```

Expected: Vite log line like `Local: http://localhost:5173/` appears, and the API server logs `[Dashboard] Listening on …`. Open the printed URL in a browser.

If only one bot is registered in the dashboard, the new buttons won't render (gated on `isMultiBot`). Either register a second bot via the dashboard, or temporarily test against a multi-bot environment.

- [ ] **Step 2: Verify Rules page**

In the browser:

1. Switch to the bot you want to import *into* using the bot switcher.
2. Navigate to **Rules**.
3. Confirm an **"Import from Bot"** button appears next to the existing **"Copy to Bot"** button (or alone, if the current bot has no rules — Copy-to-Bot is gated on `rules.length > 0`).
4. Click **Import from Bot**. The modal should open, listing all other connected bots as **Source Bot** candidates.
5. Pick a source bot. The Import button enables.
6. Click **Import Rules** without checking "Replace existing". Confirm the result modal appears with `<source bot> → <current bot>` and a count.
7. Click **Done**. The Rules list should now show the imported rules (the `onClose` invalidates the `['rules']` query).
8. Click **Import from Bot** again, this time checking **Replace existing rules**. Pick the same source. Confirm the existing rules are deleted first and re-imported.

Edge cases to spot-check:
- If the source bot has no rules: backend returns 400, error block shows "Source bot has no rules to copy".
- If the dashboard user lacks `rules.manage` permission on the source bot: backend returns 403, error block shows the message.

- [ ] **Step 3: Verify Rejection Reasons tab**

In the browser:

1. Navigate to the **Rejection Reasons** page → **Manage** tab.
2. Confirm an **"Import from Bot"** button appears.
3. Open the modal, pick a source bot, click **Import Reasons** without replace.
4. Click **Done**. The reasons list and stats should refresh to show imported reasons.
5. Repeat with **Replace existing reasons** checked.

- [ ] **Step 4: Stop dev server**

`Ctrl+C` in the terminal running `npm run dev:all`. No commit for this task — it's verification only.

---

## Task 5: Bump version and commit

**Files:**
- Modify: `package.json`

Per CLAUDE.md, every fix or update bumps the version. This is a small UI feature (additive, no breaking changes) — patch bump.

- [ ] **Step 1: Bump the version**

Find:

```json
 "version": "3.24.5",
```

Replace with:

```json
 "version": "3.24.6",
```

- [ ] **Step 2: Commit**

```bash
git add package.json
git commit -m "chore: bump version to 3.24.6 for import-from-bot feature"
```

---

## Final checklist

After all tasks are committed:

- [ ] `git log --oneline | head -5` shows three feature commits + one version bump
- [ ] `cd dashboard && npx tsc -b` exits 0
- [ ] Manual browser test of both Rules and Rejection Reasons import flows succeeded
- [ ] No backend files were touched (the spec is explicit: frontend-only)
