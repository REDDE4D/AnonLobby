import { useEffect, useCallback, useState, useRef } from 'react';
import type { MediaItem } from '../types';
import { getMediaProxyUrl } from '../api/client';

interface MediaLightboxProps {
  media: MediaItem[];
  currentIndex: number;
  isOpen: boolean;
  onClose: () => void;
  onIndexChange: (index: number) => void;
}

// SVG Icons
const CloseIcon = () => (
  <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
  </svg>
);

const ChevronLeftIcon = () => (
  <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" d="M15.75 19.5L8.25 12l7.5-7.5" />
  </svg>
);

const ChevronRightIcon = () => (
  <svg className="w-8 h-8" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" />
  </svg>
);

const DownloadIcon = () => (
  <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3" />
  </svg>
);

const DocumentIcon = () => (
  <svg className="w-16 h-16" fill="none" viewBox="0 0 24 24" strokeWidth={1} stroke="currentColor">
    <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m2.25 0H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z" />
  </svg>
);

function formatFileSize(bytes?: number): string {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export default function MediaLightbox({
  media,
  currentIndex,
  isOpen,
  onClose,
  onIndexChange,
}: MediaLightboxProps) {
  const [isLoading, setIsLoading] = useState(true);
  const [hasError, setHasError] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);

  const currentItem = media[currentIndex];
  const hasNext = currentIndex < media.length - 1;
  const hasPrev = currentIndex > 0;

  const goNext = useCallback(() => {
    if (hasNext) {
      setIsLoading(true);
      setHasError(false);
      onIndexChange(currentIndex + 1);
    }
  }, [hasNext, currentIndex, onIndexChange]);

  const goPrev = useCallback(() => {
    if (hasPrev) {
      setIsLoading(true);
      setHasError(false);
      onIndexChange(currentIndex - 1);
    }
  }, [hasPrev, currentIndex, onIndexChange]);

  // Handle keyboard navigation
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      switch (e.key) {
        case 'Escape':
          onClose();
          break;
        case 'ArrowLeft':
          goPrev();
          break;
        case 'ArrowRight':
          goNext();
          break;
        case ' ':
          // Play/pause video
          if (videoRef.current) {
            e.preventDefault();
            if (videoRef.current.paused) {
              videoRef.current.play();
            } else {
              videoRef.current.pause();
            }
          }
          if (audioRef.current) {
            e.preventDefault();
            if (audioRef.current.paused) {
              audioRef.current.play();
            } else {
              audioRef.current.pause();
            }
          }
          break;
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose, goNext, goPrev]);

  // Prevent body scroll when lightbox is open
  useEffect(() => {
    if (isOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [isOpen]);

  // Reset loading state when index changes
  useEffect(() => {
    setIsLoading(true);
    setHasError(false);
  }, [currentIndex]);

  if (!isOpen || !currentItem) return null;

  const isVisualMedia = ['photo', 'video', 'animation', 'sticker', 'video_note'].includes(currentItem.type);
  const isVideo = ['video', 'animation', 'video_note'].includes(currentItem.type);
  const isAudio = ['audio', 'voice'].includes(currentItem.type);
  const isDocument = currentItem.type === 'document';

  const mediaUrl = getMediaProxyUrl(currentItem.fileId);
  const downloadUrl = mediaUrl;

  const renderMediaContent = () => {
    if (hasError) {
      return (
        <div className="flex flex-col items-center justify-center text-white/70">
          <DocumentIcon />
          <p className="mt-4 text-lg">Failed to load media</p>
          <p className="text-sm text-white/50">The file may no longer be available</p>
        </div>
      );
    }

    if (isVideo) {
      return (
        <div className="relative max-w-full max-h-full">
          {isLoading && (
            <div className="absolute inset-0 flex items-center justify-center">
              <div className="w-12 h-12 rounded-full border-3 border-white/30 border-t-white animate-spin"></div>
            </div>
          )}
          <video
            ref={videoRef}
            src={mediaUrl}
            controls
            autoPlay
            className="max-w-full max-h-[80vh] rounded-lg"
            onLoadedData={() => setIsLoading(false)}
            onError={() => {
              setIsLoading(false);
              setHasError(true);
            }}
          />
        </div>
      );
    }

    if (isAudio) {
      return (
        <div className="flex flex-col items-center justify-center p-8 bg-white/5 rounded-2xl">
          <div className="w-32 h-32 rounded-full bg-gradient-to-br from-purple-500 to-blue-500 flex items-center justify-center mb-6">
            <svg className="w-16 h-16 text-white" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" d="M9 9l10.5-3m0 6.553v3.75a2.25 2.25 0 01-1.632 2.163l-1.32.377a1.803 1.803 0 11-.99-3.467l2.31-.66a2.25 2.25 0 001.632-2.163zm0 0V2.25L9 5.25v10.303m0 0v3.75a2.25 2.25 0 01-1.632 2.163l-1.32.377a1.803 1.803 0 01-.99-3.467l2.31-.66A2.25 2.25 0 009 15.553z" />
            </svg>
          </div>
          <audio
            ref={audioRef}
            src={mediaUrl}
            controls
            autoPlay
            className="w-full max-w-md"
            onLoadedData={() => setIsLoading(false)}
            onError={() => {
              setIsLoading(false);
              setHasError(true);
            }}
          />
          {currentItem.fileName && (
            <p className="mt-4 text-white/70 text-sm">{currentItem.fileName}</p>
          )}
        </div>
      );
    }

    if (isDocument) {
      return (
        <div className="flex flex-col items-center justify-center p-8 bg-white/5 rounded-2xl">
          <DocumentIcon />
          <p className="mt-4 text-white text-lg font-medium">
            {currentItem.fileName || 'Document'}
          </p>
          {currentItem.fileSize && (
            <p className="text-white/50 text-sm">{formatFileSize(currentItem.fileSize)}</p>
          )}
          {currentItem.mimeType && (
            <p className="text-white/50 text-xs mt-1">{currentItem.mimeType}</p>
          )}
          <a
            href={downloadUrl}
            download={currentItem.fileName || 'document'}
            className="mt-6 inline-flex items-center gap-2 px-4 py-2 bg-blue-600 text-white rounded-lg hover:bg-blue-700 transition-colors"
          >
            <DownloadIcon />
            Download
          </a>
        </div>
      );
    }

    // Photo/Image
    return (
      <div className="relative">
        {isLoading && (
          <div className="absolute inset-0 flex items-center justify-center">
            <div className="w-12 h-12 rounded-full border-3 border-white/30 border-t-white animate-spin"></div>
          </div>
        )}
        <img
          src={mediaUrl}
          alt={currentItem.caption || 'Media preview'}
          className={`max-w-full max-h-[80vh] rounded-lg transition-opacity ${isLoading ? 'opacity-0' : 'opacity-100'}`}
          onLoad={() => setIsLoading(false)}
          onError={() => {
            setIsLoading(false);
            setHasError(true);
          }}
        />
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/90 backdrop-blur-sm flex items-center justify-center"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      {/* Close button */}
      <button
        onClick={onClose}
        className="absolute top-4 right-4 z-10 w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white transition-colors"
        title="Close (Esc)"
      >
        <CloseIcon />
      </button>

      {/* Navigation buttons */}
      {hasPrev && (
        <button
          onClick={goPrev}
          className="absolute left-4 z-10 w-12 h-12 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white transition-colors"
          title="Previous (Left arrow)"
        >
          <ChevronLeftIcon />
        </button>
      )}

      {hasNext && (
        <button
          onClick={goNext}
          className="absolute right-4 z-10 w-12 h-12 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white transition-colors"
          title="Next (Right arrow)"
        >
          <ChevronRightIcon />
        </button>
      )}

      {/* Main content */}
      <div className="relative max-w-[90vw] max-h-[90vh] flex flex-col items-center">
        {renderMediaContent()}

        {/* Caption */}
        {currentItem.caption && (
          <div className="mt-4 px-4 py-2 bg-black/50 rounded-lg max-w-xl">
            <p className="text-white/90 text-sm">{currentItem.caption}</p>
          </div>
        )}

        {/* Counter */}
        <div className="mt-4 text-white/50 text-sm">
          {currentIndex + 1} of {media.length}
        </div>
      </div>

      {/* Download button for visual media */}
      {isVisualMedia && !hasError && (
        <a
          href={downloadUrl}
          download
          className="absolute bottom-4 right-4 z-10 w-10 h-10 rounded-full bg-white/10 hover:bg-white/20 flex items-center justify-center text-white transition-colors"
          title="Download"
        >
          <DownloadIcon />
        </a>
      )}

      {/* Thumbnail strip */}
      {media.length > 1 && (
        <div className="absolute bottom-4 left-1/2 transform -translate-x-1/2 flex gap-2 p-2 bg-black/50 rounded-lg max-w-[80vw] overflow-x-auto">
          {media.map((item, index) => {
            const thumbUrl = item.thumbnail?.file_id
              ? getMediaProxyUrl(item.thumbnail.file_id)
              : ['photo', 'video', 'animation', 'sticker', 'video_note'].includes(item.type)
              ? getMediaProxyUrl(item.fileId)
              : null;

            return (
              <button
                key={item.id}
                onClick={() => {
                  setIsLoading(true);
                  setHasError(false);
                  onIndexChange(index);
                }}
                className={`w-12 h-12 rounded flex-shrink-0 overflow-hidden border-2 transition-all ${
                  index === currentIndex
                    ? 'border-blue-500 ring-2 ring-blue-500/50'
                    : 'border-transparent hover:border-white/30'
                }`}
              >
                {thumbUrl ? (
                  <img
                    src={thumbUrl}
                    alt=""
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full bg-white/10 flex items-center justify-center text-white/50 text-[8px] uppercase">
                    {item.type.slice(0, 3)}
                  </div>
                )}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
