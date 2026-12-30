// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getModerationCase, getMediaProxyUrl } from '../../api/client';
import { ExclamationTriangleIcon, NoSymbolIcon } from './icons';

interface CaseDetailModalProps {
  caseType: 'warning' | 'ban';
  actionId: number;
  botId: string | undefined;
  onClose: () => void;
}

export default function CaseDetailModal({ caseType, actionId, botId, onClose }: CaseDetailModalProps) {
  const [imageError, setImageError] = useState(false);
  const [imageLoading, setImageLoading] = useState(true);

  const { data: caseDetail, isLoading } = useQuery({
    queryKey: ['moderation-case', caseType, actionId, botId],
    queryFn: () => getModerationCase(caseType, actionId),
    enabled: !!botId,
  });

  const evidence = caseDetail?.evidence;
  const isMedia = evidence?.messageType && ['photo', 'video', 'animation', 'video_note', 'sticker'].includes(evidence.messageType);
  const isVideo = evidence?.messageType && ['video', 'animation', 'video_note'].includes(evidence.messageType);
  const mediaUrl = evidence?.fileId ? getMediaProxyUrl(evidence.fileId) : null;

  const formatDate = (dateStr: string) => {
    const d = new Date(dateStr);
    return d.toLocaleString();
  };

  const formatDuration = (seconds?: number | null) => {
    if (!seconds) return '';
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  const formatFileSize = (bytes?: number | null) => {
    if (!bytes) return '';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / 1048576).toFixed(1)} MB`;
  };

  return (
    <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50" onClick={onClose}>
      <div
        className="glass-panel rounded-2xl shadow-[var(--shadow-xl)] max-w-2xl w-full mx-4 max-h-[90vh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between p-4 md:p-6 border-b border-[var(--color-border-default)]">
          <div className="flex items-center gap-3">
            <div className={`w-10 h-10 rounded-full flex items-center justify-center ${
              caseType === 'ban'
                ? 'bg-red-500/15 text-red-400'
                : 'bg-amber-500/15 text-amber-400'
            }`}>
              {caseType === 'ban' ? <NoSymbolIcon /> : <ExclamationTriangleIcon />}
            </div>
            <div>
              <h3 className="text-[17px] font-semibold text-[var(--color-text-primary)]">
                {caseType === 'ban' ? 'Ban' : 'Warning'} Case #{actionId}
              </h3>
              {caseDetail && (
                <p className="text-[13px] text-[var(--color-text-secondary)]">
                  {formatDate(caseDetail.createdAt)}
                </p>
              )}
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-2 rounded-lg hover:bg-[var(--color-surface-tertiary)] text-[var(--color-text-secondary)] transition-colors"
          >
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        {isLoading ? (
          <div className="flex items-center justify-center py-12">
            <div className="animate-spin rounded-full h-8 w-8 border-2 border-blue-600 border-t-transparent"></div>
          </div>
        ) : caseDetail ? (
          <div className="p-4 md:p-6 space-y-5">
            {/* Case Info */}
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-[12px] font-medium text-[var(--color-text-tertiary)] uppercase tracking-wide mb-1">User</label>
                <p className="text-[14px] font-medium text-[var(--color-text-primary)]">{caseDetail.userAlias || 'Unknown'}</p>
                {caseDetail.userTelegramId && (
                  <p className="text-[12px] text-[var(--color-text-secondary)]">ID: {caseDetail.userTelegramId}</p>
                )}
              </div>
              <div>
                <label className="block text-[12px] font-medium text-[var(--color-text-tertiary)] uppercase tracking-wide mb-1">Moderator</label>
                <p className="text-[14px] font-medium text-[var(--color-text-primary)]">{caseDetail.moderatorAlias || 'System'}</p>
              </div>
            </div>

            {/* Reason */}
            <div>
              <label className="block text-[12px] font-medium text-[var(--color-text-tertiary)] uppercase tracking-wide mb-1">Reason</label>
              <div className="bg-[var(--color-surface-secondary)] rounded-lg p-3 border border-[var(--color-border-default)]">
                <p className="text-[14px] text-[var(--color-text-primary)]">{caseDetail.reason}</p>
              </div>
            </div>

            {/* Flag Info */}
            {caseDetail.flag && (
              <div>
                <label className="block text-[12px] font-medium text-[var(--color-text-tertiary)] uppercase tracking-wide mb-1">Originating Flag</label>
                <div className="bg-[var(--color-surface-secondary)] rounded-lg p-3 border border-[var(--color-border-default)] space-y-1">
                  <p className="text-[13px] text-[var(--color-text-primary)]">
                    <span className="text-[var(--color-text-secondary)]">Flag #{caseDetail.flag.id}</span>
                    {caseDetail.flag.reporterAlias && (
                      <> by <span className="font-medium">{caseDetail.flag.reporterAlias}</span></>
                    )}
                  </p>
                  {caseDetail.flag.reason && (
                    <p className="text-[13px] text-[var(--color-text-secondary)]">Reason: {caseDetail.flag.reason}</p>
                  )}
                  {caseDetail.flag.createdAt && (
                    <p className="text-[12px] text-[var(--color-text-tertiary)]">{formatDate(caseDetail.flag.createdAt)}</p>
                  )}
                </div>
              </div>
            )}

            {/* Evidence */}
            <div>
              <label className="block text-[12px] font-medium text-[var(--color-text-tertiary)] uppercase tracking-wide mb-2">Evidence</label>
              {caseDetail.hasEvidence && evidence ? (
                <div className="bg-[var(--color-surface-secondary)] rounded-lg border border-[var(--color-border-default)] overflow-hidden">
                  {/* Media */}
                  {isMedia && mediaUrl && !imageError && (
                    <div className="p-3">
                      <div className="relative inline-block">
                        {isVideo ? (
                          <video
                            src={mediaUrl}
                            className="max-w-full max-h-[400px] rounded-lg"
                            controls
                            preload="metadata"
                            onError={() => setImageError(true)}
                          />
                        ) : (
                          <>
                            {imageLoading && (
                              <div className="absolute inset-0 bg-[var(--color-surface-tertiary)] rounded-lg animate-pulse flex items-center justify-center min-h-[100px] min-w-[100px]">
                                <div className="w-6 h-6 rounded-full border-2 border-[var(--color-border-strong)] border-t-transparent animate-spin"></div>
                              </div>
                            )}
                            <img
                              src={mediaUrl}
                              alt="Evidence content"
                              className={`max-w-full max-h-[400px] rounded-lg object-contain ${imageLoading ? 'opacity-0' : 'opacity-100'}`}
                              onLoad={() => setImageLoading(false)}
                              onError={() => setImageError(true)}
                            />
                          </>
                        )}
                        {/* Metadata badges */}
                        <div className="absolute top-2 left-2 flex gap-1">
                          <span className="px-2 py-0.5 rounded-full bg-black/60 text-white text-[11px] font-medium">
                            {evidence.messageType}
                          </span>
                          {evidence.duration && (
                            <span className="px-2 py-0.5 rounded-full bg-black/60 text-white text-[11px] font-medium">
                              {formatDuration(evidence.duration)}
                            </span>
                          )}
                        </div>
                      </div>
                      {evidence.fileSize && (
                        <p className="text-[11px] text-[var(--color-text-tertiary)] mt-1">{formatFileSize(evidence.fileSize)}</p>
                      )}
                    </div>
                  )}

                  {/* Image error fallback */}
                  {isMedia && imageError && (
                    <div className="p-3">
                      <div className="bg-[var(--color-surface-tertiary)] rounded-lg p-4 text-center">
                        <p className="text-[13px] text-[var(--color-text-secondary)]">Media could not be loaded</p>
                        <p className="text-[11px] text-[var(--color-text-tertiary)] mt-1">
                          Type: {evidence?.messageType}
                          {evidence?.mimeType && ` (${evidence.mimeType})`}
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Caption / text content */}
                  {evidence.caption && (
                    <div className="p-3 border-t border-[var(--color-border-default)]">
                      <p className="text-[13px] text-[var(--color-text-primary)] whitespace-pre-wrap">{evidence.caption}</p>
                    </div>
                  )}

                  {/* Text-only message */}
                  {evidence.messageType === 'text' && !evidence.caption && (
                    <div className="p-3">
                      <p className="text-[13px] text-[var(--color-text-secondary)] italic">Text message (content not available)</p>
                    </div>
                  )}

                  {/* Non-media, non-text */}
                  {!isMedia && evidence.messageType && evidence.messageType !== 'text' && (
                    <div className="p-3">
                      <p className="text-[13px] text-[var(--color-text-secondary)]">
                        Content type: <span className="font-medium">{evidence.messageType}</span>
                        {evidence.mimeType && ` (${evidence.mimeType})`}
                      </p>
                    </div>
                  )}

                  {/* Fallback: evidence record exists but has no content */}
                  {!isMedia && !evidence.caption && !evidence.messageType && (
                    <div className="p-3">
                      <p className="text-[13px] text-[var(--color-text-secondary)] italic">No message content was captured for this action</p>
                    </div>
                  )}
                </div>
              ) : (
                <div className="bg-[var(--color-surface-secondary)] rounded-lg border border-[var(--color-border-default)] p-4 text-center">
                  <p className="text-[13px] text-[var(--color-text-secondary)]">No evidence captured</p>
                  <p className="text-[11px] text-[var(--color-text-tertiary)] mt-1">
                    This case was created before evidence tracking was enabled
                  </p>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="p-6 text-center">
            <p className="text-[14px] text-[var(--color-text-secondary)]">Case not found</p>
          </div>
        )}
      </div>
    </div>
  );
}
