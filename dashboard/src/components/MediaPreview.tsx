import { useState } from 'react';
import type { MediaItem } from '../types';
import { getMediaProxyUrl } from '../api/client';

interface MediaPreviewProps {
  media: MediaItem[];
  maxVisible?: number;
  onItemClick?: (index: number) => void;
  isLoading?: boolean;
}

// SVG Icons
const PlayIcon = () => (
  <svg className="w-8 h-8" fill="currentColor" viewBox="0 0 24 24">
    <path d="M8 5v14l11-7z" />
  </svg>
);

const DocumentIcon = () => (
  <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m2.25 0H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z" />
  </svg>
);

const MusicIcon = () => (
  <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" d="M9 9l10.5-3m0 6.553v3.75a2.25 2.25 0 01-1.632 2.163l-1.32.377a1.803 1.803 0 11-.99-3.467l2.31-.66a2.25 2.25 0 001.632-2.163zm0 0V2.25L9 5.25v10.303m0 0v3.75a2.25 2.25 0 01-1.632 2.163l-1.32.377a1.803 1.803 0 01-.99-3.467l2.31-.66A2.25 2.25 0 009 15.553z" />
  </svg>
);

const MicrophoneIcon = () => (
  <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" d="M12 18.75a6 6 0 006-6v-1.5m-6 7.5a6 6 0 01-6-6v-1.5m6 7.5v3.75m-3.75 0h7.5M12 15.75a3 3 0 01-3-3V4.5a3 3 0 116 0v8.25a3 3 0 01-3 3z" />
  </svg>
);

const StickerIcon = () => (
  <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" d="M15.182 15.182a4.5 4.5 0 01-6.364 0M21 12a9 9 0 11-18 0 9 9 0 0118 0zM9.75 9.75c0 .414-.168.75-.375.75S9 10.164 9 9.75 9.168 9 9.375 9s.375.336.375.75zm-.375 0h.008v.015h-.008V9.75zm5.625 0c0 .414-.168.75-.375.75s-.375-.336-.375-.75.168-.75.375-.75.375.336.375.75zm-.375 0h.008v.015h-.008V9.75z" />
  </svg>
);

const ImageLoadingPlaceholder = () => (
  <div className="absolute inset-0 bg-gray-100 dark:bg-gray-800 animate-pulse flex items-center justify-center">
    <div className="w-8 h-8 rounded-full border-2 border-gray-300 dark:border-gray-600 border-t-transparent animate-spin"></div>
  </div>
);

const ImageErrorPlaceholder = () => (
  <div className="absolute inset-0 bg-gray-100 dark:bg-gray-800 flex items-center justify-center">
    <span className="text-gray-400 dark:text-gray-500 text-[12px]">Unavailable</span>
  </div>
);

