// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { useState } from 'react';
import type { UseMutationResult } from '@tanstack/react-query';

interface RawDbDataProps {
 showRawData: boolean;
 setShowRawData: (show: boolean) => void;
 rawData: Record<string, unknown> | undefined;
 rawDataLoading: boolean;
 rawUpdateMutation: UseMutationResult<unknown, Error, { column: string; value: unknown }>;
}

export default function RawDbData({
 showRawData,
 setShowRawData,
 rawData,
 rawDataLoading,
 rawUpdateMutation,
}: RawDbDataProps) {
 const [editingColumn, setEditingColumn] = useState<string | null>(null);
 const [editValue, setEditValue] = useState('');

 return (
 <div className="glass-panel rounded-2xl p-6">
 <div className="flex items-center justify-between mb-2">
 <h2 className="text-[17px] font-semibold text-[var(--color-text-primary)]">Raw DB Data</h2>
 <button
 onClick={() => setShowRawData(!showRawData)}
 className="px-3 py-1.5 text-[13px] font-medium text-[var(--color-text-secondary)] bg-[var(--color-surface-tertiary)] hover:bg-[var(--color-surface-tertiary)] rounded-lg transition-colors"
 >
 {showRawData ? 'Hide' : 'Show'}
 </button>
 </div>
 {showRawData && (
 rawDataLoading ? (
 <div className="flex items-center justify-center py-8">
 <div className="animate-spin rounded-full h-6 w-6 border-b-2 border-blue-600"></div>
 </div>
 ) : rawData ? (
 <div className="overflow-x-auto mt-3">
 <table className="w-full text-left">
 <thead>
 <tr className="border-b border-white/[0.06]">
 <th className="text-[12px] font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider py-2 pr-4">Column</th>
 <th className="text-[12px] font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider py-2">Value</th>
 <th className="text-[12px] font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider py-2 w-16"></th>
 </tr>
 </thead>
 <tbody>
 {Object.entries(rawData).map(([key, value]) => {
 const isReadOnly = key === 'id' || key === 'telegram_id' || key === 'created_at' || key === 'last_active_at' || key === 'joined_at' || key === 'custom_reactions';
 const isEditing = editingColumn === key;
 return (
 <tr key={key} className="border-b border-[var(--color-border-default)] border-white/[0.03]">
 <td className="py-2 pr-4 text-[13px] font-mono text-[var(--color-text-secondary)] whitespace-nowrap">{key}</td>
 <td className="py-2 text-[13px] font-mono text-[var(--color-text-primary)] break-all">
 {isEditing ? (
 <form
 className="flex items-center gap-2"
 onSubmit={(e) => {
 e.preventDefault();
 let parsedValue: unknown = editValue;
 if (editValue === 'null' || editValue === '') parsedValue = null;
 else if (editValue === 'true') parsedValue = true;
 else if (editValue === 'false') parsedValue = false;
 else if (/^\d+$/.test(editValue)) parsedValue = parseInt(editValue);
 rawUpdateMutation.mutate(
 { column: key, value: parsedValue },
 { onSuccess: () => setEditingColumn(null) }
 );
 }}
 >
 <input
 type="text"
 value={editValue}
 onChange={(e) => setEditValue(e.target.value)}
 autoFocus
 className="flex-1 px-2 py-1 text-[13px] font-mono border border-blue-400 border-blue-500/60 rounded bg-[var(--color-surface-tertiary)] text-[var(--color-text-primary)] focus:outline-none focus:ring-1 focus:ring-indigo-500"
 onKeyDown={(e) => { if (e.key === 'Escape') setEditingColumn(null); }}
 />
 <button
 type="submit"
 disabled={rawUpdateMutation.isPending}
 className="px-2 py-1 text-[12px] font-medium text-white bg-blue-500 hover:bg-blue-600 rounded transition-colors disabled:opacity-50"
 >
 {rawUpdateMutation.isPending ? '...' : 'Save'}
 </button>
 <button
 type="button"
 onClick={() => setEditingColumn(null)}
 className="px-2 py-1 text-[12px] font-medium text-[var(--color-text-secondary)] hover:bg-[var(--color-surface-tertiary)] rounded transition-colors"
 >
 Cancel
 </button>
 </form>
 ) : value === null ? (
 <span className="text-[var(--color-text-tertiary)] italic">null</span>
 ) : value === true ? (
 <span className="text-green-400">true</span>
 ) : value === false ? (
 <span className="text-red-400">false</span>
 ) : (
 String(value)
 )}
 </td>
 <td className="py-2 text-right">
 {!isReadOnly && !isEditing && (
 <button
 onClick={() => {
 setEditingColumn(key);
 setEditValue(value === null ? '' : String(value));
 }}
 className="px-2 py-1 text-[11px] font-medium text-[var(--color-text-tertiary)] hover:text-blue-400 hover:bg-blue-500/10 rounded transition-colors"
 >
 Edit
 </button>
 )}
 </td>
 </tr>
 );
 })}
 </tbody>
 </table>
 {rawUpdateMutation.isError && (
 <p className="mt-2 text-[13px] text-red-500">
 Failed to update: {(rawUpdateMutation.error as Error)?.message || 'Unknown error'}
 </p>
 )}
 </div>
 ) : (
 <p className="text-[15px] text-[var(--color-text-secondary)]">Failed to load raw data</p>
 )
 )}
 </div>
 );
}
