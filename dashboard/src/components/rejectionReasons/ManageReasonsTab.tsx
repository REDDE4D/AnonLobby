// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
 getRejectionReasons,
 createRejectionReason,
 updateRejectionReason,
 toggleRejectionReason,
 deleteRejectionReason,
 getRejectionReasonStats,
 type RejectionReason,
} from '../../api/client';
import { useBot } from '../../context/BotContext';
import { CopyRejectionReasonsModal } from './CopyRejectionReasonsModal';
import { ImportRejectionReasonsModal } from './ImportRejectionReasonsModal';

export function ManageReasonsTab() {
 const queryClient = useQueryClient();
 const { bots, currentBot, isMultiBot } = useBot();
 const [showCreate, setShowCreate] = useState(false);
 const [editingId, setEditingId] = useState<number | null>(null);
 const [editText, setEditText] = useState('');
 const [newText, setNewText] = useState('');
 const [deleteConfirm, setDeleteConfirm] = useState<number | null>(null);
 const [showCopyModal, setShowCopyModal] = useState(false);
 const [showImportModal, setShowImportModal] = useState(false);

 const { data, isLoading } = useQuery({
 queryKey: ['rejection-reasons-all'],
 queryFn: () => getRejectionReasons(true),
 });

 const { data: statsData } = useQuery({
 queryKey: ['rejection-reason-stats'],
 queryFn: getRejectionReasonStats,
 });

 const createMutation = useMutation({
 mutationFn: createRejectionReason,
 onSuccess: () => {
 queryClient.invalidateQueries({ queryKey: ['rejection-reasons-all'] });
 setShowCreate(false);
 setNewText('');
 },
 });

 const updateMutation = useMutation({
 mutationFn: ({ id, text }: { id: number; text: string }) => updateRejectionReason(id, text),
 onSuccess: () => {
 queryClient.invalidateQueries({ queryKey: ['rejection-reasons-all'] });
 setEditingId(null);
 },
 });

 const toggleMutation = useMutation({
 mutationFn: toggleRejectionReason,
 onSuccess: () => queryClient.invalidateQueries({ queryKey: ['rejection-reasons-all'] }),
 });

 const deleteMutation = useMutation({
 mutationFn: deleteRejectionReason,
 onSuccess: () => {
 queryClient.invalidateQueries({ queryKey: ['rejection-reasons-all'] });
 queryClient.invalidateQueries({ queryKey: ['rejection-reason-stats'] });
 setDeleteConfirm(null);
 },
 });

 const reasons = data?.reasons || [];
 const stats = statsData?.stats || [];
 const activeCount = reasons.filter((r) => r.isActive).length;

 const getUsageCount = (reason: RejectionReason): number => {
 const stat = stats.find((s) => s.id === reason.id);
 return stat?.usage_count || 0;
 };

 if (isLoading) {
 return (
 <div className="animate-pulse space-y-3">
 {[1, 2, 3].map((i) => (
 <div key={i} className="h-16 bg-[var(--color-surface-tertiary)] rounded-2xl" />
 ))}
 </div>
 );
 }

 return (
 <>
 {/* Header row with add button */}
 <div className="flex items-center justify-between">
 <p className="text-[15px] text-[var(--color-text-secondary)]">
 {activeCount} active of {reasons.length} total (max 10 active)
 </p>
 <div className="flex items-center gap-2">
 {isMultiBot && reasons.length > 0 && (
 <button
 onClick={() => setShowCopyModal(true)}
 className="flex items-center gap-2 px-4 py-2.5 border border-[var(--color-border-default)] text-[var(--color-text-secondary)] rounded-xl hover:bg-[var(--color-surface-tertiary)] transition-colors text-[14px] font-medium"
 >
 <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 7v8a2 2 0 002 2h6M8 7V5a2 2 0 012-2h4.586a1 1 0 01.707.293l4.414 4.414a1 1 0 01.293.707V15a2 2 0 01-2 2h-2M8 7H6a2 2 0 00-2 2v10a2 2 0 002 2h8a2 2 0 002-2v-2" />
 </svg>
 Copy to Bot
 </button>
 )}
 {isMultiBot && (
 <button
 onClick={() => setShowImportModal(true)}
 className="flex items-center gap-2 px-4 py-2.5 border border-[var(--color-border-default)] text-[var(--color-text-secondary)] rounded-xl hover:bg-[var(--color-surface-tertiary)] transition-colors text-[14px] font-medium"
 >
 <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2M7 10l5 5m0 0l5-5m-5 5V3" />
 </svg>
 Import from Bot
 </button>
 )}
 <button
 onClick={() => setShowCreate(true)}
 disabled={activeCount >= 10}
 className="flex items-center gap-2 px-4 py-2.5 bg-blue-600 text-white rounded-xl hover:bg-blue-700 transition-colors text-[14px] font-medium disabled:opacity-50 disabled:cursor-not-allowed"
 >
 <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" />
 </svg>
 Add Reason
 </button>
 </div>
 </div>

 {/* Create form */}
 {showCreate && (
 <div className="glass-panel rounded-2xl p-5">
 <h3 className="text-[15px] font-semibold text-[var(--color-text-primary)] mb-3">New Rejection Reason</h3>
 <form
 onSubmit={(e) => {
 e.preventDefault();
 if (newText.length >= 3) createMutation.mutate(newText);
 }}
 className="flex gap-3"
 >
 <input
 type="text"
 value={newText}
 onChange={(e) => setNewText(e.target.value)}
 placeholder="Enter rejection reason (3-200 characters)"
 minLength={3}
 maxLength={200}
 className="flex-1 px-4 py-2.5 border border-white/[0.08] rounded-xl bg-[var(--color-surface-tertiary)] text-[15px] text-[var(--color-text-primary)] focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
 autoFocus
 />
 <button
 type="submit"
 disabled={newText.length < 3 || createMutation.isPending}
 className="px-5 py-2.5 bg-blue-600 text-white rounded-xl hover:bg-blue-700 text-[14px] font-medium transition-colors disabled:opacity-50"
 >
 {createMutation.isPending ? 'Adding...' : 'Add'}
 </button>
 <button
 type="button"
 onClick={() => {
 setShowCreate(false);
 setNewText('');
 }}
 className="px-4 py-2.5 text-[var(--color-text-secondary)] hover:bg-black/5 rounded-xl text-[14px] font-medium transition-colors"
 >
 Cancel
 </button>
 </form>
 {createMutation.isError && (
 <p className="text-[13px] text-red-500 mt-2">
 {(createMutation.error as any)?.response?.data?.error || 'Failed to create reason'}
 </p>
 )}
 </div>
 )}

 {/* Reasons list */}
 {reasons.length === 0 ? (
 <div className="glass-panel rounded-2xl p-12 text-center">
 <div className="w-16 h-16 bg-[var(--color-surface-tertiary)] rounded-2xl flex items-center justify-center mx-auto mb-4">
 <svg className="w-8 h-8 text-[var(--color-text-tertiary)]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636" />
 </svg>
 </div>
 <p className="text-[15px] text-[var(--color-text-secondary)]">No rejection reasons configured</p>
 <p className="text-[13px] text-[var(--color-text-tertiary)] mt-1">Add reasons to standardize approval rejections</p>
 </div>
 ) : (
 <div className="glass-panel rounded-2xl overflow-hidden">
 <table className="w-full">
 <thead>
 <tr className="border-b border-white/[0.06]">
 <th className="text-left px-5 py-3 text-[12px] font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider">Reason</th>
 <th className="text-center px-5 py-3 text-[12px] font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider w-24">Status</th>
 <th className="text-center px-5 py-3 text-[12px] font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider w-24">Used</th>
 <th className="text-right px-5 py-3 text-[12px] font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider w-36">Actions</th>
 </tr>
 </thead>
 <tbody>
 {reasons.map((reason) => {
 const usageCount = getUsageCount(reason);
 return (
 <tr
 key={reason.id}
 className={`border-b border-white/[0.04] last:border-0 ${
 !reason.isActive ? 'opacity-60' : ''
 }`}
 >
 <td className="px-5 py-3.5">
 {editingId === reason.id ? (
 <form
 onSubmit={(e) => {
 e.preventDefault();
 if (editText.length >= 3) {
 updateMutation.mutate({ id: reason.id, text: editText });
 }
 }}
 className="flex gap-2"
 >
 <input
 type="text"
 value={editText}
 onChange={(e) => setEditText(e.target.value)}
 minLength={3}
 maxLength={200}
 className="flex-1 px-3 py-1.5 border border-white/[0.08] rounded-lg bg-[var(--color-surface-tertiary)] text-[14px] text-[var(--color-text-primary)] focus:outline-none focus:ring-2 focus:ring-indigo-500/40"
 autoFocus
 />
 <button
 type="submit"
 disabled={editText.length < 3 || updateMutation.isPending}
 className="px-3 py-1.5 bg-blue-600 text-white rounded-lg text-[13px] font-medium hover:bg-blue-700 disabled:opacity-50"
 >
 Save
 </button>
 <button
 type="button"
 onClick={() => setEditingId(null)}
 className="px-3 py-1.5 text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-tertiary)] rounded-lg text-[13px]"
 >
 Cancel
 </button>
 </form>
 ) : (
 <span className="text-[14px] text-[var(--color-text-primary)]">{reason.text}</span>
 )}
 </td>
 <td className="px-5 py-3.5 text-center">
 <span className={`px-2 py-0.5 text-[11px] font-medium rounded-md ${
 reason.isActive
 ? 'bg-green-500/15 text-green-400'
 : 'bg-[var(--color-surface-tertiary)] text-[var(--color-text-secondary)]'
 }`}>
 {reason.isActive ? 'Active' : 'Inactive'}
 </span>
 </td>
 <td className="px-5 py-3.5 text-center">
 <span className="text-[14px] tabular-nums text-[var(--color-text-secondary)]">{usageCount}</span>
 </td>
 <td className="px-5 py-3.5">
 <div className="flex items-center gap-1 justify-end">
 {editingId !== reason.id && (
 <>
 <button
 onClick={() => toggleMutation.mutate(reason.id)}
 disabled={toggleMutation.isPending}
 className={`p-1.5 rounded-lg transition-colors ${
 reason.isActive
 ? 'text-green-500 hover:bg-green-500/10'
 : 'text-[var(--color-text-tertiary)] hover:bg-[var(--color-surface-secondary)]'
 }`}
 title={reason.isActive ? 'Deactivate' : 'Activate'}
 >
 <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 {reason.isActive ? (
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
 ) : (
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.878 9.878L3 3m6.878 6.878L21 21" />
 )}
 </svg>
 </button>
 <button
 onClick={() => {
 setEditingId(reason.id);
 setEditText(reason.text);
 }}
 className="p-1.5 text-[var(--color-text-tertiary)] hover:text-blue-500 rounded-lg hover:bg-blue-500/10 transition-colors"
 title="Edit"
 >
 <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
 </svg>
 </button>
 {deleteConfirm === reason.id ? (
 <div className="flex items-center gap-1">
 <button
 onClick={() => deleteMutation.mutate(reason.id)}
 disabled={deleteMutation.isPending}
 className="px-2 py-1 text-[12px] font-medium text-red-600 bg-red-500/10 rounded-lg hover:bg-red-500/20"
 >
 Delete
 </button>
 <button
 onClick={() => setDeleteConfirm(null)}
 className="px-2 py-1 text-[12px] font-medium text-[var(--color-text-secondary)] bg-[var(--color-surface-secondary)] rounded-lg"
 >
 No
 </button>
 </div>
 ) : (
 <button
 onClick={() => setDeleteConfirm(reason.id)}
 className="p-1.5 text-[var(--color-text-tertiary)] hover:text-red-500 rounded-lg hover:bg-red-500/10 transition-colors"
 title="Delete"
 >
 <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16" />
 </svg>
 </button>
 )}
 </>
 )}
 </div>
 </td>
 </tr>
 );
 })}
 </tbody>
 </table>
 </div>
 )}

 {/* Usage stats */}
 {stats.length > 0 && (
 <div className="glass-panel rounded-2xl p-6">
 <h2 className="text-[17px] font-semibold mb-4 text-[var(--color-text-primary)]">Usage Statistics</h2>
 <div className="space-y-3">
 {stats.map((stat, idx) => (
 <div key={idx} className="flex items-center gap-3">
 <div className="flex-1 min-w-0">
 <div className="flex items-center gap-2 mb-1">
 <span className="text-[14px] text-[var(--color-text-primary)] truncate">
 {stat.reason_text}
 </span>
 {stat.is_custom && (
 <span className="px-1.5 py-0.5 text-[10px] font-medium rounded bg-[var(--color-surface-tertiary)] text-[var(--color-text-secondary)]">
 Custom
 </span>
 )}
 </div>
 <div className="h-2 bg-[var(--color-surface-tertiary)] rounded-full overflow-hidden">
 <div
 className="h-full bg-gradient-to-r from-red-400 to-red-600 rounded-full transition-all duration-500"
 style={{ width: `${Math.max(stat.percentage, 2)}%` }}
 />
 </div>
 </div>
 <div className="text-right shrink-0 w-20">
 <span className="text-[14px] font-semibold tabular-nums text-[var(--color-text-primary)]">
 {stat.usage_count}
 </span>
 <span className="text-[12px] text-[var(--color-text-tertiary)] ml-1">
 ({stat.percentage.toFixed(0)}%)
 </span>
 </div>
 </div>
 ))}
 </div>
 </div>
 )}

 {/* Copy Rejection Reasons Modal */}
 {showCopyModal && currentBot && (
 <CopyRejectionReasonsModal
 sourceBotId={currentBot.id}
 sourceBotName={currentBot.lobbyName || currentBot.name}
 reasonsCount={activeCount}
 otherBots={bots.filter(b => b.id !== currentBot.id && b.status === 'connected')}
 onClose={() => setShowCopyModal(false)}
 />
 )}

 {/* Import Rejection Reasons Modal */}
 {showImportModal && currentBot && (
 <ImportRejectionReasonsModal
 currentBotId={currentBot.id}
 currentBotName={currentBot.lobbyName || currentBot.name}
 otherBots={bots.filter(b => b.id !== currentBot.id)}
 onClose={() => setShowImportModal(false)}
 />
 )}
 </>
 );
}
