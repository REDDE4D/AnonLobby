import { useState, useRef, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getApprovalMedia } from '../../api/client';
import MediaPreview from '../MediaPreview';
import MediaLightbox from '../MediaLightbox';
import { CheckIcon, XMarkIcon, InboxIcon } from './icons';

// Custom hook for intersection observer (lazy loading)
function useInView(options?: IntersectionObserverInit) {
  const ref = useRef<HTMLDivElement>(null);
  const [isInView, setIsInView] = useState(false);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        // Once it's in view, keep it in view (don't unload)
        if (entry.isIntersecting) {
          setIsInView(true);
        }
      },
      { threshold: 0.1, rootMargin: '100px', ...options }
    );

    observer.observe(element);
    return () => observer.disconnect();
  }, [options]);

  return { ref, isInView };
}

// Single approval card with media preview
function ApprovalCard({
  approval,
  onApprove,
  onReject,
  isPending,
  botId,
}: {
  approval: any;
  onApprove: (id: number) => void;
  onReject: (id: number) => void;
  isPending: boolean;
  botId: string | undefined;
}) {
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [lightboxIndex, setLightboxIndex] = useState(0);
  const { ref: cardRef, isInView } = useInView();

  // Only fetch media when card is visible (lazy loading) and bot is selected
  const { data: mediaData, isLoading: mediaLoading } = useQuery({
    queryKey: ['approval-media', approval.id, botId],
    queryFn: () => getApprovalMedia(approval.id),
    staleTime: 1000 * 60 * 5, // 5 minutes
    enabled: isInView && approval.messageIds && approval.messageIds.length > 0 && !!botId,
  });

  const media = mediaData?.media || [];

  const handleMediaClick = (index: number) => {
    setLightboxIndex(index);
    setLightboxOpen(true);
  };

  return (
    <div ref={cardRef} className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-4 sm:p-6">
      <div className="flex flex-col sm:flex-row items-start gap-4">
        <div className="w-12 h-12 rounded-full bg-gradient-to-br from-blue-500 to-blue-600 flex items-center justify-center text-white font-semibold text-lg hidden sm:flex">
          {(approval.user?.alias?.[0] || approval.user?.firstName?.[0] || '?').toUpperCase()}
        </div>
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <h3 className="font-semibold text-[15px] text-gray-900 dark:text-white">
              {approval.user?.alias || approval.user?.firstName || 'Unknown User'}
            </h3>
            {approval.user?.username && (
              <span className="text-[13px] text-gray-500 dark:text-gray-400">
                @{approval.user.username}
              </span>
            )}
            <span className="px-2.5 py-1 text-[12px] font-medium rounded-full bg-amber-100 dark:bg-amber-500/20 text-amber-700 dark:text-amber-400">
              Pending
            </span>
          </div>
          <p className="text-[13px] text-gray-500 dark:text-gray-400 mt-1">
            Telegram ID: {approval.user?.telegramId}
          </p>

          {/* Introduction Text */}
          {approval.introductionText && (
            <div className="mt-4 p-4 bg-gray-50 dark:bg-white/5 rounded-xl border border-black/[0.02] dark:border-white/[0.04]">
              <p className="text-[14px] text-gray-600 dark:text-gray-300 leading-relaxed">
                {approval.introductionText}
              </p>
            </div>
          )}

          {/* Media Preview Section */}
          {approval.messageIds && approval.messageIds.length > 0 && (
            <div className="mt-4">
              <p className="text-[13px] font-medium text-gray-500 dark:text-gray-400 mb-2">
                Submitted Media ({media.length || '...'})
              </p>
              <MediaPreview
                media={media}
                maxVisible={6}
                onItemClick={handleMediaClick}
                isLoading={mediaLoading || !isInView || !botId}
              />
            </div>
          )}

          <p className="text-[12px] text-gray-400 dark:text-gray-500 mt-3">
            Submitted {new Date(approval.createdAt).toLocaleString()}
          </p>
        </div>
        <div className="flex gap-2 flex-shrink-0 w-full sm:w-auto">
          <button
            onClick={() => onApprove(approval.id)}
            disabled={isPending}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-[14px] font-medium bg-green-600 text-white rounded-xl hover:bg-green-700 disabled:opacity-50 transition-colors flex-1 sm:flex-initial"
          >
            <CheckIcon />
            Approve
          </button>
          <button
            onClick={() => onReject(approval.id)}
            disabled={isPending}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-[14px] font-medium bg-red-600 text-white rounded-xl hover:bg-red-700 disabled:opacity-50 transition-colors flex-1 sm:flex-initial"
          >
            <XMarkIcon />
            Reject
          </button>
        </div>
      </div>

      {/* Media Lightbox */}
      <MediaLightbox
        media={media}
        currentIndex={lightboxIndex}
        isOpen={lightboxOpen}
        onClose={() => setLightboxOpen(false)}
        onIndexChange={setLightboxIndex}
      />
    </div>
  );
}

export default function ApprovalsTab({
  approvals,
  isLoading,
  onApprove,
  onReject,
  isPending,
  botId,
}: {
  approvals: any[];
  isLoading: boolean;
  onApprove: (id: number) => void;
  onReject: (id: number) => void;
  isPending: boolean;
  botId: string | undefined;
}) {
  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="animate-spin rounded-full h-8 w-8 border-2 border-blue-600 border-t-transparent"></div>
      </div>
    );
  }

  if (!approvals.length) {
    return (
      <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-12 text-center">
        <div className="text-gray-300 dark:text-gray-600 mb-4 flex justify-center">
          <InboxIcon />
        </div>
        <p className="text-[15px] font-medium text-gray-500 dark:text-gray-400">
          No pending approvals
        </p>
        <p className="text-[13px] text-gray-400 dark:text-gray-500 mt-1">
          New user requests will appear here
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {approvals.map((approval) => (
        <ApprovalCard
          key={approval.id}
          approval={approval}
          onApprove={onApprove}
          onReject={onReject}
          isPending={isPending}
          botId={botId}
        />
      ))}
    </div>
  );
}
