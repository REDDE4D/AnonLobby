// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { useState, useRef, useEffect, useCallback } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { getApprovalMedia, bulkApprovalAction, deleteApproval, getApprovalDownloadUrl, downloadApprovalsBulk, getRejectionReasons } from '../../api/client';
import { transferUser, getFederationGroups } from '../../api/federationApi';
import type { FederationGroup } from '../../api/federationApi';
import MediaPreview from '../MediaPreview';
import MediaLightbox from '../MediaLightbox';
import { CheckIcon, XMarkIcon, NoSymbolIcon, InboxIcon, TrashIcon, DownloadIcon } from './icons';
import { RejectModal } from './ModerationModals';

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

// Arrow icon for transfer button
function ArrowRightIcon() {
 return (
  <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" fill="currentColor" className="w-4 h-4">
   <path fillRule="evenodd" d="M2 8a.75.75 0 0 1 .75-.75h8.69L8.22 4.03a.75.75 0 0 1 1.06-1.06l4.5 4.5a.75.75 0 0 1 0 1.06l-4.5 4.5a.75.75 0 0 1-1.06-1.06l3.22-3.22H2.75A.75.75 0 0 1 2 8Z" clipRule="evenodd" />
  </svg>
 );
}

// Single approval card with media preview
function ApprovalCard({
 approval,
 onApprove,
 onReject,
 onBlock,
 onDelete,
 onTransfer,
 isPending,
 botId,
 isSelected,
 onToggleSelect,
 showTransfer,
}: {
 approval: any;
 onApprove: (id: number) => void;
 onReject: (id: number) => void;
 onBlock: (id: number) => void;
 onDelete: (id: number) => void;
 onTransfer: (approval: any) => void;
 isPending: boolean;
 botId: string | undefined;
 isSelected: boolean;
 onToggleSelect: (id: number) => void;
 showTransfer: boolean;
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
 <div ref={cardRef} className={`glass-panel rounded-2xl p-4 sm:p-6 transition-all ${isSelected ? 'ring-2 ring-indigo-500/50' : ''}`}>
 <div className="flex flex-col sm:flex-row items-start gap-4">
 {/* Checkbox */}
 <div className="flex items-center gap-3 flex-shrink-0">
  <input
   type="checkbox"
   checked={isSelected}
   onChange={() => onToggleSelect(approval.id)}
   className="w-4 h-4 rounded border-white/20 bg-white/5 text-indigo-500 focus:ring-indigo-500/50 cursor-pointer"
  />
  <div className="w-12 h-12 rounded-full bg-gradient-to-br from-blue-500 to-blue-600 flex items-center justify-center text-white font-semibold text-lg hidden sm:flex">
  {(approval.user?.alias?.[0] || approval.user?.firstName?.[0] || '?').toUpperCase()}
  </div>
 </div>
 <div className="flex-1 min-w-0">
 <div className="flex items-center gap-2 flex-wrap">
 <h3 className="font-semibold text-[15px] text-[var(--color-text-primary)]">
 {approval.user?.alias || approval.user?.firstName || 'Unknown User'}
 </h3>
 {approval.user?.username && (
 <span className="text-[13px] text-[var(--color-text-secondary)]">
 @{approval.user.username}
 </span>
 )}
 <span className="px-2.5 py-1 text-[12px] font-medium rounded-full bg-amber-500/15 text-amber-400">
 Pending
 </span>
 </div>
 <p className="text-[13px] text-[var(--color-text-secondary)] mt-1">
 Telegram ID: {approval.user?.telegramId}
 </p>

 {/* Introduction Text */}
 {approval.introductionText && (
 <div className="mt-4 p-4 bg-white/[0.02] rounded-xl border border-black/[0.02] border-white/[0.04]">
 <p className="text-[14px] text-[var(--color-text-secondary)] leading-relaxed">
 {approval.introductionText}
 </p>
 </div>
 )}

 {/* Media Preview Section */}
 {approval.messageIds && approval.messageIds.length > 0 && (
 <div className="mt-4">
 <p className="text-[13px] font-medium text-[var(--color-text-secondary)] mb-2">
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

 <p className="text-[12px] text-[var(--color-text-tertiary)] mt-3">
 Submitted {new Date(approval.createdAt).toLocaleString()}
 </p>
 </div>
 <div className="flex gap-2 flex-shrink-0 flex-wrap w-full sm:w-auto">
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
 <button
 onClick={() => onBlock(approval.id)}
 disabled={isPending}
 className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-[14px] font-medium bg-red-900 text-white rounded-xl hover:bg-red-950 disabled:opacity-50 transition-colors flex-1 sm:flex-initial"
 title="Reject and permanently ban"
 >
 <NoSymbolIcon />
 Block
 </button>
 <button
 onClick={() => onDelete(approval.id)}
 disabled={isPending}
 className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-[14px] font-medium bg-[var(--color-surface-tertiary)] text-[var(--color-text-secondary)] rounded-xl hover:bg-[var(--color-surface-hover)] disabled:opacity-50 transition-colors flex-1 sm:flex-initial"
 title="Delete approval without notifying user"
 >
 <TrashIcon />
 Delete
 </button>
 <a
 href={getApprovalDownloadUrl(approval.id)}
 download
 className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-[14px] font-medium bg-slate-700 text-white rounded-xl hover:bg-slate-800 transition-colors flex-1 sm:flex-initial"
 title="Download all submitted media as ZIP"
 >
 <DownloadIcon />
 Download
 </a>
 {showTransfer && (
 <button
  onClick={() => onTransfer(approval)}
  disabled={isPending}
  className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-[14px] font-medium bg-indigo-600 text-white rounded-xl hover:bg-indigo-700 disabled:opacity-50 transition-colors flex-1 sm:flex-initial"
  title="Transfer to another federation bot"
 >
  <ArrowRightIcon />
  Transfer
 </button>
 )}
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
 onBlock,
 onDelete,
 isPending,
 botId,
}: {
 approvals: any[];
 isLoading: boolean;
 onApprove: (id: number) => void;
 onReject: (id: number) => void;
 onBlock: (id: number) => void;
 onDelete: (id: number) => void;
 isPending: boolean;
 botId: string | undefined;
}) {
 const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
 const [transferTarget, setTransferTarget] = useState<any | null>(null);
 const [selectedTargetBot, setSelectedTargetBot] = useState('');
 const [bulkTransferModal, setBulkTransferModal] = useState(false);
 const [bulkRejectModal, setBulkRejectModal] = useState(false);
 const [bulkRejectReason, setBulkRejectReason] = useState('');
 const [bulkRejectReasonId, setBulkRejectReasonId] = useState<number | null>(null);
 const queryClient = useQueryClient();

 // Fetch rejection reasons when bulk reject modal opens
 const { data: rejectionReasonsData, isLoading: rejectionReasonsLoading } = useQuery({
  queryKey: ['rejection-reasons', botId],
  queryFn: () => getRejectionReasons(),
  enabled: bulkRejectModal && !!botId,
  staleTime: 1000 * 60 * 5,
 });

 // Fetch federation groups to check if transfer is available
 const { data: federations } = useQuery({
  queryKey: ['federations'],
  queryFn: getFederationGroups,
  staleTime: 1000 * 60 * 5,
 });

 // Find the federation this bot belongs to
 const federation = federations?.find((f: FederationGroup) =>
  f.bots.some(b => b.id === botId)
 );
 const showTransfer = !!federation;
 const peerBots = federation?.bots.filter(b => b.id !== botId) || [];

 const toggleSelect = useCallback((id: number) => {
  setSelectedIds(prev => {
   const next = new Set(prev);
   if (next.has(id)) next.delete(id);
   else next.add(id);
   return next;
  });
 }, []);

 const selectAll = useCallback(() => {
  if (selectedIds.size === approvals.length) {
   setSelectedIds(new Set());
  } else {
   setSelectedIds(new Set(approvals.map(a => a.id)));
  }
 }, [approvals, selectedIds.size]);

 // Clear selection when approvals change
 useEffect(() => {
  setSelectedIds(prev => {
   const validIds = new Set(approvals.map(a => a.id));
   const cleaned = new Set([...prev].filter(id => validIds.has(id)));
   return cleaned.size !== prev.size ? cleaned : prev;
  });
 }, [approvals]);

 const bulkMutation = useMutation({
  mutationFn: ({ action, ids, reason, reasonId }: { action: 'approve' | 'reject' | 'block' | 'delete'; ids: number[]; reason?: string; reasonId?: number }) =>
   bulkApprovalAction(action, ids, reason, reasonId),
  onSuccess: () => {
   setSelectedIds(new Set());
   setBulkRejectModal(false);
   setBulkRejectReason('');
   setBulkRejectReasonId(null);
   queryClient.refetchQueries({ queryKey: ['approvals'] });
   queryClient.invalidateQueries({ queryKey: ['stats-overview'] });
  },
 });

 // Per-user transfer mutation: transfer as pending (no approval), then delete old approval
 const transferMutation = useMutation({
  mutationFn: async ({ approvalId, telegramId, targetBotId }: { approvalId: number; telegramId: number; targetBotId: string }) => {
   await transferUser(federation!._id, telegramId, targetBotId);
   await deleteApproval(approvalId);
  },
  onSuccess: () => {
   setTransferTarget(null);
   setSelectedTargetBot('');
   queryClient.refetchQueries({ queryKey: ['approvals'] });
   queryClient.invalidateQueries({ queryKey: ['stats-overview'] });
  },
 });

 // Bulk transfer: transfer each as pending, then delete old approvals
 const bulkTransferMutation = useMutation({
  mutationFn: async ({ ids, targetBotId }: { ids: number[]; targetBotId: string }) => {
   const results = [];
   for (const id of ids) {
    const approval = approvals.find(a => a.id === id);
    if (approval?.user?.telegramId) {
     try {
      await transferUser(federation!._id, Number(approval.user.telegramId), targetBotId);
      await deleteApproval(id);
      results.push({ id, success: true });
     } catch {
      results.push({ id, success: false });
     }
    }
   }
   return results;
  },
  onSuccess: () => {
   setSelectedIds(new Set());
   setBulkTransferModal(false);
   setSelectedTargetBot('');
   queryClient.refetchQueries({ queryKey: ['approvals'] });
   queryClient.invalidateQueries({ queryKey: ['stats-overview'] });
  },
 });

 const bulkDownloadMutation = useMutation({
  mutationFn: (ids: number[]) => downloadApprovalsBulk(ids),
  onError: (err: unknown) => {
   const msg = err instanceof Error ? err.message : 'Download failed';
   alert(`Bulk download failed: ${msg}`);
  },
 });

 const selectedCount = selectedIds.size;
 const selectedArray = [...selectedIds];

 if (isLoading) {
 return (
 <div className="flex items-center justify-center h-64">
 <div className="animate-spin rounded-full h-8 w-8 border-2 border-blue-600 border-t-transparent"></div>
 </div>
 );
 }

 if (!approvals.length) {
 return (
 <div className="glass-panel rounded-2xl p-12 text-center">
 <div className="text-[var(--color-border-strong)] mb-4 flex justify-center">
 <InboxIcon />
 </div>
 <p className="text-[15px] font-medium text-[var(--color-text-secondary)]">
 No pending approvals
 </p>
 <p className="text-[13px] text-[var(--color-text-tertiary)] mt-1">
 New user requests will appear here
 </p>
 </div>
 );
 }

 return (
 <div className="space-y-4">
 {/* Bulk Actions Bar */}
 <div className="glass-panel rounded-xl p-3 flex items-center gap-3 flex-wrap">
  <label className="flex items-center gap-2 cursor-pointer text-[13px] text-[var(--color-text-secondary)]">
   <input
    type="checkbox"
    checked={selectedCount === approvals.length && approvals.length > 0}
    onChange={selectAll}
    className="w-4 h-4 rounded border-white/20 bg-white/5 text-indigo-500 focus:ring-indigo-500/50"
   />
   {selectedCount > 0 ? `${selectedCount} selected` : 'Select all'}
  </label>

  {selectedCount > 0 && (
   <>
    <div className="h-5 w-px bg-white/10" />
    <button
     onClick={() => bulkMutation.mutate({ action: 'approve', ids: selectedArray })}
     disabled={bulkMutation.isPending}
     className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[13px] font-medium bg-green-600 text-white rounded-lg hover:bg-green-700 disabled:opacity-50 transition-colors"
    >
     <CheckIcon /> Approve
    </button>
    <button
     onClick={() => {
      setBulkRejectReason('');
      setBulkRejectReasonId(null);
      setBulkRejectModal(true);
     }}
     disabled={bulkMutation.isPending}
     className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[13px] font-medium bg-red-600 text-white rounded-lg hover:bg-red-700 disabled:opacity-50 transition-colors"
    >
     <XMarkIcon /> Reject
    </button>
    <button
     onClick={() => bulkMutation.mutate({ action: 'block', ids: selectedArray })}
     disabled={bulkMutation.isPending}
     className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[13px] font-medium bg-red-900 text-white rounded-lg hover:bg-red-950 disabled:opacity-50 transition-colors"
    >
     <NoSymbolIcon /> Block
    </button>
    <button
     onClick={() => bulkMutation.mutate({ action: 'delete', ids: selectedArray })}
     disabled={bulkMutation.isPending}
     className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[13px] font-medium bg-[var(--color-surface-tertiary)] text-[var(--color-text-secondary)] rounded-lg hover:bg-[var(--color-surface-hover)] disabled:opacity-50 transition-colors"
    >
     <TrashIcon /> Delete
    </button>
    <button
     onClick={() => bulkDownloadMutation.mutate(selectedArray)}
     disabled={bulkDownloadMutation.isPending || bulkMutation.isPending}
     className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[13px] font-medium bg-slate-700 text-white rounded-lg hover:bg-slate-800 disabled:opacity-50 transition-colors"
     title="Download media for selected approvals as ZIP"
    >
     <DownloadIcon /> Download
    </button>
    {showTransfer && (
     <button
      onClick={() => { setBulkTransferModal(true); setSelectedTargetBot(''); }}
      disabled={bulkMutation.isPending}
      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[13px] font-medium bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 disabled:opacity-50 transition-colors"
     >
      <ArrowRightIcon /> Transfer
     </button>
    )}
   </>
  )}

  {(bulkMutation.isPending || bulkDownloadMutation.isPending) && (
   <span className="text-[12px] text-[var(--color-text-tertiary)] ml-auto">
    {bulkDownloadMutation.isPending ? 'Preparing ZIP...' : 'Processing...'}
   </span>
  )}
 </div>

 {approvals.map((approval) => (
 <ApprovalCard
 key={approval.id}
 approval={approval}
 onApprove={onApprove}
 onReject={onReject}
 onBlock={onBlock}
 onDelete={onDelete}
 onTransfer={(a) => { setTransferTarget(a); setSelectedTargetBot(''); }}
 isPending={isPending || bulkMutation.isPending}
 botId={botId}
 isSelected={selectedIds.has(approval.id)}
 onToggleSelect={toggleSelect}
 showTransfer={showTransfer}
 />
 ))}

 {/* Per-User Transfer Modal */}
 {transferTarget && federation && (
  <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60" onClick={() => setTransferTarget(null)}>
   <div className="glass-panel rounded-2xl p-6 w-full max-w-md mx-4" onClick={e => e.stopPropagation()}>
    <h3 className="text-lg font-semibold mb-4">Transfer User</h3>
    <p className="text-sm text-[var(--color-text-secondary)] mb-4">
     Transfer <strong>{transferTarget.user?.alias || transferTarget.user?.firstName || 'user'}</strong> (ID: {transferTarget.user?.telegramId}) to another bot.
     Their pending approval will be migrated to the target bot.
    </p>

    <select
     className="w-full p-2.5 rounded-lg border border-white/10 bg-white/5 text-[var(--color-text-primary)] mb-4"
     value={selectedTargetBot}
     onChange={e => setSelectedTargetBot(e.target.value)}
    >
     <option value="">Select target bot...</option>
     {peerBots.map(bot => (
      <option key={bot.id} value={bot.id}>
       {bot.name}{bot.telegramBotUsername ? ` (@${bot.telegramBotUsername})` : ''}
      </option>
     ))}
    </select>

    {transferMutation.isError && (
     <p className="text-sm text-red-400 mb-3">Transfer failed. Please try again.</p>
    )}

    <div className="flex gap-2 justify-end">
     <button
      onClick={() => setTransferTarget(null)}
      className="px-4 py-2 text-sm font-medium rounded-lg bg-white/5 text-[var(--color-text-secondary)] hover:bg-white/10 transition-colors"
     >Cancel</button>
     <button
      onClick={() => {
       if (!transferTarget.user?.telegramId || !selectedTargetBot) return;
       transferMutation.mutate({
        approvalId: transferTarget.id,
        telegramId: Number(transferTarget.user.telegramId),
        targetBotId: selectedTargetBot,
       });
      }}
      disabled={!selectedTargetBot || transferMutation.isPending}
      className="px-4 py-2 text-sm font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 transition-colors"
     >
      {transferMutation.isPending ? 'Transferring...' : 'Transfer'}
     </button>
    </div>
   </div>
  </div>
 )}

 {/* Bulk Transfer Modal */}
 {bulkTransferModal && federation && (
  <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60" onClick={() => setBulkTransferModal(false)}>
   <div className="glass-panel rounded-2xl p-6 w-full max-w-md mx-4" onClick={e => e.stopPropagation()}>
    <h3 className="text-lg font-semibold mb-4">Bulk Transfer</h3>
    <p className="text-sm text-[var(--color-text-secondary)] mb-4">
     Transfer {selectedCount} pending approval(s) to another bot. Their approvals will be migrated as pending.
    </p>

    <select
     className="w-full p-2.5 rounded-lg border border-white/10 bg-white/5 text-[var(--color-text-primary)] mb-4"
     value={selectedTargetBot}
     onChange={e => setSelectedTargetBot(e.target.value)}
    >
     <option value="">Select target bot...</option>
     {peerBots.map(bot => (
      <option key={bot.id} value={bot.id}>
       {bot.name}{bot.telegramBotUsername ? ` (@${bot.telegramBotUsername})` : ''}
      </option>
     ))}
    </select>

    {bulkTransferMutation.isError && (
     <p className="text-sm text-red-400 mb-3">Some transfers failed.</p>
    )}

    <div className="flex gap-2 justify-end">
     <button
      onClick={() => setBulkTransferModal(false)}
      className="px-4 py-2 text-sm font-medium rounded-lg bg-white/5 text-[var(--color-text-secondary)] hover:bg-white/10 transition-colors"
     >Cancel</button>
     <button
      onClick={() => {
       if (!selectedTargetBot) return;
       bulkTransferMutation.mutate({ ids: selectedArray, targetBotId: selectedTargetBot });
      }}
      disabled={!selectedTargetBot || bulkTransferMutation.isPending}
      className="px-4 py-2 text-sm font-medium rounded-lg bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-50 transition-colors"
     >
      {bulkTransferMutation.isPending ? 'Processing...' : `Transfer ${selectedCount}`}
     </button>
    </div>
   </div>
  </div>
 )}

 {/* Bulk Reject Modal */}
 {bulkRejectModal && (
  <RejectModal
   showRejectModal={selectedCount}
   rejectReason={bulkRejectReason}
   setRejectReason={setBulkRejectReason}
   selectedReasonId={bulkRejectReasonId}
   setSelectedReasonId={setBulkRejectReasonId}
   rejectionReasonsLoading={rejectionReasonsLoading}
   rejectionReasonsData={rejectionReasonsData}
   onClose={() => {
    setBulkRejectModal(false);
    setBulkRejectReason('');
    setBulkRejectReasonId(null);
   }}
   onRejectNoReason={() =>
    bulkMutation.mutate({
     action: 'reject',
     ids: selectedArray,
     reason: undefined,
     reasonId: undefined,
    })
   }
   onRejectWithReason={() => {
    const selectedReason = rejectionReasonsData?.reasons.find(r => r.id === bulkRejectReasonId);
    bulkMutation.mutate({
     action: 'reject',
     ids: selectedArray,
     reason: bulkRejectReason || selectedReason?.text || undefined,
     reasonId: bulkRejectReasonId || undefined,
    });
   }}
   isPending={bulkMutation.isPending}
  />
 )}
 </div>
 );
}
