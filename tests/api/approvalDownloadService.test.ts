// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { ZipArchive } from 'archiver';
import * as unzipper from 'unzipper';
import { PassThrough } from 'stream';
import {
  buildApprovalArchive,
  ApprovalBundle,
  FileFetchResult,
} from '../../src/api/routes/moderation/approvalDownloadService';

async function collectZipEntries(archive: ZipArchive) {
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
    const archive = new ZipArchive({ zlib: { level: 0 } });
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
    const archive = new ZipArchive({ zlib: { level: 0 } });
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
    const archive = new ZipArchive({ zlib: { level: 0 } });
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
    const archive = new ZipArchive({ zlib: { level: 0 } });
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
    const archive = new ZipArchive({ zlib: { level: 0 } });
    const fetcher = async (): Promise<FileFetchResult> => ({ kind: 'ok', buffer: Buffer.from('p') });
    await buildApprovalArchive(archive, [bundle], fetcher, { useFolders: true });
    await archive.finalize();
    const entries = await collectZipEntries(archive);
    expect(entries['50-user-999/01-photo.jpg']).toBeTruthy();
  });
});

describe('buildApprovalArchive — extension fallback chain', () => {
  it('strips MIME params (charset/suffix) before lookup', async () => {
    const bundle: ApprovalBundle = {
      id: 1, alias: 'a', telegramId: '1', createdAt: '2026-05-21T00:00:00Z',
      files: [{ fileId: 'X', type: 'photo', fileSize: 100, mimeType: null, fileName: null }],
    };
    const archive = new ZipArchive({ zlib: { level: 0 } });
    const fetcher = async (): Promise<FileFetchResult> => ({
      kind: 'ok',
      buffer: Buffer.from('jpeg-bytes'),
      mimeType: 'image/jpeg; charset=binary',
    });
    await buildApprovalArchive(archive, [bundle], fetcher, { useFolders: false });
    await archive.finalize();
    const entries = await collectZipEntries(archive);
    expect(entries['01-photo.jpg']).toBeTruthy();
    expect(entries['01-photo.bin']).toBeUndefined();
  });

  it('falls back to message type when MIME is octet-stream or missing', async () => {
    const bundle: ApprovalBundle = {
      id: 2, alias: 'b', telegramId: '2', createdAt: '2026-05-21T00:00:00Z',
      files: [
        { fileId: 'P', type: 'photo', fileSize: 100, mimeType: null, fileName: null },
        { fileId: 'V', type: 'video', fileSize: 100, mimeType: null, fileName: null },
        { fileId: 'S', type: 'sticker', fileSize: 100, mimeType: null, fileName: null },
        { fileId: 'VN', type: 'video_note', fileSize: 100, mimeType: null, fileName: null },
        { fileId: 'A', type: 'animation', fileSize: 100, mimeType: null, fileName: null },
        { fileId: 'VO', type: 'voice', fileSize: 100, mimeType: null, fileName: null },
      ],
    };
    const archive = new ZipArchive({ zlib: { level: 0 } });
    const fetcher = async (fileId: string): Promise<FileFetchResult> => ({
      kind: 'ok',
      buffer: Buffer.from(`payload-${fileId}`),
      // Telegram CDN sometimes returns this for everything that isn't a "real" image.
      mimeType: 'application/octet-stream',
    });
    await buildApprovalArchive(archive, [bundle], fetcher, { useFolders: false });
    await archive.finalize();
    const entries = await collectZipEntries(archive);
    expect(entries['01-photo.jpg']).toBeTruthy();
    expect(entries['02-video.mp4']).toBeTruthy();
    expect(entries['03-sticker.webp']).toBeTruthy();
    expect(entries['04-video_note.mp4']).toBeTruthy();
    expect(entries['05-animation.mp4']).toBeTruthy();
    expect(entries['06-voice.ogg']).toBeTruthy();
    // Nothing should fall through to .bin.
    expect(Object.keys(entries).some((k) => k.endsWith('.bin'))).toBe(false);
  });

  it('uses extension from fileName for unmapped documents and avoids duplicating it', async () => {
    const bundle: ApprovalBundle = {
      id: 3, alias: 'c', telegramId: '3', createdAt: '2026-05-21T00:00:00Z',
      files: [
        { fileId: 'D1', type: 'document', fileSize: 100, mimeType: null, fileName: 'report.epub' },
        { fileId: 'D2', type: 'document', fileSize: 100, mimeType: null, fileName: 'archive.tar.gz' },
      ],
    };
    const archive = new ZipArchive({ zlib: { level: 0 } });
    const fetcher = async (): Promise<FileFetchResult> => ({
      kind: 'ok', buffer: Buffer.from('payload'), mimeType: 'application/octet-stream',
    });
    await buildApprovalArchive(archive, [bundle], fetcher, { useFolders: false });
    await archive.finalize();
    const entries = await collectZipEntries(archive);
    // .epub from fileName extension; no duplication.
    expect(entries['01-document-report.epub']).toBeTruthy();
    expect(entries['01-document-report.epub.epub']).toBeUndefined();
    // .tar.gz → take only the final ".gz", produce 02-document-archive.tar.gz
    expect(entries['02-document-archive.tar.gz']).toBeTruthy();
  });

  it('still uses MIME when fileName has a different/wrong extension', async () => {
    // Someone uploads a JPEG named "foo.bak" — trust the actual MIME.
    const bundle: ApprovalBundle = {
      id: 4, alias: 'd', telegramId: '4', createdAt: '2026-05-21T00:00:00Z',
      files: [{ fileId: 'X', type: 'document', fileSize: 100, mimeType: 'image/jpeg', fileName: 'foo.bak' }],
    };
    const archive = new ZipArchive({ zlib: { level: 0 } });
    const fetcher = async (): Promise<FileFetchResult> => ({
      kind: 'ok', buffer: Buffer.from('jpeg-bytes'), mimeType: 'image/jpeg',
    });
    await buildApprovalArchive(archive, [bundle], fetcher, { useFolders: false });
    await archive.finalize();
    const entries = await collectZipEntries(archive);
    expect(entries['01-document-foo.bak.jpg']).toBeTruthy();
  });
});
