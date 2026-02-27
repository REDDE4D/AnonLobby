import { useState } from 'react';
import { getMediaProxyUrl } from '../../api/client';
import {
  FlagIcon,
  ExclamationTriangleIcon,
  NoSymbolIcon,
  ShieldCheckIcon,
  XMarkIcon,
} from './icons';

// Component to display flagged message content
function FlaggedContent({ message }: { message: any }) {
  const [imageError, setImageError] = useState(false);
  const [isLoading, setIsLoading] = useState(true);

  if (!message || !message.type) {
    return (
      <p className="text-[13px] text-gray-500 dark:text-gray-400 italic">
        Content not available
      </p>
    );
  }

  const isMedia = ['photo', 'video', 'animation', 'video_note', 'sticker'].includes(message.type);
  const isVideo = ['video', 'animation', 'video_note'].includes(message.type);
  const mediaUrl = message.fileId ? getMediaProxyUrl(message.fileId) : null;

  // Format duration for video
  const formatDuration = (seconds?: number) => {
    if (!seconds) return '';
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  return (
    <div className="space-y-3">
      {/* Media preview */}
      {isMedia && mediaUrl && !imageError && (
        <div className="relative inline-block">
          {isVideo ? (
            <video
              src={mediaUrl}
              className="max-w-full sm:max-w-[300px] max-h-[200px] rounded-lg object-cover"
              controls
              preload="metadata"
              onError={() => setImageError(true)}
            />
          ) : (
            <>
              {isLoading && (
                <div className="absolute inset-0 bg-gray-100 dark:bg-gray-800 rounded-lg animate-pulse flex items-center justify-center">
                  <div className="w-6 h-6 rounded-full border-2 border-gray-300 border-t-transparent animate-spin"></div>
                </div>
              )}
              <img
                src={mediaUrl}
                alt="Flagged content"
                className={`max-w-full sm:max-w-[300px] max-h-[200px] rounded-lg object-cover ${isLoading ? 'opacity-0' : 'opacity-100'}`}
                onLoad={() => setIsLoading(false)}
                onError={() => {
                  setIsLoading(false);
                  setImageError(true);
                }}
              />
            </>
          )}
          {/* Duration badge for video */}
          {isVideo && message.duration && (
            <div className="absolute bottom-2 right-2 px-1.5 py-0.5 bg-black/70 text-white text-[10px] rounded">
              {formatDuration(message.duration)}
            </div>
          )}
        </div>
      )}

      {/* Media error or unavailable */}
      {isMedia && (imageError || !mediaUrl) && (
        <div className="w-[150px] h-[100px] bg-gray-100 dark:bg-gray-800 rounded-lg flex items-center justify-center">
          <span className="text-[12px] text-gray-400">Media unavailable</span>
        </div>
      )}

      {/* Caption/text content */}
      {message.caption && (
        <p className="text-[14px] text-gray-700 dark:text-gray-300 whitespace-pre-wrap">
          {message.caption}
        </p>
      )}

      {/* Message type badge */}
      <div className="flex items-center gap-2">
        <span className="text-[11px] px-2 py-1 bg-gray-200 dark:bg-gray-700 text-gray-600 dark:text-gray-300 rounded uppercase">
          {message.type}
        </span>
        {message.createdAt && (
          <span className="text-[11px] text-gray-400">
            Sent {new Date(message.createdAt).toLocaleString()}
          </span>
        )}
      </div>
    </div>
  );
}

export default function FlagsTab({
  flags,
  isLoading,
  onResolve,
  onDismiss,
  onWarn,
  onBan,
  isPending,
}: {
  flags: any[];
  isLoading: boolean;
  onResolve: (id: number) => void;
  onDismiss: (id: number) => void;
  onWarn: (id: number) => void;
  onBan: (id: number) => void;
  isPending: boolean;
}) {
  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-2 border-blue-600 border-t-transparent"></div>
      </div>
    );
  }

  if (!flags.length) {
    return (
      <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-12 text-center">
        <div className="text-gray-300 dark:text-gray-600 mb-4 flex justify-center">
          <FlagIcon />
        </div>
        <p className="text-[15px] font-medium text-gray-500 dark:text-gray-400">
          No open flags
        </p>
        <p className="text-[13px] text-gray-400 dark:text-gray-500 mt-1">
          Content reports will appear here
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {flags.map((flag) => (
        <div
          key={flag.id}
          className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-4 sm:p-6"
        >
          <div className="flex flex-col sm:flex-row items-start gap-4">
            <div className="w-10 h-10 rounded-full bg-red-100 dark:bg-red-500/20 flex items-center justify-center text-red-600 dark:text-red-400 flex-shrink-0 hidden sm:flex">
              <FlagIcon />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-semibold text-[15px] text-red-600 dark:text-red-400">
                  {flag.flaggedAlias}
                </span>
                <span className="text-[13px] text-gray-400 dark:text-gray-500">flagged by</span>
                <span className="text-[14px] text-gray-600 dark:text-gray-300">
                  {flag.reporterAlias}
                </span>
              </div>

              {/* Flagged reason */}
              {flag.reason && (
                <div className="mt-3 p-3 bg-amber-50 dark:bg-amber-500/10 rounded-xl border border-amber-100 dark:border-amber-500/20">
                  <p className="text-[13px] text-amber-800 dark:text-amber-300">
                    <span className="font-medium">Reason: </span>{flag.reason}
                  </p>
                </div>
              )}

              {/* Flagged content */}
              <div className="mt-4 p-4 bg-gray-50 dark:bg-white/5 rounded-xl border border-gray-200 dark:border-white/10">
                <p className="text-[11px] uppercase tracking-wider text-gray-400 dark:text-gray-500 font-medium mb-2">
                  Flagged Content
                </p>
                <FlaggedContent message={flag.message} />
              </div>

              <p className="text-[12px] text-gray-400 dark:text-gray-500 mt-3">
                Reported {new Date(flag.createdAt).toLocaleString()}
              </p>
            </div>
            <div className="flex flex-col gap-2 flex-shrink-0 w-full sm:w-auto">
              {/* Action buttons - 2x2 grid */}
              <div className="flex gap-2">
                <button
                  onClick={() => onWarn(flag.id)}
                  disabled={isPending}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 text-[14px] font-medium bg-orange-600 text-white rounded-xl hover:bg-orange-700 disabled:opacity-50 transition-colors"
                  title="Issue a warning to the flagged user"
                >
                  <ExclamationTriangleIcon />
                  Warn
                </button>
                <button
                  onClick={() => onBan(flag.id)}
                  disabled={isPending}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 text-[14px] font-medium bg-red-600 text-white rounded-xl hover:bg-red-700 disabled:opacity-50 transition-colors"
                  title="Permanently ban the flagged user"
                >
                  <NoSymbolIcon />
                  Ban
                </button>
              </div>
              <div className="flex gap-2">
                <button
                  onClick={() => onResolve(flag.id)}
                  disabled={isPending}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 text-[14px] font-medium bg-green-600 text-white rounded-xl hover:bg-green-700 disabled:opacity-50 transition-colors"
                  title="Mark as resolved without action"
                >
                  <ShieldCheckIcon />
                  Resolve
                </button>
                <button
                  onClick={() => onDismiss(flag.id)}
                  disabled={isPending}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 text-[14px] font-medium bg-gray-500 text-white rounded-xl hover:bg-gray-600 disabled:opacity-50 transition-colors"
                  title="Dismiss as invalid or false report"
                >
                  <XMarkIcon />
                  Dismiss
                </button>
              </div>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
