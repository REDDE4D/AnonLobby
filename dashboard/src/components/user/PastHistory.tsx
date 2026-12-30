// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { useQuery } from '@tanstack/react-query';
import { getUserRemovals, getUserArchives } from '../../api/client';
import type { UserRemoval, UserArchiveRecord } from '../../types';

interface PastHistoryProps {
 userId: number;
}

const reasonLabels: Record<string, string> = {
 rejected: 'Rejected',
 quota_weekly: 'Weekly Quota',
 quota_initial: 'Initial Quota',
 kicked: 'Kicked',
 banned: 'Banned',
 incomplete: 'Incomplete',
 admin_manual: 'Admin Action',
 account_blocked_bot: 'Blocked Bot',
 account_deactivated: 'Deactivated',
 bot_migration: 'Bot Migration',
 other: 'Other',
};

function formatDate(dateStr: string): string {
 return new Date(dateStr).toLocaleDateString('en-US', {
 month: 'short', day: 'numeric', year: 'numeric',
 });
}

function RemovalItem({ removal }: { removal: UserRemoval }) {
 return (
 <div className="p-3 bg-red-500/5 rounded-xl border border-red-100">
 <div className="flex items-center justify-between mb-1">
 <span className="text-[13px] font-medium text-red-400">
 {reasonLabels[removal.reason] || removal.reason}
 </span>
 <span className="text-[11px] text-[var(--color-text-tertiary)]">
 {formatDate(removal.removedAt)}
 </span>
 </div>
 {removal.reasonText && (
 <p className="text-[12px] text-[var(--color-text-secondary)]">{removal.reasonText}</p>
 )}
 <div className="flex items-center gap-3 mt-1.5 text-[11px] text-[var(--color-text-tertiary)]">
 {removal.userAlias && <span>Alias: {removal.userAlias}</span>}
 {removal.removedByAdminAlias && <span>By: {removal.removedByAdminAlias}</span>}
 {removal.acknowledgedAt && <span>Acknowledged</span>}
 </div>
 </div>
 );
}

function ArchiveItem({ archive }: { archive: UserArchiveRecord }) {
 return (
 <div className="p-3 bg-white/[0.02] rounded-xl border border-white/[0.06]">
 <div className="flex items-center justify-between mb-1">
 <div className="flex items-center gap-2">
 <span className="text-[13px] font-medium text-[var(--color-text-primary)]">
 {archive.alias || 'No alias'}
 </span>
 <span className="px-1.5 py-0.5 text-[10px] font-medium rounded bg-[var(--color-surface-tertiary)] text-[var(--color-text-secondary)]">
 {archive.role}
 </span>
 </div>
 <span className="text-[11px] text-[var(--color-text-tertiary)]">
 {formatDate(archive.archivedAt)}
 </span>
 </div>
 <div className="flex items-center gap-3 text-[12px] text-[var(--color-text-secondary)]">
 <span>{reasonLabels[archive.deletionReason] || archive.deletionReason}</span>
 <span>Rep: {archive.reputation}</span>
 {archive.restoredAt && (
 <span className="text-green-400">
 Restored {formatDate(archive.restoredAt)}
 </span>
 )}
 </div>
 </div>
 );
}

export default function PastHistory({ userId }: PastHistoryProps) {
 const { data: removalsData, isLoading: removalsLoading } = useQuery({
 queryKey: ['user-removals', userId],
 queryFn: () => getUserRemovals(userId),
 });

 const { data: archivesData, isLoading: archivesLoading } = useQuery({
 queryKey: ['user-archives', userId],
 queryFn: () => getUserArchives(userId),
 });

 const removals = removalsData?.removals || [];
 const archives = archivesData?.archives || [];
 const isLoading = removalsLoading || archivesLoading;
 const hasData = removals.length > 0 || archives.length > 0;

 if (!isLoading && !hasData) return null;

 return (
 <div className="glass-panel rounded-2xl p-6">
 <h2 className="text-[17px] font-semibold mb-5 text-[var(--color-text-primary)]">Past History</h2>

 {isLoading ? (
 <div className="flex items-center justify-center py-4">
 <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-blue-600" />
 </div>
 ) : (
 <div className="space-y-4">
 {removals.length > 0 && (
 <div>
 <p className="text-[13px] font-medium text-[var(--color-text-secondary)] mb-2">
 Removal Records ({removals.length})
 </p>
 <div className="space-y-2">
 {removals.map((r) => <RemovalItem key={r.id} removal={r} />)}
 </div>
 </div>
 )}

 {archives.length > 0 && (
 <div>
 <p className="text-[13px] font-medium text-[var(--color-text-secondary)] mb-2">
 Archived Records ({archives.length})
 </p>
 <div className="space-y-2">
 {archives.map((a) => <ArchiveItem key={a.archiveId} archive={a} />)}
 </div>
 </div>
 )}
 </div>
 )}
 </div>
 );
}
