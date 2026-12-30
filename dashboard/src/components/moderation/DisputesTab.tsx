// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

// dashboard/src/components/moderation/DisputesTab.tsx
import { useState } from 'react';
import { getMediaProxyUrl } from '../../api/client';
import type { Dispute } from '../../api/client';
import { FlagIcon, ShieldCheckIcon, XMarkIcon } from './icons';
import type { MaterializeManifest } from '../../api/disputePreviewApi';

// Bot API download cap on api.telegram.org. getFile/download fails above this,
// so the proxy can never serve such files — surface that instead of a generic
// "unavailable" message.
const TWENTY_MB = 20 * 1024 * 1024;

/**
 * Build an accurate placeholder for a media pane. The pane falls back to this
 * text when there is no file_id OR when the media element fails to load, so the
 * message must cover both: a missing file vs. a present-but-unrenderable one.
 */
function mediaPlaceholder(
  telegramFileId: string | null,
  fileSize: number | null,
): string {
  if (!telegramFileId) return 'Media no longer available';
  if (fileSize != null && fileSize > TWENTY_MB) {
    return 'Too large to preview (exceeds Telegram’s 20 MB download limit)';
  }
  return 'Media could not be loaded';
}

function FilePane({
  title,
  alias,
  reputation,
  joinedAt,
  telegramFileId,
  mimeType,
  sentAt,
  placeholder,
  directUrl,
  loading,
}: {
  title: string;
  alias: string | null;
  reputation: number | null;
  joinedAt: string | null;
  telegramFileId: string | null;
  mimeType: string | null;
  sentAt: string | null;
  placeholder: string;
  directUrl?: string | null;
  loading?: boolean;
}) {
  const [imageError, setImageError] = useState(false);
  const isVideo = (mimeType ?? '').startsWith('video/');
  const proxyUrl = telegramFileId ? getMediaProxyUrl(telegramFileId) : null;
  const url = directUrl ?? proxyUrl;

  return (
    <div className="flex-1 min-w-0 p-3 rounded-xl border border-[var(--color-border-default)] bg-white/[0.02]">
      <p className="text-[11px] uppercase tracking-wider text-[var(--color-text-tertiary)] font-medium mb-2">
        {title}
      </p>
      <div className="text-[13px] text-[var(--color-text-secondary)] mb-2">
        <span className="font-medium text-[var(--color-text-primary)]">
          {alias ?? 'unknown'}
        </span>
        {reputation !== null && (
          <span className="ml-2 text-[12px] text-[var(--color-text-tertiary)]">
            rep {reputation}
          </span>
        )}
        {joinedAt && (
          <span className="ml-2 text-[12px] text-[var(--color-text-tertiary)]">
            joined {new Date(joinedAt).toLocaleDateString()}
          </span>
        )}
      </div>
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
          <span className="text-[12px] text-[var(--color-text-tertiary)]">
            {placeholder}
          </span>
        </div>
      )}
      {sentAt && (
        <p className="text-[11px] text-[var(--color-text-tertiary)] mt-2">
          Sent {new Date(sentAt).toLocaleString()}
        </p>
      )}
    </div>
  );
}

