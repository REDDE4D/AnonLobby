// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import {
 getRejectionReasons,
 getUnmappedCustomReasons,
 mapCustomReasonToPreset,
 mapCustomReasonsToPresetBulk,
 type UnmappedCustomReason,
} from '../../api/client';
import { MatchBadge } from './MatchBadge';

export function MapCustomReasonsTab() {
 const queryClient = useQueryClient();
 const [selectedTexts, setSelectedTexts] = useState<Set<string>>(new Set());
 const [showModal, setShowModal] = useState(false);
 const [selectedPreset, setSelectedPreset] = useState<{ id: number; text: string } | null>(null);

 const { data: reasonsData } = useQuery({
 queryKey: ['rejection-reasons-all'],
 queryFn: () => getRejectionReasons(true),
 });

 const { data, isLoading } = useQuery({
 queryKey: ['unmapped-custom-reasons'],
 queryFn: getUnmappedCustomReasons,
 });

 const mapMutation = useMutation({
 mutationFn: ({ customTexts, presetReasonId }: { customTexts: string[]; presetReasonId: number }) =>
 customTexts.length === 1
 ? mapCustomReasonToPreset(customTexts[0], presetReasonId)
 : mapCustomReasonsToPresetBulk(customTexts, presetReasonId),
 onSuccess: () => {
 queryClient.invalidateQueries({ queryKey: ['unmapped-custom-reasons'] });
 queryClient.invalidateQueries({ queryKey: ['rejection-reason-stats'] });
 queryClient.invalidateQueries({ queryKey: ['rejection-reasons-all'] });
 setSelectedPreset(null);
 setShowModal(false);
 setSelectedTexts(new Set());
 },
 });

 const closeModal = () => {
 if (mapMutation.isPending) return;
 setSelectedPreset(null);
 setShowModal(false);
 mapMutation.reset();
 };

 const unmapped = data?.unmappedReasons || [];
 const allReasons = reasonsData?.reasons || [];

 const toggleSelect = (text: string) => {
 setSelectedTexts((prev) => {
 const next = new Set(prev);
 if (next.has(text)) next.delete(text);
 else next.add(text);
 return next;
 });
 };

 const toggleAll = () => {
 if (selectedTexts.size === unmapped.length) {
 setSelectedTexts(new Set());
 } else {
 setSelectedTexts(new Set(unmapped.map((u) => u.reasonText)));
 }
 };

 // Items being mapped (either selected or single click)
 const mappingItems = unmapped.filter((u) => selectedTexts.has(u.reasonText));
 const totalRecords = mappingItems.reduce((sum, u) => sum + u.usageCount, 0);

 // Open modal for single item (Map button in row)
 const openSingleMap = (item: UnmappedCustomReason) => {
 setSelectedTexts(new Set([item.reasonText]));
 setSelectedPreset(null);
 setShowModal(true);
 };

 // Open modal for multi-select
 const openBulkMap = () => {
 setSelectedPreset(null);
 setShowModal(true);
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

 // Empty state
 if (unmapped.length === 0) {
 return (
 <div className="glass-panel rounded-2xl p-12 text-center">
 <div className="w-16 h-16 bg-green-500/10 rounded-2xl flex items-center justify-center mx-auto mb-4">
 <svg className="w-8 h-8 text-green-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
 </svg>
 </div>
 <p className="text-[15px] text-[var(--color-text-secondary)]">All custom rejection reasons have been mapped</p>
 <p className="text-[13px] text-[var(--color-text-tertiary)] mt-1">New custom reasons will appear here when used</p>
 </div>
 );
 }

 // No preset reasons to map to
 if (allReasons.length === 0) {
 return (
 <div className="glass-panel rounded-2xl p-12 text-center">
 <div className="w-16 h-16 bg-amber-500/10 rounded-2xl flex items-center justify-center mx-auto mb-4">
 <svg className="w-8 h-8 text-amber-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-2.5L13.732 4c-.77-.833-1.964-.833-2.732 0L4.082 16.5c-.77.833.192 2.5 1.732 2.5z" />
 </svg>
 </div>
 <p className="text-[15px] text-[var(--color-text-secondary)]">No standard rejection reasons exist yet</p>
 <p className="text-[13px] text-[var(--color-text-tertiary)] mt-1">Create standard reasons in the &quot;Manage Reasons&quot; tab first</p>
 </div>
 );
 }

 // Build sorted presets for the modal — use best overall suggestion from all selected items
 const sortedPresets = showModal && mappingItems.length > 0
 ? (() => {
 // Aggregate best scores across all selected items
 const scoreMap = new Map<number, number>();
 for (const item of mappingItems) {
 for (const s of item.suggestions) {
 const existing = scoreMap.get(s.presetId) || 0;
 if (s.score > existing) scoreMap.set(s.presetId, s.score);
 }
 }
 return [...allReasons]
 .sort((a, b) => {
 const scoreA = scoreMap.get(a.id) || 0;
 const scoreB = scoreMap.get(b.id) || 0;
 if (scoreB !== scoreA) return scoreB - scoreA;
 return a.text.localeCompare(b.text);
 })
 .map((r) => ({ ...r, score: scoreMap.get(r.id) }));
 })()
 : [];

 return (
 <>
 {/* Bulk action bar */}
 {selectedTexts.size > 0 && (
 <div className="bg-blue-500/10 border border-blue-500/20 rounded-2xl px-5 py-3 flex items-center justify-between">
 <p className="text-[14px] text-blue-300">
 <span className="font-semibold">{selectedTexts.size}</span> custom reason{selectedTexts.size !== 1 ? 's' : ''} selected
 <span className="text-blue-400/70 ml-1">({totalRecords} record{totalRecords !== 1 ? 's' : ''})</span>
 </p>
 <div className="flex items-center gap-2">
 <button
 onClick={() => setSelectedTexts(new Set())}
 className="px-3 py-1.5 text-[13px] font-medium text-blue-400 hover:bg-blue-500/20 rounded-lg transition-colors"
 >
 Clear
 </button>
 <button
 onClick={openBulkMap}
 className="px-4 py-1.5 text-[13px] font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 transition-colors"
 >
 Map Selected
 </button>
 </div>
 </div>
 )}

 {/* Unmapped custom reasons list */}
 <div className="glass-panel rounded-2xl overflow-hidden">
 <table className="w-full">
 <thead>
 <tr className="border-b border-white/[0.06]">
 <th className="px-3 py-3 w-10">
 <input
 type="checkbox"
 checked={unmapped.length > 0 && selectedTexts.size === unmapped.length}
 onChange={toggleAll}
 className="w-4 h-4 rounded border-[var(--color-border-strong)] text-blue-600 focus:ring-blue-500/40 cursor-pointer"
 />
 </th>
 <th className="text-left px-3 py-3 text-[12px] font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider">Custom Reason</th>
 <th className="text-center px-3 py-3 text-[12px] font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider w-24">Used</th>
 <th className="text-left px-3 py-3 text-[12px] font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider w-56">Best Match</th>
 <th className="text-right px-5 py-3 text-[12px] font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider w-28">Action</th>
 </tr>
 </thead>
 <tbody>
 {unmapped.map((item) => {
 const topSuggestion = item.suggestions[0];
 const isSelected = selectedTexts.has(item.reasonText);
 return (
 <tr
 key={item.reasonText}
 className={`border-b border-white/[0.04] last:border-0 transition-colors ${
 isSelected ? 'bg-blue-500/5' : ''
 }`}
 >
 <td className="px-3 py-3.5">
 <input
 type="checkbox"
 checked={isSelected}
 onChange={() => toggleSelect(item.reasonText)}
 className="w-4 h-4 rounded border-[var(--color-border-strong)] text-blue-600 focus:ring-blue-500/40 cursor-pointer"
 />
 </td>
 <td className="px-3 py-3.5">
 <span className="text-[14px] text-[var(--color-text-primary)]">{item.reasonText}</span>
 </td>
 <td className="px-3 py-3.5 text-center">
 <span className="text-[14px] tabular-nums text-[var(--color-text-secondary)]">
 {item.usageCount}
 </span>
 </td>
 <td className="px-3 py-3.5">
 {topSuggestion ? (
 <div className="flex items-center gap-2">
 <span className="text-[14px] text-[var(--color-text-primary)] truncate">
 {topSuggestion.presetText}
 </span>
 <MatchBadge score={topSuggestion.score} />
 </div>
 ) : (
 <span className="text-[13px] text-[var(--color-text-tertiary)] italic">No match found</span>
 )}
 </td>
 <td className="px-5 py-3.5 text-right">
 <button
 onClick={() => openSingleMap(item)}
 className="px-3 py-1.5 text-[13px] font-medium text-blue-400 bg-blue-500/10 rounded-lg hover:bg-blue-500/20 transition-colors"
 >
 Map
 </button>
 </td>
 </tr>
 );
 })}
 </tbody>
 </table>
 </div>

 {/* Mapping modal */}
 {showModal && mappingItems.length > 0 && (
 <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4" onClick={closeModal}>
 <div
 className="glass-panel rounded-2xl shadow-[var(--shadow-xl)] w-full max-w-lg max-h-[80vh] flex flex-col"
 onClick={(e) => e.stopPropagation()}
 >
 {/* Modal header */}
 <div className="p-5 border-b border-[var(--color-border-default)] shrink-0">
 <div className="flex items-start justify-between gap-3">
 <div className="min-w-0">
 <h2 className="text-[17px] font-semibold text-[var(--color-text-primary)]">
 {selectedPreset ? 'Confirm Mapping' : 'Select Standard Reason'}
 </h2>
 <p className="text-[13px] text-[var(--color-text-secondary)] mt-1">
 {mappingItems.length === 1 ? (
 <>
 <span className="font-medium text-[var(--color-text-primary)]">&quot;{mappingItems[0].reasonText}&quot;</span>
 {' '}&mdash; {mappingItems[0].usageCount} record{mappingItems[0].usageCount !== 1 ? 's' : ''}
 </>
 ) : (
 <>
 <span className="font-medium text-[var(--color-text-primary)]">{mappingItems.length} custom reasons</span>
 {' '}&mdash; {totalRecords} record{totalRecords !== 1 ? 's' : ''} total
 </>
 )}
 </p>
 </div>
 <button
 onClick={closeModal}
 className="p-1.5 text-[var(--color-text-tertiary)] hover:text-[var(--color-text-secondary)] rounded-lg hover:bg-[var(--color-surface-tertiary)] transition-colors shrink-0"
 >
 <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
 </svg>
 </button>
 </div>

 {/* Step indicators */}
 <div className="flex items-center gap-2 mt-3">
 <div className={`flex items-center gap-1.5 text-[12px] font-medium ${
 !selectedPreset ? 'text-blue-400' : 'text-[var(--color-text-tertiary)]'
 }`}>
 <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[11px] font-bold ${
 !selectedPreset
 ? 'bg-blue-600 text-white'
 : 'bg-[var(--color-surface-tertiary)] text-[var(--color-text-secondary)]'
 }`}>1</span>
 Select
 </div>
 <svg className="w-4 h-4 text-[var(--color-border-strong)]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
 </svg>
 <div className={`flex items-center gap-1.5 text-[12px] font-medium ${
 selectedPreset ? 'text-blue-400' : 'text-[var(--color-text-tertiary)]'
 }`}>
 <span className={`w-5 h-5 rounded-full flex items-center justify-center text-[11px] font-bold ${
 selectedPreset
 ? 'bg-blue-600 text-white'
 : 'bg-[var(--color-surface-tertiary)] text-[var(--color-text-secondary)]'
 }`}>2</span>
 Confirm
 </div>
 </div>
 </div>

 {/* Modal body */}
 {!selectedPreset ? (
 /* Step 1: Select preset reason */
 <div className="p-3 overflow-y-auto flex-1">
 <div className="space-y-1.5">
 {sortedPresets.map((reason) => (
 <button
 key={reason.id}
 onClick={() => setSelectedPreset({ id: reason.id, text: reason.text })}
 className="w-full flex items-center justify-between px-4 py-3 rounded-xl border border-white/[0.06] hover:bg-blue-500/10 hover:border-blue-200 transition-colors text-left"
 >
 <div className="flex items-center gap-2 min-w-0">
 <span className="text-[14px] text-[var(--color-text-primary)] truncate">
 {reason.text}
 </span>
 {!reason.isActive && (
 <span className="px-1.5 py-0.5 text-[10px] font-medium rounded bg-[var(--color-surface-tertiary)] text-[var(--color-text-secondary)] shrink-0">
 Inactive
 </span>
 )}
 {reason.score !== undefined && reason.score > 0.1 && (
 <MatchBadge score={reason.score} showLabel />
 )}
 </div>
 <svg className="w-4 h-4 text-[var(--color-border-strong)] shrink-0 ml-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
 </svg>
 </button>
 ))}
 </div>
 </div>
 ) : (
 /* Step 2: Confirm mapping */
 <div className="p-5 flex-1 overflow-y-auto">
 <div className="bg-amber-500/10 border border-amber-500/20 rounded-xl p-4 mb-5">
 <p className="text-[14px] text-amber-300">
 This will map <span className="font-semibold">{totalRecords}</span> record{totalRecords !== 1 ? 's' : ''} and cannot be undone.
 </p>
 </div>

 <div className="space-y-3">
 <div>
 <p className="text-[12px] font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider mb-1">
 From ({mappingItems.length} custom reason{mappingItems.length !== 1 ? 's' : ''})
 </p>
 <div className="space-y-1.5">
 {mappingItems.map((item) => (
 <div key={item.reasonText} className="flex items-center justify-between px-3 py-2 bg-[var(--color-surface-secondary)] rounded-lg">
 <span className="text-[14px] text-[var(--color-text-primary)] truncate">{item.reasonText}</span>
 <span className="text-[12px] tabular-nums text-[var(--color-text-tertiary)] shrink-0 ml-2">{item.usageCount}x</span>
 </div>
 ))}
 </div>
 </div>
 <div className="flex justify-center">
 <svg className="w-5 h-5 text-[var(--color-text-tertiary)]" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 14l-7 7m0 0l-7-7m7 7V3" />
 </svg>
 </div>
 <div>
 <p className="text-[12px] font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider mb-1">To (standard)</p>
 <p className="text-[15px] text-[var(--color-text-primary)] px-3 py-2 bg-blue-500/10 rounded-lg border border-blue-500/20">{selectedPreset.text}</p>
 </div>
 </div>

 {mapMutation.isError && (
 <p className="text-[13px] text-red-500 mt-4">
 {(mapMutation.error as any)?.response?.data?.error || 'Failed to map reason'}
 </p>
 )}
 </div>
 )}

 {/* Modal footer */}
 <div className="p-4 border-t border-[var(--color-border-default)] flex justify-between shrink-0">
 {selectedPreset ? (
 <>
 <button
 onClick={() => { setSelectedPreset(null); mapMutation.reset(); }}
 disabled={mapMutation.isPending}
 className="px-4 py-2.5 text-[14px] font-medium text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-tertiary)] rounded-xl transition-colors"
 >
 Back
 </button>
 <button
 onClick={() =>
 mapMutation.mutate({
 customTexts: mappingItems.map((i) => i.reasonText),
 presetReasonId: selectedPreset.id,
 })
 }
 disabled={mapMutation.isPending}
 className="px-5 py-2.5 bg-blue-600 text-white rounded-xl text-[14px] font-medium hover:bg-blue-700 transition-colors disabled:opacity-50"
 >
 {mapMutation.isPending ? 'Mapping...' : `Confirm Mapping${mappingItems.length > 1 ? ` (${mappingItems.length})` : ''}`}
 </button>
 </>
 ) : (
 <>
 <div />
 <button
 onClick={closeModal}
 className="px-4 py-2.5 text-[14px] font-medium text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-tertiary)] rounded-xl transition-colors"
 >
 Cancel
 </button>
 </>
 )}
 </div>
 </div>
 </div>
 )}
 </>
 );
}
