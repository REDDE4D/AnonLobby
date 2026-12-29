# Approval Media Download — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let admins download all media submitted for one pending approval — or several selected approvals — as a single ZIP archive from the dashboard.

**Architecture:** New `GET /api/moderation/approvals/:id/download` and `POST /api/moderation/approvals/download` on the bot HTTP API. Both stream a ZIP via `archiver` directly to the response. ZIP-building logic lives in a separate `approvalDownloadService.ts` module so it can be unit-tested with a mock file fetcher. The dashboard server proxy is extended to pass `application/zip` and `Content-Disposition` through, and the dashboard UI gets per-card + bulk download buttons.

**Tech Stack:** TypeScript, Express, `archiver` (already a dep), `unzipper` (new devDep for tests), Jest + ts-jest, React + axios.

**Spec:** [docs/superpowers/specs/2026-05-21-approval-media-download-design.md](../specs/2026-05-21-approval-media-download-design.md).

---

## File Structure

**Bot (server):**
- Create: `src/api/routes/moderation/approvalDownloadService.ts` — pure logic that takes resolved approval data + an injected file fetcher and writes archive entries + manifest.
- Modify: `src/api/routes/moderation/mediaRoutes.ts` — add two Express handlers that wire the service to the existing media router; also add a small `fetchTelegramFileBuffer` helper that uses the existing `getFilePathFromTelegram` and HTTP/HTTPS streaming pattern already in this file.

**Bot (tests):**
- Create: `tests/api/approvalDownloadService.test.ts` — unit tests for the service (pure ZIP generation with a mock fetcher).
- Create: `tests/api/approvalDownloadRoutes.test.ts` — integration-ish tests for the Express handlers (mocking DB + bot + fetcher), asserts status codes / headers / JSON error bodies for the pre-stream paths.

**Dashboard server:**
- Modify: `dashboard/server/routes/proxyRoutes.ts` — extend `isBinaryContentType` to include `application/zip`, extend the binary-path matcher to include the new download paths, allow `botId` query param for these paths (so plain navigation works on the GET), and forward `content-disposition` in `headersToForward`.

**Dashboard client:**
- Modify: `dashboard/src/api/moderationApi.ts` — add `getApprovalDownloadUrl(approvalId)` and `downloadApprovalsBulk(ids)`.
- Modify: `dashboard/src/api/client.ts` — re-export the two new functions.
- Modify: `dashboard/src/components/moderation/icons.tsx` — add `DownloadIcon`.
- Modify: `dashboard/src/components/moderation/ApprovalsTab.tsx` — new per-card Download button + new bulk Download button.

**Misc:**
- Modify: `package.json` — patch version bump + add `unzipper` to devDependencies.

---

## Task 1: Add `unzipper` devDependency

**Files:**
- Modify: `package.json`

- [ ] **Step 1: Install unzipper for ZIP-parsing in tests**

Run:
```bash
npm install --save-dev unzipper @types/unzipper
```

Expected: `package.json` and `package-lock.json` updated; no other source changes.

- [ ] **Step 2: Verify install**

Run:
```bash
node -e "console.log(require('unzipper').Open ? 'ok' : 'missing')"
```

Expected: `ok`

- [ ] **Step 3: Commit**

```bash
git add package.json package-lock.json
git commit -m "chore: add unzipper devDependency for ZIP test parsing"
```

---

## Task 2: Approval download service — happy path

This task creates the pure ZIP-building module and tests it with a simple two-file approval.

**Files:**
- Create: `src/api/routes/moderation/approvalDownloadService.ts`
- Test: `tests/api/approvalDownloadService.test.ts`

- [ ] **Step 1: Write the failing test**

Create `tests/api/approvalDownloadService.test.ts`:

```typescript
import archiver from 'archiver';
import * as unzipper from 'unzipper';
import { PassThrough } from 'stream';
import {
  buildApprovalArchive,
  ApprovalBundle,
  FileFetchResult,
} from '../../src/api/routes/moderation/approvalDownloadService';

async function collectZipEntries(archive: archiver.Archiver) {
  const out = new PassThrough();
  archive.pipe(out);
  const chunks: Buffer[] = [];
  out.on('data', (c) => chunks.push(c));
  await new Promise<void>((resolve, reject) => {
    out.on('end', () => resolve());
    out.on('error', reject);
  });
  const buf = Buffer.concat(chunks);
  const dir = await unzipper.Open.buffer(buf);
  const entries: Record<string, Buffer> = {};
  for (const f of dir.files) {
    entries[f.path] = await f.buffer();
  }
  return entries;
}

const photoBundle: ApprovalBundle = {
  id: 42,
  alias: 'nutboy',
  telegramId: '123456789',
  createdAt: '2026-05-21T14:02:00Z',
  files: [
    { fileId: 'F1', type: 'photo', fileSize: 1000, mimeType: 'image/jpeg', fileName: null },
    { fileId: 'F2', type: 'video', fileSize: 2000, mimeType: 'video/mp4', fileName: null },
  ],
};

describe('buildApprovalArchive', () => {
  it('writes one OK entry per fetched file plus a manifest', async () => {
    const archive = archiver('zip', { zlib: { level: 0 } });
    const fetcher = async (fileId: string): Promise<FileFetchResult> => ({
      kind: 'ok',
      buffer: Buffer.from(`payload-${fileId}`),
      mimeType: fileId === 'F1' ? 'image/jpeg' : 'video/mp4',
    });

    const summary = await buildApprovalArchive(archive, [photoBundle], fetcher, {
      useFolders: false,
    });
    await archive.finalize();
    const entries = await collectZipEntries(archive);

    expect(summary.included).toBe(2);
    expect(summary.skipped).toBe(0);
    expect(summary.missing).toBe(0);
    expect(summary.errors).toBe(0);
    expect(entries['01-photo.jpg'].toString()).toBe('payload-F1');
    expect(entries['02-video.mp4'].toString()).toBe('payload-F2');
    expect(entries['manifest.txt']).toBeTruthy();
    const manifest = entries['manifest.txt'].toString();
    expect(manifest).toContain('Bundled 1 approval');
    expect(manifest).toContain('Approval #42');
    expect(manifest).toContain('[OK]');
    expect(manifest).toContain('01-photo.jpg');
    expect(manifest).toContain('02-video.mp4');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run:
```bash
npx jest tests/api/approvalDownloadService.test.ts -t "writes one OK entry"
```

Expected: FAIL — `Cannot find module '../../src/api/routes/moderation/approvalDownloadService'`.

- [ ] **Step 3: Implement the minimal service**

Create `src/api/routes/moderation/approvalDownloadService.ts`:

```typescript
import { Archiver } from 'archiver';

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'audio/ogg': 'ogg',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/webm': 'weba',
  'application/pdf': 'pdf',
  'application/zip': 'zip',
  'image/x-tgsticker': 'tgs',
};

