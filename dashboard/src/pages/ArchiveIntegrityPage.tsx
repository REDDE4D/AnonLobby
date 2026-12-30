// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { getArchiveIntegrity, resolveArchiveConflict, resolveAllArchiveConflicts } from '../api/client';
import type { ArchiveConflict } from '../api/client';
import { PageHeader } from '../components/ui';

const REASON_LABELS: Record<string, string> = {
 quota_weekly: 'Weekly Quota',
 quota_initial: 'Initial Quota',
 incomplete: 'Incomplete',
 admin_manual: 'Admin Manual',
 account_blocked_bot: 'Blocked Bot',
 account_deactivated: 'Deactivated',
 bot_migration: 'Bot Migration',
 preban: 'Pre-ban',
 other: 'Other',
};

function ConflictRow({
 conflict,
 onResolve,
 isResolving,
}: {
 conflict: ArchiveConflict;
 onResolve: () => void;
 isResolving: boolean;
}) {
 return (
 <div className="p-4 bg-white/[0.02] rounded-xl">
 <div className="flex items-start justify-between gap-4">
 <div className="flex-1 min-w-0">
 <div className="flex items-center gap-2 flex-wrap">
 <Link
 to={`/users/${conflict.userId}`}
 className="text-[15px] font-semibold text-blue-400 hover:underline"
 >
 {conflict.userAlias || `User #${conflict.userId}`}
 </Link>
 <span className="px-2 py-0.5 text-[11px] font-medium rounded-md bg-green-500/15 text-green-400">
 Active
 </span>
 {conflict.userIsBanned && (
 <span className="px-2 py-0.5 text-[11px] font-medium rounded-md bg-red-500/15 text-red-400">
 Banned
 </span>
 )}
 <span className="px-2 py-0.5 text-[11px] font-medium rounded-md bg-[var(--color-surface-tertiary)] text-[var(--color-text-secondary)] capitalize">
 {conflict.userRole}
 </span>
 </div>

 <div className="mt-2 grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1 text-[13px] text-[var(--color-text-secondary)]">
 <div>
 <span className="text-[var(--color-text-tertiary)]">Telegram ID:</span>{' '}
 <span className="font-mono">{conflict.telegramId}</span>
 </div>
 <div>
 <span className="text-[var(--color-text-tertiary)]">Last active:</span>{' '}
 {conflict.userLastActiveAt
 ? new Date(conflict.userLastActiveAt).toLocaleString()
 : 'Never'}
 </div>
 <div>
 <span className="text-[var(--color-text-tertiary)]">Archived as:</span>{' '}
 {conflict.archiveAlias || '(no alias)'}
 </div>
 <div>
 <span className="text-[var(--color-text-tertiary)]">Archived at:</span>{' '}
 {new Date(conflict.archivedAt).toLocaleString()}
 </div>
 <div>
 <span className="text-[var(--color-text-tertiary)]">Reason:</span>{' '}
 <span className="px-1.5 py-0.5 text-[11px] font-medium rounded bg-orange-500/15 text-orange-400">
 {REASON_LABELS[conflict.deletionReason] || conflict.deletionReason}
 </span>
 </div>
 </div>
 </div>

 <button
 onClick={onResolve}
 disabled={isResolving}
 className="shrink-0 px-3 py-1.5 text-[13px] font-medium text-red-400 bg-red-500/10 hover:bg-red-500/20 rounded-lg transition-colors disabled:opacity-50"
 title="Remove the stale archive entry (keeps the active user)"
 >
 {isResolving ? 'Resolving...' : 'Remove Archive'}
 </button>
 </div>
 </div>
 );
}

export default function ArchiveIntegrityPage() {
 const queryClient = useQueryClient();

 const { data, isLoading, error } = useQuery({
 queryKey: ['archive-integrity'],
 queryFn: getArchiveIntegrity,
 });

 const resolveMutation = useMutation({
 mutationFn: resolveArchiveConflict,
 onSuccess: () => {
 queryClient.invalidateQueries({ queryKey: ['archive-integrity'] });
 },
 });

 const resolveAllMutation = useMutation({
 mutationFn: resolveAllArchiveConflicts,
 onSuccess: () => {
 queryClient.invalidateQueries({ queryKey: ['archive-integrity'] });
 },
 });

 const conflicts = data?.conflicts || [];

 return (
 <div className="space-y-6">
 <PageHeader
 title="Archive Integrity"
 description="Users that exist in both the active users table and the archived users table. These are stale archive records that should be cleaned up."
 accentColor="var(--color-section-admin)"
 />

 {/* Summary Card */}
 <div className="glass-panel rounded-2xl p-6">
 <div className="flex items-center justify-between">
 <div className="flex items-center gap-4">
 <div
 className={`w-12 h-12 rounded-xl flex items-center justify-center ${
 conflicts.length > 0
 ? 'bg-orange-500/10 text-orange-400'
 : 'bg-green-500/10 text-green-400'
 }`}
 >
 {conflicts.length > 0 ? (
 <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126zM12 15.75h.007v.008H12v-.008z" />
 </svg>
 ) : (
 <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
 </svg>
 )}
 </div>
 <div>
 <p className="text-[28px] font-bold text-[var(--color-text-primary)]">{conflicts.length}</p>
 <p className="text-[13px] text-[var(--color-text-secondary)]">
 {conflicts.length === 1 ? 'conflict found' : 'conflicts found'}
 </p>
 </div>
 </div>

 {conflicts.length > 1 && (
 <button
 onClick={() => {
 if (confirm(`Remove all ${conflicts.length} stale archive entries? This keeps the active users.`)) {
 resolveAllMutation.mutate();
 }
 }}
 disabled={resolveAllMutation.isPending}
 className="px-4 py-2 text-[13px] font-medium text-white bg-red-500 hover:bg-red-600 rounded-lg transition-colors disabled:opacity-50"
 >
 {resolveAllMutation.isPending ? 'Resolving...' : `Resolve All (${conflicts.length})`}
 </button>
 )}
 </div>
 </div>

 {/* Loading State */}
 {isLoading && (
 <div className="flex items-center justify-center h-32">
 <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600" />
 </div>
 )}

 {/* Error State */}
 {error && (
 <div className="bg-red-500/10 rounded-2xl p-6 text-[14px] text-red-400">
 Failed to load integrity data. Please try again.
 </div>
 )}

 {/* Conflicts List */}
 {!isLoading && conflicts.length > 0 && (
 <div className="glass-panel rounded-2xl p-6">
 <h2 className="text-[17px] font-semibold text-[var(--color-text-primary)] mb-4">Conflicts</h2>
 <div className="space-y-3">
 {conflicts.map((conflict) => (
 <ConflictRow
 key={conflict.archiveId}
 conflict={conflict}
 onResolve={() => resolveMutation.mutate(conflict.archiveId)}
 isResolving={resolveMutation.isPending}
 />
 ))}
 </div>
 </div>
 )}

 {/* Empty State */}
 {!isLoading && conflicts.length === 0 && !error && (
 <div className="glass-panel rounded-2xl p-12 text-center">
 <svg className="w-12 h-12 mx-auto text-green-500 mb-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
 </svg>
 <p className="text-[17px] font-semibold text-[var(--color-text-primary)]">All clear</p>
 <p className="mt-1 text-[14px] text-[var(--color-text-secondary)]">
 No users exist in both the active and archived tables.
 </p>
 </div>
 )}
 </div>
 );
}
