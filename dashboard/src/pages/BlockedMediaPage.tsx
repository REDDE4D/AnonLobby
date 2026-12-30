// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
 getBlockedMedia,
 blockMediaApi,
 unblockMedia,
 type BlockedMediaEntry,
} from '../api/client';
import { PageHeader } from '../components/ui';

export default function BlockedMediaPage() {
 const queryClient = useQueryClient();
 const [showBlockForm, setShowBlockForm] = useState(false);
 const [newFileId, setNewFileId] = useState('');
 const [newReason, setNewReason] = useState('');
 const [unblockConfirm, setUnblockConfirm] = useState<number | null>(null);

 const { data, isLoading } = useQuery({
 queryKey: ['blocked-media'],
 queryFn: getBlockedMedia,
 });

 const blockMutation = useMutation({
 mutationFn: ({ fileUniqueId, reason }: { fileUniqueId: string; reason?: string }) =>
 blockMediaApi(fileUniqueId, reason),
 onSuccess: () => {
 queryClient.invalidateQueries({ queryKey: ['blocked-media'] });
 setShowBlockForm(false);
 setNewFileId('');
 setNewReason('');
 },
 });

 const unblockMutation = useMutation({
 mutationFn: unblockMedia,
 onSuccess: () => {
 queryClient.invalidateQueries({ queryKey: ['blocked-media'] });
 setUnblockConfirm(null);
 },
 });

 const media = data?.media || [];

 if (isLoading) {
 return (
 <div className="space-y-6">
 <PageHeader title="Blocked Media" accentColor="var(--color-section-content)" />
 <div className="animate-pulse space-y-3">
 {[1, 2, 3].map((i) => (
 <div key={i} className="h-16 bg-[var(--color-surface-tertiary)] rounded-2xl" />
 ))}
 </div>
 </div>
 );
 }

 return (
 <div className="space-y-6">
 <PageHeader
 title="Blocked Media"
 description={`${media.length} media file${media.length !== 1 ? 's' : ''} blocked`}
 accentColor="var(--color-section-content)"
 actions={
 <button
 onClick={() => setShowBlockForm(true)}
 className="flex items-center gap-2 px-4 py-2.5 bg-red-600 text-white rounded-xl hover:bg-red-700 transition-colors text-[14px] font-medium"
 >
 <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636" />
 </svg>
 Block Media
 </button>
 }
 />

 {/* Block form */}
 {showBlockForm && (
 <div className="glass-panel rounded-2xl p-5">
 <h3 className="text-[15px] font-semibold text-[var(--color-text-primary)] mb-3">Block Media by File ID</h3>
 <form
 onSubmit={(e) => {
 e.preventDefault();
 if (newFileId.trim()) {
 blockMutation.mutate({
 fileUniqueId: newFileId.trim(),
 reason: newReason.trim() || undefined,
 });
 }
 }}
 className="space-y-3"
 >
 <div>
 <label className="block text-[13px] text-[var(--color-text-secondary)] mb-1">File Unique ID</label>
 <input
 type="text"
 value={newFileId}
 onChange={(e) => setNewFileId(e.target.value)}
 placeholder="e.g., AgADAgATx..."
 required
 className="w-full px-4 py-2.5 border border-white/[0.08] rounded-xl bg-[var(--color-surface-tertiary)] text-[15px] text-[var(--color-text-primary)] font-mono focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
 autoFocus
 />
 <p className="text-[12px] text-[var(--color-text-tertiary)] mt-1">
 Usually obtained by replying to media in the bot with /blockmedia
 </p>
 </div>
 <div>
 <label className="block text-[13px] text-[var(--color-text-secondary)] mb-1">Reason (optional)</label>
 <input
 type="text"
 value={newReason}
 onChange={(e) => setNewReason(e.target.value)}
 placeholder="Why is this media being blocked?"
 className="w-full px-4 py-2.5 border border-white/[0.08] rounded-xl bg-[var(--color-surface-tertiary)] text-[15px] text-[var(--color-text-primary)] focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
 />
 </div>
 <div className="flex gap-3 justify-end">
 <button
 type="button"
 onClick={() => {
 setShowBlockForm(false);
 setNewFileId('');
 setNewReason('');
 }}
 className="px-4 py-2.5 text-[var(--color-text-secondary)] hover:bg-black/5 rounded-xl text-[14px] font-medium transition-colors"
 >
 Cancel
 </button>
 <button
 type="submit"
 disabled={!newFileId.trim() || blockMutation.isPending}
 className="px-5 py-2.5 bg-red-600 text-white rounded-xl hover:bg-red-700 text-[14px] font-medium transition-colors disabled:opacity-50"
 >
 {blockMutation.isPending ? 'Blocking...' : 'Block'}
 </button>
 </div>
 {blockMutation.isError && (
 <p className="text-[13px] text-red-500">
 {(blockMutation.error as any)?.response?.data?.error || 'Failed to block media'}
 </p>
 )}
 </form>
 </div>
 )}

 {/* Media list */}
 {media.length === 0 ? (
 <div className="glass-panel rounded-2xl p-12 text-center">
 <div className="w-16 h-16 bg-[var(--color-surface-tertiary)] rounded-2xl flex items-center justify-center mx-auto mb-4">
 <svg className="w-8 h-8 text-[var(--color-text-tertiary)]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
 </svg>
 </div>
 <p className="text-[15px] text-[var(--color-text-secondary)]">No media files are blocked</p>
 <p className="text-[13px] text-[var(--color-text-tertiary)] mt-1">
 Block media via the bot (/blockmedia) or using the button above
 </p>
 </div>
 ) : (
 <div className="glass-panel rounded-2xl overflow-hidden">
 <table className="w-full">
 <thead>
 <tr className="border-b border-white/[0.06]">
 <th className="text-left px-5 py-3 text-[12px] font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider">File ID</th>
 <th className="text-left px-5 py-3 text-[12px] font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider">Reason</th>
 <th className="text-left px-5 py-3 text-[12px] font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider w-44">Blocked</th>
 <th className="text-right px-5 py-3 text-[12px] font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider w-32">Actions</th>
 </tr>
 </thead>
 <tbody>
 {media.map((entry: BlockedMediaEntry) => (
 <tr key={entry.id} className="border-b border-white/[0.04] last:border-0">
 <td className="px-5 py-3.5">
 <code className="text-[13px] text-[var(--color-text-primary)] font-mono bg-[var(--color-surface-secondary)] px-2 py-0.5 rounded">
 {entry.fileUniqueId.length > 24
 ? entry.fileUniqueId.substring(0, 24) + '...'
 : entry.fileUniqueId}
 </code>
 </td>
 <td className="px-5 py-3.5">
 <span className="text-[14px] text-[var(--color-text-secondary)]">
 {entry.reason || <span className="italic text-[var(--color-text-tertiary)]">No reason</span>}
 </span>
 </td>
 <td className="px-5 py-3.5">
 <span className="text-[13px] text-[var(--color-text-secondary)]">
 {new Date(entry.blockedAt).toLocaleString()}
 </span>
 </td>
 <td className="px-5 py-3.5 text-right">
 {unblockConfirm === entry.id ? (
 <div className="flex items-center gap-1 justify-end">
 <button
 onClick={() => unblockMutation.mutate(entry.id)}
 disabled={unblockMutation.isPending}
 className="px-2.5 py-1 text-[12px] font-medium text-green-600 bg-green-500/10 rounded-lg hover:bg-green-100 hover:bg-green-500/20 transition-colors"
 >
 Confirm
 </button>
 <button
 onClick={() => setUnblockConfirm(null)}
 className="px-2.5 py-1 text-[12px] font-medium text-[var(--color-text-secondary)] bg-[var(--color-surface-secondary)] rounded-lg hover:bg-[var(--color-surface-tertiary)] transition-colors"
 >
 Cancel
 </button>
 </div>
 ) : (
 <button
 onClick={() => setUnblockConfirm(entry.id)}
 className="px-3 py-1.5 text-[13px] font-medium text-green-400 bg-green-500/10 rounded-lg hover:bg-green-100 hover:bg-green-500/20 transition-colors"
 >
 Unblock
 </button>
 )}
 </td>
 </tr>
 ))}
 </tbody>
 </table>
 </div>
 )}
 </div>
 );
}