function MediaThumbnail({
  item,
  onClick,
}: {
  item: MediaItem;
  onClick: () => void;
}) {
  const [isLoading, setIsLoading] = useState(true);
  const [hasError, setHasError] = useState(false);

  // Determine if this is a visual media type (has preview)
  const isVisualMedia = ['photo', 'video', 'animation', 'sticker', 'video_note'].includes(item.type);
  const isVideo = ['video', 'animation', 'video_note'].includes(item.type);
  const isAudio = ['audio', 'voice'].includes(item.type);
  const isDocument = item.type === 'document';

  // Get the thumbnail URL
  // For videos without a dedicated thumbnail, don't try to use the video file as image
  const thumbnailUrl = item.thumbnail?.file_id
    ? getMediaProxyUrl(item.thumbnail.file_id)
    : (isVisualMedia && !isVideo)
    ? getMediaProxyUrl(item.fileId)
    : null;

  // Format duration for video/audio
  const formatDuration = (seconds?: number) => {
    if (!seconds) return '';
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  // Format file size
  const formatFileSize = (bytes?: number) => {
    if (!bytes) return '';
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  return (
    <button
      onClick={onClick}
      className="relative aspect-square rounded-lg overflow-hidden bg-gray-100 dark:bg-gray-800 border border-black/[0.04] dark:border-white/[0.08] hover:ring-2 hover:ring-blue-500 transition-all group"
    >
      {thumbnailUrl ? (
        <>
          {isLoading && <ImageLoadingPlaceholder />}
          {hasError && <ImageErrorPlaceholder />}
          <img
            src={thumbnailUrl}
            alt={item.caption || `${item.type} preview`}
            className={`w-full h-full object-cover transition-opacity ${isLoading || hasError ? 'opacity-0' : 'opacity-100'}`}
            onLoad={() => setIsLoading(false)}
            onError={() => {
              setIsLoading(false);
              setHasError(true);
            }}
          />
        </>
      ) : (
        // Non-visual media placeholder (including videos without thumbnails)
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-gray-50 dark:bg-gray-800 text-gray-400 dark:text-gray-500">
          {isVideo && (
            <div className="w-12 h-12 rounded-full bg-black/30 flex items-center justify-center text-white">
              <PlayIcon />
            </div>
          )}
          {isDocument && <DocumentIcon />}
          {isAudio && (item.type === 'voice' ? <MicrophoneIcon /> : <MusicIcon />)}
          {item.type === 'sticker' && <StickerIcon />}
          {!isVideo && <span className="text-[10px] mt-1 uppercase">{item.type}</span>}
          {item.fileName && (
            <span className="text-[9px] mt-0.5 max-w-full truncate px-1" title={item.fileName}>
              {item.fileName}
            </span>
          )}
        </div>
      )}

      {/* Video play overlay - only show on thumbnails, not placeholders */}
      {isVideo && thumbnailUrl && !hasError && (
        <div className="absolute inset-0 flex items-center justify-center">
          <div className="w-12 h-12 rounded-full bg-black/50 flex items-center justify-center text-white opacity-80 group-hover:opacity-100 transition-opacity">
            <PlayIcon />
          </div>
        </div>
      )}

      {/* Duration badge */}
      {(isVideo || isAudio) && item.duration && (
        <div className="absolute bottom-1 right-1 px-1.5 py-0.5 bg-black/70 text-white text-[10px] rounded">
          {formatDuration(item.duration)}
        </div>
      )}

      {/* File size badge for documents */}
      {isDocument && item.fileSize && (
        <div className="absolute bottom-1 right-1 px-1.5 py-0.5 bg-black/70 text-white text-[10px] rounded">
          {formatFileSize(item.fileSize)}
        </div>
      )}

      {/* Type indicator */}
      <div className="absolute top-1 left-1 px-1.5 py-0.5 bg-black/50 text-white text-[9px] rounded uppercase">
        {item.type}
      </div>
    </button>
  );
}

export default function MediaPreview({
  media,
  maxVisible = 6,
  onItemClick,
  isLoading = false,
}: MediaPreviewProps) {
  if (isLoading) {
    return (
      <div className="grid grid-cols-3 gap-2">
        {Array.from({ length: 3 }).map((_, i) => (
          <div
            key={i}
            className="aspect-square rounded-lg bg-gray-100 dark:bg-gray-800 animate-pulse"
          />
        ))}
      </div>
    );
  }

  if (!media || media.length === 0) {
    return (
      <div className="text-[13px] text-gray-400 dark:text-gray-500 italic">
        No media submitted
      </div>
    );
  }

  const visibleMedia = media.slice(0, maxVisible);
  const hiddenCount = media.length - maxVisible;

  return (
    <div className="grid grid-cols-3 gap-2">
      {visibleMedia.map((item, index) => (
        <div key={item.id} className="relative">
          <MediaThumbnail
            item={item}
            onClick={() => onItemClick?.(index)}
          />

          {/* "+N more" overlay on last visible item */}
          {index === maxVisible - 1 && hiddenCount > 0 && (
            <button
              onClick={() => onItemClick?.(index)}
              className="absolute inset-0 bg-black/60 rounded-lg flex items-center justify-center text-white font-medium text-lg hover:bg-black/70 transition-colors"
            >
              +{hiddenCount} more
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