export interface ApprovalFile {
  fileId: string;
  type: string;            // 'photo' | 'video' | 'document' | ...
  fileSize?: number | null;
  mimeType?: string | null;
  fileName?: string | null;
}

export interface ApprovalBundle {
  id: number;
  alias: string | null;
  telegramId: string | number;
  createdAt: string | Date;
  files: ApprovalFile[];
}

export type FileFetchResult =
  | { kind: 'ok'; buffer: Buffer; mimeType?: string | null }
  | { kind: 'skipped'; reason: 'oversize'; size: number }
  | { kind: 'missing' }
  | { kind: 'error'; message: string };

export type FileFetcher = (fileId: string, file: ApprovalFile) => Promise<FileFetchResult>;

export interface ArchiveSummary {
  included: number;
  skipped: number;
  missing: number;
  errors: number;
}

const TWENTY_MB = 20 * 1024 * 1024;

export function sanitizeAlias(alias: string | null, telegramId: string | number): string {
  const cleaned = (alias ?? '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24);
  return cleaned.length > 0 ? cleaned : `user-${telegramId}`;
}

function sanitizeFileNamePart(name: string): string {
  return name.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 64);
}

function extFor(mime: string | null | undefined): string {
  if (!mime) return 'bin';
  return MIME_TO_EXT[mime.toLowerCase()] ?? 'bin';
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function entryNameFor(file: ApprovalFile, index: number, mime: string | null | undefined): string {
  const padded = String(index + 1).padStart(2, '0');
  const ext = extFor(mime ?? file.mimeType);
  const namePart = file.fileName ? `-${sanitizeFileNamePart(file.fileName)}` : '';
  return `${padded}-${file.type}${namePart}.${ext}`;
}

export async function buildApprovalArchive(
  archive: Archiver,
  bundles: ApprovalBundle[],
  fetcher: FileFetcher,
  options: { useFolders: boolean }
): Promise<ArchiveSummary> {
  const summary: ArchiveSummary = { included: 0, skipped: 0, missing: 0, errors: 0 };
  const manifestLines: string[] = [];

  for (const bundle of bundles) {
    const aliasSafe = sanitizeAlias(bundle.alias, bundle.telegramId);
    const folder = options.useFolders ? `${bundle.id}-${aliasSafe}/` : '';

    const createdIso = typeof bundle.createdAt === 'string'
      ? bundle.createdAt
      : bundle.createdAt.toISOString();

    manifestLines.push(
      `Approval #${bundle.id} — alias "${bundle.alias ?? ''}" — telegram_id ${bundle.telegramId} — submitted ${createdIso}`
    );

    for (let i = 0; i < bundle.files.length; i++) {
      const file = bundle.files[i];

      // Pre-check: known file size > 20MB → skip without touching Telegram.
      if (file.fileSize != null && file.fileSize > TWENTY_MB) {
        summary.skipped++;
        const label = file.fileName ?? `${file.type}-${file.fileId}`;
        manifestLines.push(
          `  [SKIPPED] ${label}    (${formatSize(file.fileSize)} — exceeds 20MB Bot API limit)`
        );
        continue;
      }

      const result = await fetcher(file.fileId, file);

      if (result.kind === 'ok') {
        const name = entryNameFor(file, i, result.mimeType);
        archive.append(result.buffer, { name: folder + name });
        summary.included++;
        manifestLines.push(`  [OK]      ${name}    (${formatSize(result.buffer.length)})`);
      } else if (result.kind === 'skipped') {
        summary.skipped++;
        const label = file.fileName ?? `${file.type}-${file.fileId}`;
        manifestLines.push(
          `  [SKIPPED] ${label}    (${formatSize(result.size)} — exceeds 20MB Bot API limit)`
        );
      } else if (result.kind === 'missing') {
        summary.missing++;
        const label = file.fileName ?? `${file.type}-${file.fileId}`;
        manifestLines.push(`  [MISSING] ${label}    (file expired or not on Telegram)`);
      } else {
        summary.errors++;
        const label = file.fileName ?? `${file.type}-${file.fileId}`;
        manifestLines.push(`  [ERROR]   ${label}    (${result.message})`);
      }
    }

    manifestLines.push('');
  }

  const header =
    `Bundled ${bundles.length} approval${bundles.length === 1 ? '' : 's'} · ` +
    `${summary.included} file${summary.included === 1 ? '' : 's'} included · ` +
    `${summary.skipped} skipped (oversize)` +
    (summary.missing ? ` · ${summary.missing} missing` : '') +
    (summary.errors ? ` · ${summary.errors} errored` : '') +
    '\n\n';

  archive.append(header + manifestLines.join('\n'), { name: 'manifest.txt' });

  return summary;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run:
```bash
npx jest tests/api/approvalDownloadService.test.ts -t "writes one OK entry"
```

Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add src/api/routes/moderation/approvalDownloadService.ts tests/api/approvalDownloadService.test.ts
git commit -m "feat: approval download service — happy-path ZIP build"
```

---

## Task 3: Service — oversize, missing, error, bulk folder layout

Adds the remaining service-level test cases. No production code changes if Task 2's implementation already handles them; otherwise extend.

**Files:**
- Modify: `tests/api/approvalDownloadService.test.ts`

- [ ] **Step 1: Add failing tests**

Append to `tests/api/approvalDownloadService.test.ts`:

```typescript
describe('buildApprovalArchive — non-OK paths', () => {
  const bundleWithBigFile: ApprovalBundle = {
    id: 10,
    alias: 'big',
    telegramId: '111',
    createdAt: '2026-05-21T00:00:00Z',
    files: [
      { fileId: 'SMALL', type: 'photo', fileSize: 1000, mimeType: 'image/jpeg', fileName: null },
      { fileId: 'BIG',   type: 'document', fileSize: 30 * 1024 * 1024, mimeType: 'application/pdf', fileName: 'bigfile.pdf' },
    ],
  };

  it('pre-skips files with known fileSize > 20MB without calling fetcher', async () => {
    const archive = archiver('zip', { zlib: { level: 0 } });
    const fetcher = jest.fn(async (id: string): Promise<FileFetchResult> => ({
      kind: 'ok',
      buffer: Buffer.from(`payload-${id}`),
    }));

    const summary = await buildApprovalArchive(archive, [bundleWithBigFile], fetcher, { useFolders: false });
    await archive.finalize();
    const entries = await collectZipEntries(archive);

    expect(summary.skipped).toBe(1);
    expect(summary.included).toBe(1);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledWith('SMALL', expect.any(Object));
    expect(entries['01-photo.jpg']).toBeTruthy();
    expect(entries['02-document-bigfile.pdf']).toBeUndefined();
    expect(entries['manifest.txt'].toString()).toContain('[SKIPPED] bigfile.pdf');
  });

  it('records missing + error results in manifest, omits files from archive', async () => {
    const bundle: ApprovalBundle = {
      id: 11,
      alias: 'mixed',
      telegramId: '222',
      createdAt: '2026-05-21T00:00:00Z',
      files: [
        { fileId: 'GONE',  type: 'photo', fileSize: 500, mimeType: 'image/jpeg', fileName: null },
        { fileId: 'BOOM',  type: 'video', fileSize: 500, mimeType: 'video/mp4', fileName: null },
      ],
    };
    const archive = archiver('zip', { zlib: { level: 0 } });
    const fetcher = async (id: string): Promise<FileFetchResult> => {
      if (id === 'GONE') return { kind: 'missing' };
      return { kind: 'error', message: 'network blew up' };
    };

    const summary = await buildApprovalArchive(archive, [bundle], fetcher, { useFolders: false });
    await archive.finalize();
    const entries = await collectZipEntries(archive);

    expect(summary.included).toBe(0);
    expect(summary.missing).toBe(1);
    expect(summary.errors).toBe(1);
    const manifest = entries['manifest.txt'].toString();
    expect(manifest).toContain('[MISSING]');
    expect(manifest).toContain('[ERROR]');
    expect(manifest).toContain('network blew up');
    expect(entries['01-photo.jpg']).toBeUndefined();
  });

  it('places files in <id>-<alias>/ folders when useFolders=true', async () => {
    const bundles: ApprovalBundle[] = [
      {
        id: 1, alias: 'a', telegramId: '1', createdAt: '2026-05-21T00:00:00Z',
        files: [{ fileId: 'X', type: 'photo', fileSize: 100, mimeType: 'image/jpeg', fileName: null }],
      },
      {
        id: 2, alias: 'b', telegramId: '2', createdAt: '2026-05-21T00:00:00Z',
        files: [{ fileId: 'Y', type: 'photo', fileSize: 100, mimeType: 'image/jpeg', fileName: null }],
      },
    ];
    const archive = archiver('zip', { zlib: { level: 0 } });
    const fetcher = async (id: string): Promise<FileFetchResult> => ({
      kind: 'ok', buffer: Buffer.from(id),
    });

    await buildApprovalArchive(archive, bundles, fetcher, { useFolders: true });
    await archive.finalize();
    const entries = await collectZipEntries(archive);

    expect(entries['1-a/01-photo.jpg']).toBeTruthy();
    expect(entries['2-b/01-photo.jpg']).toBeTruthy();
    expect(entries['manifest.txt'].toString()).toContain('Bundled 2 approvals');
  });

  it('falls back to user-<telegramId> when alias sanitizes to empty', async () => {
    const bundle: ApprovalBundle = {
      id: 50, alias: '   🥜🥜🥜   ', telegramId: '999', createdAt: '2026-05-21T00:00:00Z',
      files: [{ fileId: 'X', type: 'photo', fileSize: 100, mimeType: 'image/jpeg', fileName: null }],
    };
    const archive = archiver('zip', { zlib: { level: 0 } });
    const fetcher = async (): Promise<FileFetchResult> => ({ kind: 'ok', buffer: Buffer.from('p') });
    await buildApprovalArchive(archive, [bundle], fetcher, { useFolders: true });
    await archive.finalize();
    const entries = await collectZipEntries(archive);
    expect(entries['50-user-999/01-photo.jpg']).toBeTruthy();
  });
});
```

- [ ] **Step 2: Run tests and verify all pass**

Run:
```bash
npx jest tests/api/approvalDownloadService.test.ts
```

Expected: All 5 tests PASS (the Task 2 test plus the 4 new ones). The service from Task 2 already implements these paths.

- [ ] **Step 3: Commit**

```bash
git add tests/api/approvalDownloadService.test.ts
git commit -m "test: approval download service — oversize, missing, error, folders"
```

---

## Task 4: Telegram file fetcher helper in mediaRoutes

This adds the production `FileFetcher` that talks to Telegram using the same approach as the existing media proxy. Kept separate from the service so the service stays I/O-free.

**Files:**
- Modify: `src/api/routes/moderation/mediaRoutes.ts`

- [ ] **Step 1: Add the helper near `getFilePathFromTelegram`**

Insert just below `getFilePathFromTelegram` (around line 68) in `src/api/routes/moderation/mediaRoutes.ts`:

```typescript
import type { FileFetchResult } from './approvalDownloadService';

const TWENTY_MB = 20 * 1024 * 1024;

/**
 * Fetch a Telegram file's full bytes into a Buffer.
 * Returns one of the FileFetchResult shapes — never throws.
 * Handles Bot API 20MB download limit and transient failures.
 */
async function fetchTelegramFileBuffer(
  bot: ReturnType<typeof getDashboardBot>,
  fileId: string
): Promise<FileFetchResult> {
  if (!bot) {
    return { kind: 'error', message: 'Bot service unavailable' };
  }

  // 1. Resolve file path via Bot API. Telegram rejects files >20MB here
  //    with error_code 400 "file is too big".
  let filePath: string;
  let fileSize: number | undefined;
  try {
    const file = await bot.api.getFile(fileId);
    filePath = file.file_path ?? '';
    fileSize = file.file_size;
    if (!filePath) return { kind: 'missing' };
    if (fileSize != null && fileSize > TWENTY_MB) {
      return { kind: 'skipped', reason: 'oversize', size: fileSize };
    }
  } catch (err: any) {
    const code = err?.response?.error_code;
    const desc = String(err?.response?.description ?? err?.message ?? '');
    if (code === 400 && /too big/i.test(desc)) {
      // We don't know the exact size; surface as oversize with 0 so manifest reads sensibly.
      return { kind: 'skipped', reason: 'oversize', size: 0 };
    }
    if (code === 400 || code === 404) {
      return { kind: 'missing' };
    }
    return { kind: 'error', message: desc || 'getFile failed' };
  }

  // 2. Construct download URL (same logic as the media proxy below).
  const telegramApiRoot = dynamicSettings.getTelegramApiRoot() || 'https://api.telegram.org';
  const telegramFilesRoot = dynamicSettings.getTelegramFilesRoot();
  const isOfficialApi = telegramApiRoot === 'https://api.telegram.org';
  let telegramFileUrl: string;
  if (isOfficialApi) {
    telegramFileUrl = `${telegramApiRoot}/file/bot${config.botToken}/${filePath}`;
  } else if (telegramFilesRoot && filePath.startsWith('/')) {
    telegramFileUrl = `${telegramFilesRoot}${filePath}`;
  } else if (filePath.startsWith('/')) {
    telegramFileUrl = `${telegramApiRoot}${filePath}`;
  } else {
    telegramFileUrl = `${telegramApiRoot}/file/bot${config.botToken}/${filePath}`;
  }

  // 3. Fetch the file. One retry on network errors.
  async function attempt(): Promise<FileFetchResult> {
    return new Promise((resolve) => {
      const lib = telegramFileUrl.startsWith('https') ? https : http;
      const req = lib.get(telegramFileUrl, (resp) => {
        if (!resp.statusCode || resp.statusCode >= 400) {
          if (resp.statusCode === 404 || resp.statusCode === 410) {
            resolve({ kind: 'missing' });
          } else {
            resolve({ kind: 'error', message: `HTTP ${resp.statusCode}` });
          }
          resp.resume();
          return;
        }
        const chunks: Buffer[] = [];
        resp.on('data', (c) => chunks.push(c));
        resp.on('end', () => resolve({
          kind: 'ok',
          buffer: Buffer.concat(chunks),
          mimeType: resp.headers['content-type'] as string | undefined,
        }));
        resp.on('error', (e) => resolve({ kind: 'error', message: e.message }));
      });
      req.on('error', (e) => resolve({ kind: 'error', message: e.message }));
    });
  }

  let result = await attempt();
  if (result.kind === 'error') {
    await new Promise((r) => setTimeout(r, 1000));
    result = await attempt();
  }
  return result;
}
```

This helper is intentionally not exported — it's consumed only by the download handlers in Tasks 5–6.

- [ ] **Step 2: Verify the file still compiles**

Run:
```bash
npx tsc --noEmit -p tsconfig.json 2>&1 | grep -E "mediaRoutes\.ts|approvalDownloadService\.ts" || echo "clean"
```

Expected: `clean` (no TS errors in the touched files).

- [ ] **Step 3: Commit**

```bash
git add src/api/routes/moderation/mediaRoutes.ts
git commit -m "feat: Telegram file fetcher for approval download"
```

---

## Task 5: Per-approval download handler

Adds `GET /api/moderation/approvals/:id/download`, exported as `handleApprovalDownload` so tests can drive it directly.

**Files:**
- Modify: `src/api/routes/moderation/mediaRoutes.ts`
- Test: `tests/api/approvalDownloadRoutes.test.ts`

- [ ] **Step 1: Write the failing test**

Create `tests/api/approvalDownloadRoutes.test.ts`:

```typescript
import { PassThrough } from 'stream';

jest.mock('../../src/api/index', () => ({
  getDashboardBot: jest.fn(),
}));
jest.mock('../../src/bot/services/approvalService', () => ({
  getPendingApproval: jest.fn(),
}));
jest.mock('../../src/bot/services/mediaService', () => ({
  getMessagesByIds: jest.fn(),
  getFileDataForMessage: jest.fn(),
}));
jest.mock('../../src/db', () => ({
  queryOne: jest.fn(),
}));

import { handleApprovalDownload } from '../../src/api/routes/moderation/mediaRoutes';
import * as approvalService from '../../src/bot/services/approvalService';
import * as mediaService from '../../src/bot/services/mediaService';
import * as db from '../../src/db';

function makeRes() {
  const res: any = new PassThrough();
  res.statusCode = 200;
  res.status = jest.fn((code) => { res.statusCode = code; return res; });
  res.setHeader = jest.fn();
  res.getHeader = jest.fn();
  res.json = jest.fn((body) => { res._body = body; res.end(); return res; });
  return res;
}
function makeReq(params: any) {
  return { params } as any;
}

describe('handleApprovalDownload — pre-stream errors', () => {
  beforeEach(() => jest.clearAllMocks());

  it('returns 400 on non-numeric id', async () => {
    const res = makeRes();
    await handleApprovalDownload(makeReq({ id: 'abc' }), res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({ error: 'Invalid approval ID' });
  });

  it('returns 404 when approval is not found', async () => {
    (approvalService.getPendingApproval as jest.Mock).mockResolvedValue(null);
    const res = makeRes();
    await handleApprovalDownload(makeReq({ id: '999' }), res);
    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith({ error: 'Approval not found' });
  });

  it('returns 410 when every file in the approval is oversize', async () => {
    (approvalService.getPendingApproval as jest.Mock).mockResolvedValue({
      id: 7, user_id: 100, message_ids: '[1,2]', transferred_media: null,
    });
    (db.queryOne as jest.Mock).mockResolvedValue({ alias: 'big', telegram_id: '555' });
    (mediaService.getMessagesByIds as jest.Mock).mockResolvedValue([
      { id: 1, type: 'document' }, { id: 2, type: 'document' },
    ]);
    (mediaService.getFileDataForMessage as jest.Mock).mockImplementation(async (m: any) => ({
      file_id: `F${m.id}`, file_size: 30 * 1024 * 1024, mime_type: 'application/pdf',
    }));
    const res = makeRes();
    await handleApprovalDownload(makeReq({ id: '7' }), res);
    expect(res.status).toHaveBeenCalledWith(410);
    expect(res.json).toHaveBeenCalledWith({ error: 'All files exceed Bot API 20MB limit' });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run:
```bash
npx jest tests/api/approvalDownloadRoutes.test.ts
```

Expected: FAIL — `handleApprovalDownload` is not exported from `mediaRoutes.ts`.

- [ ] **Step 3: Implement the handler**

In `src/api/routes/moderation/mediaRoutes.ts`, near the existing `router.get("/approvals/:id/media"...)` add the new handler and route. The handler must be exported as a named function for testability.

Append before the existing `router.get("/media/:fileId", ...)`:

```typescript
import archiver from 'archiver';
import {
  buildApprovalArchive,
  ApprovalBundle,
  ApprovalFile,
  sanitizeAlias,
} from './approvalDownloadService';
import { sendAuditLog } from '../../../utils/auditLog';

/**
 * Build the ApprovalBundle for a single approval id by reading DB + messages.
 * Returns null when the approval does not exist.
 */
async function loadApprovalBundle(approvalId: number): Promise<ApprovalBundle | null> {
  const approval = await getPendingApproval(approvalId);
  if (!approval) return null;

  // Resolve user alias + telegram_id.
  const user = await queryOne<{ alias: string | null; telegram_id: string }>(
    'SELECT alias, telegram_id FROM users WHERE id = $1',
    [approval.user_id]
  );
  const alias = user?.alias ?? null;
  const telegramId = user?.telegram_id ?? approval.user_id;

  // Parse message ids and pull file data.
  let messageIds: number[] = [];
  try {
    messageIds = JSON.parse(approval.message_ids || '[]');
  } catch {
    messageIds = [];
  }

  const files: ApprovalFile[] = [];

  if (messageIds.length > 0) {
    const messages = await getMessagesByIds(messageIds);
    for (const message of messages) {
      const data = await getFileDataForMessage(message);
      if (!data || !data.file_id) continue;
      files.push({
        fileId: data.file_id,
        type: message.type,
        fileSize: data.file_size ?? null,
        mimeType: data.mime_type ?? null,
        fileName: data.file_name ?? null,
      });
    }
  } else {
    // Federated/transferred case — use the snapshot stored on the approval.
    const transferred = (approval as any).transferred_media;
    if (transferred && Array.isArray(transferred.media)) {
      for (const item of transferred.media) {
        if (!item?.fileId) continue;
        files.push({
          fileId: item.fileId,
          type: item.type ?? 'document',
          fileSize: item.fileSize ?? null,
          mimeType: item.mimeType ?? null,
          fileName: item.fileName ?? null,
        });
      }
    }
  }

  return {
    id: approval.id,
    alias,
    telegramId,
    createdAt: approval.created_at,
    files,
  };
}

export async function handleApprovalDownload(req: Request, res: Response): Promise<void> {
  const approvalId = parseInt(req.params.id, 10);
  if (isNaN(approvalId)) {
    res.status(400).json({ error: 'Invalid approval ID' });
    return;
  }

  const bundle = await loadApprovalBundle(approvalId);
  if (!bundle) {
    res.status(404).json({ error: 'Approval not found' });
    return;
  }

  // If every file has known size > 20MB, return 410 instead of an
  // archive that contains only a manifest.
  const allOversize =
    bundle.files.length > 0 &&
    bundle.files.every((f) => f.fileSize != null && f.fileSize > TWENTY_MB);
  if (allOversize) {
    res.status(410).json({ error: 'All files exceed Bot API 20MB limit' });
    return;
  }

  const bot = getDashboardBot();
  const aliasSafe = sanitizeAlias(bundle.alias, bundle.telegramId);
  const filename = `approval-${bundle.id}-${aliasSafe}.zip`;

  res.status(200);
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Cache-Control', 'no-store');

  const archive = archiver('zip', { zlib: { level: 1 } });
  archive.on('error', (err) => {
    logger.error('[API] Approval download archive error', { err, approvalId });
    try {
      archive.append(`Stream error: ${err.message}\n`, { name: 'STREAM-ERROR.txt' });
    } catch {/* ignore */}
  });
  archive.pipe(res);

  const summary = await buildApprovalArchive(
    archive,
    [bundle],
    (fileId) => fetchTelegramFileBuffer(bot, fileId),
    { useFolders: false }
  );

  await archive.finalize();

  // Best-effort audit log; do not block the response.
  void sendAuditLog(
    `Approval media downloaded — approval #${approvalId} ` +
    `(${summary.included} files, ${summary.skipped} skipped)`,
    {
      action: 'approval_media_download',
      admin_id: req.user?.id ?? null,
      approval_ids: [approvalId],
      files_included: summary.included,
      files_skipped: summary.skipped,
    }
  ).catch((e) => logger.warn('[API] audit log send failed', { e }));
}

router.get('/approvals/:id/download', handleApprovalDownload);
```

- [ ] **Step 4: Run tests and verify they pass**

Run:
```bash
npx jest tests/api/approvalDownloadRoutes.test.ts -t "pre-stream errors"
```

Expected: All 3 tests PASS.

- [ ] **Step 5: Commit**

```bash
git add src/api/routes/moderation/mediaRoutes.ts tests/api/approvalDownloadRoutes.test.ts
git commit -m "feat: per-approval download endpoint"
```

---

## Task 6: Bulk download handler

Adds `POST /api/moderation/approvals/download`.

**Files:**
- Modify: `src/api/routes/moderation/mediaRoutes.ts`
- Modify: `tests/api/approvalDownloadRoutes.test.ts`

- [ ] **Step 1: Add failing tests**

Append to `tests/api/approvalDownloadRoutes.test.ts`:

```typescript
import { handleBulkApprovalDownload } from '../../src/api/routes/moderation/mediaRoutes';

describe('handleBulkApprovalDownload — pre-stream errors', () => {
  beforeEach(() => jest.clearAllMocks());

  it('returns 400 when ids is missing', async () => {
    const res = makeRes();
    await handleBulkApprovalDownload({ body: {} } as any, res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({ error: 'ids required' });
  });

  it('returns 400 when ids is empty', async () => {
    const res = makeRes();
    await handleBulkApprovalDownload({ body: { ids: [] } } as any, res);
    expect(res.status).toHaveBeenCalledWith(400);
  });

  it('returns 400 when more than 50 ids', async () => {
    const ids = Array.from({ length: 51 }, (_, i) => i + 1);
    const res = makeRes();
    await handleBulkApprovalDownload({ body: { ids } } as any, res);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(res.json).toHaveBeenCalledWith({ error: 'Maximum 50 approvals per bulk download' });
  });

  it('returns 404 with missingIds when any id is not found', async () => {
    (approvalService.getPendingApproval as jest.Mock).mockImplementation(async (id: number) => {
      if (id === 99) return null;
      return { id, user_id: 1, message_ids: '[]', transferred_media: null, created_at: '2026-05-21T00:00:00Z' };
    });
    (db.queryOne as jest.Mock).mockResolvedValue({ alias: 'a', telegram_id: '1' });

    const res = makeRes();
    await handleBulkApprovalDownload({ body: { ids: [1, 99, 2] } } as any, res);
    expect(res.status).toHaveBeenCalledWith(404);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      error: 'Approvals not found',
      missingIds: [99],
    }));
  });
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run:
```bash
npx jest tests/api/approvalDownloadRoutes.test.ts -t "Bulk"
```

Expected: FAIL — `handleBulkApprovalDownload` is not exported.

- [ ] **Step 3: Implement the bulk handler**

Append in `src/api/routes/moderation/mediaRoutes.ts` right after `handleApprovalDownload`:

```typescript
export async function handleBulkApprovalDownload(req: Request, res: Response): Promise<void> {
  const ids = Array.isArray(req.body?.ids) ? req.body.ids : null;
  if (!ids || ids.length === 0) {
    res.status(400).json({ error: 'ids required' });
    return;
  }
  if (ids.length > 50) {
    res.status(400).json({ error: 'Maximum 50 approvals per bulk download' });
    return;
  }
  const numericIds = ids.map((v: any) => Number(v)).filter((n: number) => Number.isFinite(n));

  // Resolve every bundle first so missing ids fail fast (before any streaming).
  const bundles: ApprovalBundle[] = [];
  const missingIds: number[] = [];
  for (const id of numericIds) {
    const b = await loadApprovalBundle(id);
    if (!b) missingIds.push(id);
    else bundles.push(b);
  }
  if (missingIds.length > 0) {
    res.status(404).json({ error: 'Approvals not found', missingIds });
    return;
  }

  const bot = getDashboardBot();
  const ts = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
  const filename = `approvals-${ts}.zip`;

  res.status(200);
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Cache-Control', 'no-store');

  const archive = archiver('zip', { zlib: { level: 1 } });
  archive.on('error', (err) => {
    logger.error('[API] Bulk approval download archive error', { err, ids: numericIds });
    try {
      archive.append(`Stream error: ${err.message}\n`, { name: 'STREAM-ERROR.txt' });
    } catch {/* ignore */}
  });
  archive.pipe(res);

  const summary = await buildApprovalArchive(
    archive,
    bundles,
    (fileId) => fetchTelegramFileBuffer(bot, fileId),
    { useFolders: true }
  );
  await archive.finalize();

  void sendAuditLog(
    `Approval media bulk download — ${bundles.length} approvals ` +
    `(${summary.included} files, ${summary.skipped} skipped)`,
    {
      action: 'approval_media_download',
      admin_id: req.user?.id ?? null,
      approval_ids: numericIds,
      files_included: summary.included,
      files_skipped: summary.skipped,
    }
  ).catch((e) => logger.warn('[API] audit log send failed', { e }));
}

router.post('/approvals/download', handleBulkApprovalDownload);
```

- [ ] **Step 4: Run tests and verify they pass**

Run:
```bash
npx jest tests/api/approvalDownloadRoutes.test.ts
```

Expected: All tests in this file PASS.

- [ ] **Step 5: Commit**

```bash
git add src/api/routes/moderation/mediaRoutes.ts tests/api/approvalDownloadRoutes.test.ts
git commit -m "feat: bulk approval download endpoint"
```

---

## Task 7: Dashboard proxy — allow ZIP streaming + Content-Disposition + botId query

The new download endpoints must pass through `dashboard/server/routes/proxyRoutes.ts` without being buffered. The proxy currently:
- Streams binary content based on `isBinaryContentType` (image/video/audio/octet-stream/pdf) **or** `isMediaPath`.
- Allows the `botId` query param only when `isMediaRequest` is true.
- Forwards `content-type`, `cache-control`, `etag`, `content-length` but **not** `content-disposition`.

We extend all three.

**Files:**
- Modify: `dashboard/server/routes/proxyRoutes.ts`

- [ ] **Step 1: Edit `isMediaRequest` to also allow approval-download paths**

Replace the `isMediaRequest` function (around lines 21-23):

Old:
```typescript
function isMediaRequest(req: Request): boolean {
  return req.path.includes('/moderation/media/') && !req.path.includes('/debug');
}
```

New:
```typescript
function isMediaRequest(req: Request): boolean {
  if (req.path.includes('/moderation/media/') && !req.path.includes('/debug')) return true;
  // Per-approval download triggers a save dialog via plain navigation,
  // so the browser can't set X-Bot-Id. Allow ?botId= query param.
  if (req.method === 'GET' && /\/moderation\/approvals\/\d+\/download$/.test(req.path)) return true;
  return false;
}
```

Note: this expands `isMediaRequest` past pure "media" semantics. We keep the function name (used internally for both the optional-auth gate and the botId-query-param gate) because both behaviors are exactly what we need for the GET download.

Important caveat: the `optionalAuth` gate is now applied to the GET download path. We intentionally allow this — the downstream bot enforces auth via `X-Dashboard-API-Key` + `requireAdmin`/role middleware on the moderation router, same as for `/moderation/media/`. **Verify this assumption** in Step 5 before merging: confirm that the moderation router applies its role check to `/approvals/:id/download`.

- [ ] **Step 2: Edit `isMediaPath` to also include the download paths**

Replace the `isMediaPath` function (around lines 63-65):

Old:
```typescript
function isMediaPath(path: string): boolean {
  return path.includes('/moderation/media/') && !path.includes('/debug');
}
```

New:
```typescript
function isMediaPath(path: string): boolean {
  if (path.includes('/moderation/media/') && !path.includes('/debug')) return true;
  if (/\/moderation\/approvals\/\d+\/download$/.test(path)) return true;
  if (path === '/moderation/approvals/download') return true;
  return false;
}
```

- [ ] **Step 3: Add `application/zip` to `isBinaryContentType`**

Replace `isBinaryContentType` (around lines 70-79):

Old:
```typescript
function isBinaryContentType(contentType: string | null): boolean {
  if (!contentType) return false;
  return (
    contentType.startsWith('image/') ||
    contentType.startsWith('video/') ||
    contentType.startsWith('audio/') ||
    contentType.startsWith('application/octet-stream') ||
    contentType.startsWith('application/pdf')
  );
}
```

New:
```typescript
function isBinaryContentType(contentType: string | null): boolean {
  if (!contentType) return false;
  return (
    contentType.startsWith('image/') ||
    contentType.startsWith('video/') ||
    contentType.startsWith('audio/') ||
    contentType.startsWith('application/octet-stream') ||
    contentType.startsWith('application/pdf') ||
    contentType.startsWith('application/zip')
  );
}
```

- [ ] **Step 4: Forward `Content-Disposition` header**

In the `router.all('/*', ...)` handler, locate the `headersToForward` list (around line 160):

Old:
```typescript
const headersToForward = ['content-type', 'cache-control', 'etag', 'content-length'];
```

New:
```typescript
const headersToForward = ['content-type', 'cache-control', 'etag', 'content-length', 'content-disposition'];
```

- [ ] **Step 5: Manually verify the auth assumption**

Open `src/api/routes/moderation/index.ts` and confirm the moderation router applies admin/mod role middleware to the routes registered under it. If it does not — i.e. if `/approvals/:id/download` could be hit unauthenticated through the proxy — replace the `isMediaRequest` change in Step 1 with a narrower variant that keeps `requireAuth` for the download path but allows `?botId=` via a separate gate.

Run:
```bash
grep -n "requireAdmin\|requireMod\|requireAuth\|router.use" src/api/routes/moderation/index.ts
```

Expected: the moderation router applies role middleware before mounting `mediaRoutes`. If not, file an inline fix before continuing.

- [ ] **Step 6: Commit**

```bash
git add dashboard/server/routes/proxyRoutes.ts
git commit -m "feat(dashboard): proxy approval-download responses as binary"
```

---

## Task 8: Dashboard API client — download functions

**Files:**
- Modify: `dashboard/src/api/moderationApi.ts`
- Modify: `dashboard/src/api/client.ts`

- [ ] **Step 1: Add the two client functions**

In `dashboard/src/api/moderationApi.ts`, after the existing `bulkApprovalAction` function (around line 53):

```typescript
/**
 * URL for the per-approval ZIP download. Used as the href for a plain
 * navigation so the browser handles the save dialog and streams to disk.
 * Routes through /api/proxy with ?botId= since plain navigation can't set headers.
 */
export function getApprovalDownloadUrl(approvalId: number): string {
  const botId = getBotId();
  if (botId) {
    return `/api/proxy/moderation/approvals/${approvalId}/download?botId=${encodeURIComponent(botId)}`;
  }
  return `/api/moderation/approvals/${approvalId}/download`;
}

/**
 * Bulk download — POSTs ids and saves the returned ZIP via a Blob URL.
 * Trade-off: buffers the ZIP in browser memory (acceptable at <=50 approvals).
 */
export async function downloadApprovalsBulk(ids: number[]): Promise<void> {
  const res = await getBotApi().post('/moderation/approvals/download', { ids }, {
    responseType: 'blob',
  });
  const blob = res.data as Blob;
  const cd = (res.headers as any)?.['content-disposition'] ?? '';
  const match = cd.match(/filename="([^"]+)"/);
  const filename = match?.[1] ?? 'approvals.zip';
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
```

- [ ] **Step 2: Re-export from client.ts**

In `dashboard/src/api/client.ts`, locate the existing re-export block (around lines 113-116) that already lists `deleteApproval`, `bulkApprovalAction`, `getApprovalMedia`. Add the two new names alongside them:

Old (example surrounding context):
```typescript
  deleteApproval,
  bulkApprovalAction,
  getApprovalMedia,
```

New:
```typescript
  deleteApproval,
  bulkApprovalAction,
  getApprovalMedia,
  getApprovalDownloadUrl,
  downloadApprovalsBulk,
```

- [ ] **Step 3: Verify TS compiles**

Run:
```bash
cd dashboard && npx tsc --noEmit -p tsconfig.app.json 2>&1 | grep -E "moderationApi|client\.ts" || echo "clean"; cd ..
```

Expected: `clean`.

- [ ] **Step 4: Commit**

```bash
git add dashboard/src/api/moderationApi.ts dashboard/src/api/client.ts
git commit -m "feat(dashboard): add approval download client helpers"
```

---

## Task 9: Dashboard icon

**Files:**
- Modify: `dashboard/src/components/moderation/icons.tsx`

- [ ] **Step 1: Add `DownloadIcon`**

Append at the bottom of `dashboard/src/components/moderation/icons.tsx`:

```tsx
export const DownloadIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="currentColor" className="w-4 h-4">
    <path fillRule="evenodd" d="M8 1.75a.75.75 0 0 1 .75.75v6.69l2.22-2.22a.75.75 0 1 1 1.06 1.06l-3.5 3.5a.75.75 0 0 1-1.06 0l-3.5-3.5a.75.75 0 0 1 1.06-1.06l2.22 2.22V2.5A.75.75 0 0 1 8 1.75ZM2.75 12a.75.75 0 0 1 .75.75v.75c0 .414.336.75.75.75h7.5a.75.75 0 0 0 .75-.75v-.75a.75.75 0 0 1 1.5 0v.75A2.25 2.25 0 0 1 11.75 15.75h-7.5A2.25 2.25 0 0 1 2 13.5v-.75a.75.75 0 0 1 .75-.75Z" clipRule="evenodd" />
  </svg>
);
```

- [ ] **Step 2: Commit**

```bash
git add dashboard/src/components/moderation/icons.tsx
git commit -m "feat(dashboard): add DownloadIcon for approval download buttons"
```

---

## Task 10: Per-card Download button in ApprovalsTab

**Files:**
- Modify: `dashboard/src/components/moderation/ApprovalsTab.tsx`

- [ ] **Step 1: Update imports**

In `dashboard/src/components/moderation/ApprovalsTab.tsx`, update the imports.

Replace:
```typescript
import { getApprovalMedia, bulkApprovalAction, deleteApproval } from '../../api/client';
```
With:
```typescript
import {
  getApprovalMedia,
  bulkApprovalAction,
  deleteApproval,
  getApprovalDownloadUrl,
  downloadApprovalsBulk,
} from '../../api/client';
```

Replace:
```typescript
import { CheckIcon, XMarkIcon, NoSymbolIcon, InboxIcon, TrashIcon } from './icons';
```
With:
```typescript
import { CheckIcon, XMarkIcon, NoSymbolIcon, InboxIcon, TrashIcon, DownloadIcon } from './icons';
```

- [ ] **Step 2: Add a Download button to the per-card action row**

In the `ApprovalCard` component, locate the action-row `<div className="flex gap-2 flex-shrink-0 flex-wrap w-full sm:w-auto">` that contains the Approve / Reject / Block / Delete buttons. Insert a Download button between Delete and Transfer:

Find this section:
```tsx
<button
  onClick={() => onDelete(approval.id)}
  disabled={isPending}
  className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-[14px] font-medium bg-[var(--color-surface-tertiary)] text-[var(--color-text-secondary)] rounded-xl hover:bg-[var(--color-surface-hover)] disabled:opacity-50 transition-colors flex-1 sm:flex-initial"
  title="Delete approval without notifying user"
>
  <TrashIcon />
  Delete
</button>
{showTransfer && (
```

Insert directly before `{showTransfer && (`:

```tsx
<a
  href={getApprovalDownloadUrl(approval.id)}
  download
  className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-[14px] font-medium bg-slate-700 text-white rounded-xl hover:bg-slate-800 transition-colors flex-1 sm:flex-initial"
  title="Download all submitted media as ZIP"
>
  <DownloadIcon />
  Download
</a>
```

We use `<a href>` rather than a button because it triggers the browser's native save dialog and streams the ZIP directly to disk without buffering in JS memory.

- [ ] **Step 3: Verify dev build compiles**

Run:
```bash
cd dashboard && npx tsc --noEmit -p tsconfig.app.json 2>&1 | grep "ApprovalsTab" || echo "clean"; cd ..
```

Expected: `clean`.

- [ ] **Step 4: Commit**

```bash
git add dashboard/src/components/moderation/ApprovalsTab.tsx
git commit -m "feat(dashboard): per-approval Download button"
```

---

## Task 11: Bulk Download button in ApprovalsTab

**Files:**
- Modify: `dashboard/src/components/moderation/ApprovalsTab.tsx`

- [ ] **Step 1: Add the bulk download mutation**

In the `ApprovalsTab` component, near the other `useMutation` blocks (`bulkMutation`, `transferMutation`, `bulkTransferMutation`), add:

```typescript
const bulkDownloadMutation = useMutation({
  mutationFn: (ids: number[]) => downloadApprovalsBulk(ids),
});
```

- [ ] **Step 2: Add the Download button to the bulk-actions bar**

Locate the bulk-actions bar where the Approve/Reject/Block/Delete bulk buttons are rendered (the block guarded by `{selectedCount > 0 && (` near line 369). Add a Download button just before the `{showTransfer && (` block:

```tsx
<button
  onClick={() => bulkDownloadMutation.mutate(selectedArray)}
  disabled={bulkDownloadMutation.isPending || bulkMutation.isPending}
  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[13px] font-medium bg-slate-700 text-white rounded-lg hover:bg-slate-800 disabled:opacity-50 transition-colors"
  title="Download media for selected approvals as ZIP"
>
  <DownloadIcon /> Download
</button>
```

- [ ] **Step 3: Surface "Processing..." for download mutation**

Find the existing pending indicator:
```tsx
{bulkMutation.isPending && (
  <span className="text-[12px] text-[var(--color-text-tertiary)] ml-auto">Processing...</span>
)}
```

Replace it with:
```tsx
{(bulkMutation.isPending || bulkDownloadMutation.isPending) && (
  <span className="text-[12px] text-[var(--color-text-tertiary)] ml-auto">
    {bulkDownloadMutation.isPending ? 'Preparing ZIP...' : 'Processing...'}
  </span>
)}
```

- [ ] **Step 4: Verify TS compiles**

Run:
```bash
cd dashboard && npx tsc --noEmit -p tsconfig.app.json 2>&1 | grep "ApprovalsTab" || echo "clean"; cd ..
```

Expected: `clean`.

- [ ] **Step 5: Commit**

```bash
git add dashboard/src/components/moderation/ApprovalsTab.tsx
git commit -m "feat(dashboard): bulk Download button in approvals bulk-actions bar"
```

---

## Task 12: Manual smoke test

Local Telegram bot + dashboard required. No code changes — just verification.

- [ ] **Step 1: Start dev environment**

Run (per [CLAUDE.md](../../../CLAUDE.md)):
```bash
npm run dev
```

In a second terminal:
```bash
cd dashboard && npm run dev
```

- [ ] **Step 2: Single-approval download**

In the dashboard, navigate to a bot with at least one pending approval.

- Open the approvals tab.
- Click "Download" on a card that has mixed media (e.g. photo + video).
- Expect: file saves as `approval-<id>-<alias>.zip`.
- Open the ZIP: every submitted file present, plus `manifest.txt`. Manifest header reads `Bundled 1 approval · N files included · 0 skipped`. No `[SKIPPED]` lines unless the approval contains an oversize file.

- [ ] **Step 3: Bulk download**

Select 2-3 approvals via the checkboxes in the bulk-actions bar, click bulk "Download".

- Expect: file saves as `approvals-YYYYMMDD-HHMMSS.zip`.
- Open the ZIP: one folder per approval (`<id>-<alias>/`), each containing the files; manifest at root has a section per approval.

- [ ] **Step 4: Oversize behavior**

If you can seed or find an approval containing a video >20MB:
- Single-approval download → ZIP contains other files plus a `[SKIPPED]` line in the manifest. If every file is oversize → server returns 410 and the browser shows an error (toast or download fails noisily).

- [ ] **Step 5: Auth gate**

Log out of the dashboard. Try the per-approval Download href directly — expect the proxy to allow it (downstream bot enforces auth via API key + role middleware). If you can hit the bot directly without the dashboard session, the bot's own role middleware must reject.

Run:
```bash
curl -i http://localhost:<bot-port>/api/moderation/approvals/1/download
```

Expected: 401/403 (not 200).

If this returns the ZIP without auth, **stop and add `requireAdmin` middleware to the new routes in `mediaRoutes.ts`** before continuing.

- [ ] **Step 6: Audit log present**

Check Telegram audit log topic (or `logs/combined.log`) for a `Approval media downloaded` line after each download.

---

## Task 13: Version bump

**Files:**
- Modify: `package.json`

- [ ] **Step 1: Read current version**

Run:
```bash
node -p "require('./package.json').version"
```

Note the output, e.g. `3.27.4`.

- [ ] **Step 2: Bump the patch component**

Run (replace `3.27.5` with the bumped version):
```bash
npm version --no-git-tag-version patch
```

This modifies `package.json` and `package-lock.json`. Expected output: the new version string.

- [ ] **Step 3: Commit**

```bash
git add package.json package-lock.json
git commit -m "chore: bump version for approval media download feature"
```

---

## Plan Self-Review

**Spec coverage check:**
- Endpoints (GET single, POST bulk, 404/410/400 responses) → Tasks 5, 6.
- ZIP structure (single + bulk folder layout, manifest, naming, sanitization) → Tasks 2, 3.
- Error handling (per-file skip/missing/error, mid-stream error → `STREAM-ERROR.txt`, bundle-level 404 with `missingIds`) → Tasks 2, 3, 5, 6.
- 20MB Bot API limit handling (pre-check via DB `file_size`, runtime check via Telegram error) → Tasks 4 (runtime), 5 (DB pre-check + 410 all-oversize), 2 (DB pre-check in service).
- Concurrency (sequential within and across approvals) → Tasks 2, 5, 6 (the `for` loops in service + handlers are sequential).
- Audit log entry per download → Tasks 5, 6.
- Dashboard proxy (binary streaming, content-disposition, botId query) → Task 7.
- Dashboard UI (per-approval button, bulk button) → Tasks 10, 11.
- Version bump → Task 13.

**Placeholder scan:** No "TBD" / "TODO" / "handle appropriately" / "implement later". Every code block is concrete.

**Type consistency:** `FileFetchResult`, `ApprovalBundle`, `ApprovalFile`, `FileFetcher`, `ArchiveSummary`, `buildApprovalArchive`, `sanitizeAlias`, `fetchTelegramFileBuffer`, `handleApprovalDownload`, `handleBulkApprovalDownload`, `loadApprovalBundle`, `getApprovalDownloadUrl`, `downloadApprovalsBulk`, `DownloadIcon` — all used consistently across tasks where introduced.

**One concern raised in Task 7 Step 5:** the dashboard proxy's `isMediaRequest` switch causes the GET download path to use `optionalAuth` instead of `requireAuth`. This is intentional (plain `<a href>` can't carry the session cookie reliably across all browsers, and the bot enforces auth via `X-Dashboard-API-Key` plus the moderation router's `requireAdmin`/role middleware). Task 7 Step 5 + Task 12 Step 5 explicitly verify this assumption. If verification fails, the plan flags exactly what to change.

---

## Execution Handoff

Plan complete and saved to [docs/superpowers/plans/2026-05-21-approval-media-download.md](./2026-05-21-approval-media-download.md). Two execution options:

**1. Subagent-Driven (recommended)** — I dispatch a fresh subagent per task, review between tasks, fast iteration.

**2. Inline Execution** — Execute tasks in this session using executing-plans, batch execution with checkpoints.

Which approach?