export default function DisputesTab({
  disputes,
  isLoading,
  onConfirm,
  onWhitelist,
  onDismiss,
  isPending,
  onViewCase,
  materializingId,
  previews,
  previewError,
  previewUrl,
}: {
  disputes: Dispute[];
  isLoading: boolean;
  onConfirm: (id: number) => void;
  onWhitelist: (id: number) => void;
  onDismiss: (id: number) => void;
  isPending: boolean;
  onViewCase: (d: Dispute) => void;
  materializingId: number | null;
  previews: Record<number, MaterializeManifest>;
  previewError: Record<number, string>;
  previewUrl: (disputeId: number, side: 'previous' | 'new') => string;
}) {
  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-2 border-blue-600 border-t-transparent" />
      </div>
    );
  }

  if (!disputes.length) {
    return (
      <div className="glass-panel rounded-2xl p-12 text-center">
        <div className="text-[var(--color-border-strong)] mb-4 flex justify-center">
          <FlagIcon />
        </div>
        <p className="text-[15px] font-medium text-[var(--color-text-secondary)]">
          No open disputes
        </p>
        <p className="text-[13px] text-[var(--color-text-tertiary)] mt-1">
          Cross-user duplicate disputes will appear here
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {disputes.map((d) => {
        // Tier-1 matches share a file_unique_id, so getOrCreateFile collapses
        // both sides onto the same files row — whitelisting a file against
        // itself is meaningless (and throws server-side). Only offer it when the
        // two sides are genuinely distinct file rows.
        const sameFile =
          d.previous_file_id !== null &&
          d.previous_file_id === d.new_file_id;
        const canWhitelist =
          d.previous_file_id !== null &&
          d.new_file_id !== null &&
          !sameFile;

        const prevTooBig = (d.previous_file_size ?? 0) > TWENTY_MB;
        const newTooBig = (d.new_file_size ?? 0) > TWENTY_MB;
        const needsMaterialize = (prevTooBig || newTooBig) && !previews[d.id];
        const isMaterializing = materializingId === d.id;
        const manifest = previews[d.id];
        const hasSide = (side: 'previous' | 'new') => !!manifest?.sides.find((s) => s.side === side);

        return (
          <div key={d.id} className="glass-panel rounded-2xl p-4 sm:p-6">
            <div className="flex flex-wrap items-center gap-2 mb-2">
              <span className="text-[13px] font-semibold text-amber-400">
                Cross-user duplicate dispute
              </span>
              <span className="text-[11px] px-2 py-0.5 rounded bg-[var(--color-surface-tertiary)] text-[var(--color-text-secondary)]">
                tier {d.tier}
              </span>
              <span className="text-[12px] text-[var(--color-text-tertiary)]">
                {new Date(d.created_at).toLocaleString()}
              </span>
            </div>

            <p className="text-[13px] text-[var(--color-text-secondary)] mb-4">
              The system matched these as the same media.{' '}
              <span className="text-[var(--color-text-primary)]">
                {d.disputer_alias ?? 'A user'}
              </span>{' '}
              says they are not duplicates.
            </p>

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

            <div className="flex flex-col sm:flex-row gap-3">
              <FilePane
                title="Previous post"
                alias={d.original_sender_alias}
                reputation={d.original_sender_reputation}
                joinedAt={d.original_sender_joined_at}
                telegramFileId={d.previous_telegram_file_id}
                mimeType={d.previous_mime_type}
                sentAt={d.previous_message_created_at}
                placeholder={mediaPlaceholder(
                  d.previous_telegram_file_id,
                  d.previous_file_size,
                )}
                directUrl={hasSide('previous') ? previewUrl(d.id, 'previous') : null}
                loading={isMaterializing && prevTooBig}
              />
              <FilePane
                title="New post (disputed)"
                alias={d.disputer_alias}
                reputation={d.disputer_reputation}
                joinedAt={d.disputer_joined_at}
                telegramFileId={d.new_telegram_file_id}
                mimeType={d.new_mime_type}
                sentAt={d.created_at}
                placeholder={mediaPlaceholder(
                  d.new_telegram_file_id,
                  d.new_file_size,
                )}
                directUrl={hasSide('new') ? previewUrl(d.id, 'new') : null}
                loading={isMaterializing && newTooBig}
              />
            </div>

            <div className="flex flex-wrap gap-2 mt-4">
              <button
                onClick={() => onConfirm(d.id)}
                disabled={isPending}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 text-[14px] font-medium bg-green-600 text-white rounded-xl hover:bg-green-700 disabled:opacity-50 transition-colors"
                title="Reviewer agrees these are duplicates"
              >
                <ShieldCheckIcon />
                Confirm duplicate
              </button>
              <button
                onClick={() => onWhitelist(d.id)}
                disabled={isPending || !canWhitelist}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 text-[14px] font-medium bg-blue-600 text-white rounded-xl hover:bg-blue-700 disabled:opacity-50 transition-colors"
                title={
                  canWhitelist
                    ? 'Add the pair to the dedupe whitelist'
                    : sameFile
                      ? 'Identical file (same file_unique_id) — nothing to whitelist'
                      : 'Cannot whitelist — one or both files are unavailable'
                }
              >
                Whitelist pair
              </button>
              <button
                onClick={() => onDismiss(d.id)}
                disabled={isPending}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 text-[14px] font-medium bg-[var(--color-surface-tertiary)] text-[var(--color-text-primary)] rounded-xl hover:bg-[var(--color-border-strong)] disabled:opacity-50 transition-colors"
                title="Junk dispute — close without whitelisting"
              >
                <XMarkIcon />
                Dismiss
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
}
