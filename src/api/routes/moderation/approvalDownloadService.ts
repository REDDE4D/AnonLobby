// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { Archiver } from 'archiver';

const MIME_TO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'video/x-matroska': 'mkv',
  'audio/ogg': 'ogg',
  'audio/mpeg': 'mp3',
  'audio/mp4': 'm4a',
  'audio/webm': 'weba',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'application/pdf': 'pdf',
  'application/zip': 'zip',
  'image/x-tgsticker': 'tgs',
  'application/x-tgsticker': 'tgs',
};

// Telegram message type → reasonable default extension when no MIME info exists.
const TYPE_TO_EXT: Record<string, string> = {
  photo: 'jpg',
  video: 'mp4',
  animation: 'mp4',
  video_note: 'mp4',
  voice: 'ogg',
  audio: 'mp3',
  sticker: 'webp',
};

export interface ApprovalFile {
  fileId: string;
  type: string;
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

export const TWENTY_MB = 20 * 1024 * 1024;

export function sanitizeAlias(alias: string | null, telegramId: string | number): string {
  const cleaned = (alias ?? '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24);
  return cleaned.length > 0 ? cleaned : `user-${telegramId}`;
}

function sanitizeFileNamePart(name: string): string {
  return name.replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 64);
}

function normalizeMime(mime: string): string {
  // Strip charset/params: "image/jpeg; charset=binary" → "image/jpeg".
  return mime.split(';')[0].trim().toLowerCase();
}

function extFromFileName(name: string | null | undefined): string | null {
  if (!name) return null;
  const m = name.match(/\.([A-Za-z0-9]{1,8})$/);
  return m ? m[1].toLowerCase() : null;
}

function pickExt(file: ApprovalFile, fetcherMime: string | null | undefined): string {
  // 1. HTTP Content-Type from the actual download.
  if (fetcherMime) {
    const ext = MIME_TO_EXT[normalizeMime(fetcherMime)];
    if (ext) return ext;
  }
  // 2. MIME stored on the message record.
  if (file.mimeType) {
    const ext = MIME_TO_EXT[normalizeMime(file.mimeType)];
    if (ext) return ext;
  }
  // 3. Extension from the original filename (documents).
  const fromName = extFromFileName(file.fileName);
  if (fromName) return fromName;
  // 4. Map the message type (photo→jpg etc.) so plain photos / stickers /
  //    video_notes never fall through to .bin.
  if (TYPE_TO_EXT[file.type]) return TYPE_TO_EXT[file.type];
  return 'bin';
}

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function entryNameFor(file: ApprovalFile, index: number, mime: string | null | undefined): string {
  const padded = String(index + 1).padStart(2, '0');
  const ext = pickExt(file, mime);

  let namePart = '';
  if (file.fileName) {
    const sanitized = sanitizeFileNamePart(file.fileName);
    // If the filename already ends with the chosen extension, drop it from the
    // name part so we don't produce e.g. "02-document-report.pdf.pdf".
    const existingExt = extFromFileName(sanitized);
    if (existingExt === ext) {
      namePart = `-${sanitized.slice(0, sanitized.length - ext.length - 1)}`;
    } else {
      namePart = `-${sanitized}`;
    }
  }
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
        const sizePart = result.size > 0 ? `${formatSize(result.size)} — ` : '';
        manifestLines.push(
          `  [SKIPPED] ${label}    (${sizePart}exceeds 20MB Bot API limit)`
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
