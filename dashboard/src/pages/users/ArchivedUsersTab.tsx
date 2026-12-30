// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { useState, useCallback, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { getArchivedUsers, restoreArchivedUser, bulkRestoreArchivedUsers } from '../../api/client';
import type { ArchivedUser } from '../../api/client';
import { clearFederationTransfer, getFederationGroups } from '../../api/federationApi';
import type { FederationGroup } from '../../api/federationApi';
import DataTable from '../../components/DataTable';
import type { Column } from '../../components/DataTable';

// Deletion reason display names
const REASON_LABELS: Record<string, string> = {
 quota_weekly: 'Weekly Quota Failed',
 quota_initial: 'Initial Quota Failed',
 incomplete: 'Incomplete Registration',
 admin_manual: 'Manual Removal',
 account_blocked_bot: 'Blocked Bot',
 account_deactivated: 'Deactivated Account',
 bot_migration: 'Bot Migration',
 other: 'Other',
};

interface ArchivedUsersTabProps {
 /** External search string that overrides the local search input when provided */
 externalSearch?: string;
}

export default function ArchivedUsersTab({ externalSearch }: ArchivedUsersTabProps) {
 const navigate = useNavigate();
 const queryClient = useQueryClient();
 const [searchParams, setSearchParams] = useSearchParams();

 // Parse URL params or use defaults
 const page = parseInt(searchParams.get('archivedPage') || '1');
 const reason = searchParams.get('archivedReason') || '';
 const localSearch = searchParams.get('archivedSearch') || '';
 const sortField = searchParams.get('archivedSortField') || 'archivedAt';
 const sortDirection = (searchParams.get('archivedSortDirection') || 'desc') as 'asc' | 'desc';
 const federationTransferred = searchParams.get('archivedFederationTransferred') === 'true';

 // Use external search if provided, otherwise fall back to local search
 const search = externalSearch !== undefined ? externalSearch : localSearch;

 // Restore confirmation state
 const [showRestoreConfirm, setShowRestoreConfirm] = useState(false);
 const [userToRestore, setUserToRestore] = useState<ArchivedUser | null>(null);

 // Bulk selection state
 const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
 const [showBulkRestoreConfirm, setShowBulkRestoreConfirm] = useState(false);
 const [bulkResult, setBulkResult] = useState<{ restoredCount: number; failedCount: number } | null>(null);
 const [showBulkClearTransferConfirm, setShowBulkClearTransferConfirm] = useState(false);
 const [clearTransferResult, setClearTransferResult] = useState<{ cleared: number } | null>(null);

 // Detect if current bot is in a federation (controls federation actions visibility)
 const { data: federationGroups } = useQuery({
 queryKey: ['federations'],
 queryFn: getFederationGroups,
 });
 const inFederation: FederationGroup | undefined = federationGroups?.[0];

 const updateParams = useCallback((updates: Record<string, string | undefined>) => {
 const newParams = new URLSearchParams(searchParams);
 Object.entries(updates).forEach(([key, value]) => {
 if (value) {
 newParams.set(key, value);
 } else {
 newParams.delete(key);
 }
 });
 setSearchParams(newParams);
 }, [searchParams, setSearchParams]);

 const setPage = (newPage: number) => updateParams({ archivedPage: String(newPage) });
 const setReason = (value: string) => updateParams({ archivedReason: value || undefined, archivedPage: '1' });
 const setLocalSearch = (value: string) => updateParams({ archivedSearch: value || undefined, archivedPage: '1' });
 const setFederationTransferred = (value: boolean) => updateParams({
 archivedFederationTransferred: value ? 'true' : undefined,
 archivedPage: '1',
 });

 const handleSort = useCallback((field: string, direction: 'asc' | 'desc') => {
 updateParams({ archivedSortField: field, archivedSortDirection: direction });
 }, [updateParams]);

 // Reset to page 1 when external search changes
 useEffect(() => {
 if (externalSearch !== undefined && page !== 1) {
 setPage(1);
 }
 // eslint-disable-next-line react-hooks/exhaustive-deps
 }, [externalSearch]);

 const { data, isLoading, refetch } = useQuery({
 queryKey: ['archived-users', page, reason, search, sortField, sortDirection, federationTransferred],
 queryFn: () =>
 getArchivedUsers({
 page,
 limit: 20,
 reason: reason || undefined,
 search: search || undefined,
 federationTransferred: federationTransferred || undefined,
 sortField: sortField || undefined,
 sortDirection: sortField ? sortDirection : undefined,
 }),
 });

 // Restore user mutation
 const restoreMutation = useMutation({
 mutationFn: (archiveId: number) => restoreArchivedUser(archiveId),
 onSuccess: () => {
 queryClient.invalidateQueries({ queryKey: ['archived-users'] });
 setShowRestoreConfirm(false);
 setUserToRestore(null);
 },
 });

 // Bulk restore mutation
 const bulkRestoreMutation = useMutation({
 mutationFn: (archiveIds: number[]) => bulkRestoreArchivedUsers(archiveIds),
 onSuccess: (result) => {
 queryClient.invalidateQueries({ queryKey: ['archived-users'] });
 setShowBulkRestoreConfirm(false);
 setSelectedIds(new Set());
 setBulkResult({ restoredCount: result.restoredCount, failedCount: result.failedCount });
 },
 });

 // Bulk clear-federation-transfer mutation (lets transferred users rejoin this bot)
 const bulkClearTransferMutation = useMutation({
 mutationFn: (telegramIds: number[]) => clearFederationTransfer(telegramIds),
 onSuccess: (result) => {
 queryClient.invalidateQueries({ queryKey: ['archived-users'] });
 setShowBulkClearTransferConfirm(false);
 setSelectedIds(new Set());
 setClearTransferResult({ cleared: result.cleared });
 },
 });

 const handleRestoreClick = (user: ArchivedUser, e: React.MouseEvent) => {
 e.stopPropagation();
 setUserToRestore(user);
 setShowRestoreConfirm(true);
 };

 const handleConfirmRestore = () => {
 if (userToRestore) {
 restoreMutation.mutate(userToRestore.archiveId);
 }
 };

 const handleBulkRestore = () => {
 if (selectedIds.size > 0) {
 bulkRestoreMutation.mutate(Array.from(selectedIds));
 }
 };

 const handleBulkClearTransfer = () => {
 // /clear-transfer expects telegramIds, not archiveIds — map via the loaded user list
 const selectedUsers = (data?.users ?? []).filter((u) => selectedIds.has(u.archiveId));
 const telegramIds = selectedUsers
 .map((u) => Number(u.telegramId))
 .filter((n) => Number.isFinite(n));
 if (telegramIds.length > 0) {
 bulkClearTransferMutation.mutate(telegramIds);
 }
 };

 // Lookup table from a federation-bot id → display name for the "Transferred to" column
 const botNamesById: Record<string, string> = {};
 if (inFederation?.bots) {
 for (const b of inFederation.bots) {
 botNamesById[b.id] = b.lobbyName || b.name || b.telegramBotUsername || b.id;
 }
 }

 const toggleSelection = (archiveId: number) => {
 const next = new Set(selectedIds);
 if (next.has(archiveId)) next.delete(archiveId);
 else next.add(archiveId);
 setSelectedIds(next);
 };

 const toggleSelectAll = () => {
 const usersOnPage = data?.users ?? [];
 const allSelected = usersOnPage.length > 0 && usersOnPage.every((u) => selectedIds.has(u.archiveId));
 if (allSelected) {
 setSelectedIds(new Set());
 } else {
 setSelectedIds(new Set(usersOnPage.map((u) => u.archiveId)));
 }
 };

 // Format date
 const formatDate = (date: string | null): string => {
 if (!date) return '-';
 return new Date(date).toLocaleDateString(undefined, {
 year: 'numeric',
 month: 'short',
 day: 'numeric',
 hour: '2-digit',
 minute: '2-digit',
 });
 };

 const usersLength = data?.users?.length ?? 0;
 const allOnPageSelected = usersLength > 0 && (data?.users ?? []).every((u) => selectedIds.has(u.archiveId));

 const columns: Column<ArchivedUser>[] = [
 {
 key: 'select',
 header: '',
 render: (user: ArchivedUser) => (
 <input
 type="checkbox"
 checked={selectedIds.has(user.archiveId)}
 onChange={() => toggleSelection(user.archiveId)}
 onClick={(e) => e.stopPropagation()}
 className="w-4 h-4 rounded border-[var(--color-border-strong)] text-blue-500 focus:ring-indigo-500"
 />
 ),
 },
 {
 key: 'alias',
 header: 'User',
 sortable: true,
 sortKey: 'alias',
 render: (user: ArchivedUser) => (
 <div className="flex items-center gap-3">
 <div className="w-9 h-9 rounded-full bg-gradient-to-br from-gray-400 to-gray-600 flex items-center justify-center text-white font-medium text-sm">
 {user.alias?.[0]?.toUpperCase() || '?'}
 </div>
 <div>
 <span className="font-medium text-[var(--color-text-primary)]">
 {user.alias || 'No alias'}
 </span>
 {user.username && (
 <p className="text-xs text-[var(--color-text-secondary)]">@{user.username}</p>
 )}
 </div>
 </div>
 ),
 },
 {
 key: 'telegramId',
 header: 'Telegram ID',
 sortable: true,
 sortKey: 'telegramId',
 render: (user: ArchivedUser) => (
 <code className="text-[13px] text-[var(--color-text-secondary)] bg-[var(--color-surface-tertiary)] px-2 py-1 rounded">
 {user.telegramId}
 </code>
 ),
 },
 {
 key: 'deletionReason',
 header: 'Reason',
 sortable: true,
 sortKey: 'deletionReason',
 render: (user: ArchivedUser) => {
 const label = REASON_LABELS[user.deletionReason] || user.deletionReason;
 const colorClass = {
 quota_weekly: 'bg-orange-500/15 text-orange-400',
 quota_initial: 'bg-yellow-500/15 text-yellow-400',
 incomplete: 'bg-white/[0.04] text-slate-400',
 admin_manual: 'bg-red-500/15 text-red-700 ',
 account_blocked_bot: 'bg-purple-500/15 text-purple-700 ',
 account_deactivated: 'bg-blue-500/15 text-blue-700 ',
 bot_migration: 'bg-teal-500/15 text-teal-400',
 }[user.deletionReason] || 'bg-white/[0.04] text-slate-400';

 return (
 <span className={`px-2 py-1 text-xs font-medium rounded-full ${colorClass}`}>
 {label}
 </span>
 );
 },
 },
 {
 key: 'reputation',
 header: 'Rep',
 sortable: true,
 sortKey: 'reputation',
 render: (user: ArchivedUser) => (
 <span className="font-medium tabular-nums text-[var(--color-text-primary)]">
 {user.reputation.toLocaleString()}
 </span>
 ),
 },
 {
 key: 'archivedAt',
 header: 'Archived',
 sortable: true,
 sortKey: 'archivedAt',
 render: (user: ArchivedUser) => (
 <span className="text-[var(--color-text-secondary)] text-[13px]">
 {formatDate(user.archivedAt)}
 </span>
 ),
 },
 // Federation assignment column — only shown when this bot is in a federation,
 // and only renders content for users that have a federation_transferred_to set.
 ...(inFederation
 ? [{
 key: 'federationTransfer',
 header: 'Transferred To',
 render: (user: ArchivedUser) => {
 const target = user.federationTransferredTo != null
 ? String(user.federationTransferredTo)
 : null;
 if (!target) {
 return <span className="text-[var(--color-text-tertiary)] text-[13px]">—</span>;
 }
 const name = botNamesById[target] || target;
 return (
 <span className="px-2 py-1 text-xs font-medium rounded-full bg-indigo-500/15 text-indigo-300">
 {name}
 </span>
 );
 },
 } as Column<ArchivedUser>]
 : []),
 {
 key: 'actions',
 header: 'Actions',
 render: (user: ArchivedUser) => (
 <button
 onClick={(e) => handleRestoreClick(user, e)}
 disabled={restoreMutation.isPending}
 className="px-3 py-1.5 text-[13px] font-medium text-blue-400 hover:bg-blue-500/10 rounded-lg transition-colors disabled:opacity-50"
 >
 Restore
 </button>
 ),
 },
 ];

 return (
 <div className="space-y-6">
 {/* Federation banner — shown when this bot is part of a federation */}
 {inFederation && (
 <div className="flex items-center gap-3 px-4 py-3 rounded-xl bg-indigo-500/10 border border-indigo-500/20">
 <span className="text-indigo-300 text-[14px]">
 <strong>Federation:</strong> {inFederation.name}
 </span>
 <span className="text-[12px] text-[var(--color-text-secondary)]">
 — federation actions are available on selected rows
 </span>
 </div>
 )}

 {/* Summary Card */}
 <div className="bg-[var(--color-surface-primary)] rounded-2xl border border-[var(--color-border-default)] shadow-[var(--shadow-sm)] p-5">
 <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
 <div className="text-center p-4 bg-white/[0.02] rounded-xl">
 <p className="text-3xl font-bold text-[var(--color-text-primary)]">
 {data?.pagination.total || 0}
 </p>
 <p className="text-sm text-[var(--color-text-secondary)] mt-1">Total Archived</p>
 </div>
 <div className="text-center p-4 bg-orange-500/10 rounded-xl">
 <p className="text-3xl font-bold text-orange-400">
 {data?.reasons.filter(r => r === 'quota_weekly' || r === 'quota_initial').length || 0}
 </p>
 <p className="text-sm text-[var(--color-text-secondary)] mt-1">Quota Reasons</p>
 </div>
 <div className="text-center p-4 bg-purple-500/10 rounded-xl">
 <p className="text-3xl font-bold text-purple-400">
 {data?.reasons.filter(r => r === 'account_blocked_bot' || r === 'account_deactivated').length || 0}
 </p>
 <p className="text-sm text-[var(--color-text-secondary)] mt-1">Account Issues</p>
 </div>
 </div>
 </div>

 {/* Filters */}
 <div className="bg-[var(--color-surface-primary)] rounded-2xl border border-[var(--color-border-default)] shadow-[var(--shadow-sm)] p-5">
 <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-4">
 {/* Search - only show local search input when no external search is provided */}
 {externalSearch === undefined && (
 <div className="flex-1 min-w-[200px]">
 <input
 type="text"
 value={localSearch}
 onChange={(e) => setLocalSearch(e.target.value)}
 placeholder="Search by alias, username, or telegram ID..."
 className="w-full px-4 py-2.5 text-[15px] bg-[var(--color-surface-tertiary)] border-0 rounded-xl focus:ring-2 focus:ring-indigo-500 text-[var(--color-text-primary)] placeholder-gray-500"
 />
 </div>
 )}

 {/* Reason filter */}
 <div className="flex items-center gap-3">
 <label className="text-[14px] text-[var(--color-text-secondary)]">Reason:</label>
 <select
 value={reason}
 onChange={(e) => setReason(e.target.value)}
 className="px-4 py-2.5 text-[15px] bg-[var(--color-surface-tertiary)] border-0 rounded-xl focus:ring-2 focus:ring-indigo-500 text-[var(--color-text-primary)]"
 >
 <option value="">All Reasons</option>
 {data?.reasons.map((r) => (
 <option key={r} value={r}>
 {REASON_LABELS[r] || r}
 </option>
 ))}
 </select>
 </div>

 {/* Federation-transferred filter */}
 <label className="flex items-center gap-2 cursor-pointer select-none">
 <input
 type="checkbox"
 checked={federationTransferred}
 onChange={(e) => setFederationTransferred(e.target.checked)}
 className="w-4 h-4 rounded border-[var(--color-border-strong)] text-blue-500 focus:ring-indigo-500"
 />
 <span className="text-[14px] text-[var(--color-text-secondary)]">
 Federation-transferred only
 </span>
 </label>

 {usersLength > 0 && (
 <button
 onClick={toggleSelectAll}
 className="px-3 py-2 text-[14px] font-medium text-[var(--color-text-primary)] bg-[var(--color-surface-tertiary)] rounded-lg hover:bg-[var(--color-surface-tertiary)] transition-colors"
 >
 {allOnPageSelected ? 'Deselect All' : 'Select All'}
 </button>
 )}

 {selectedIds.size > 0 && (
 <button
 onClick={() => setShowBulkRestoreConfirm(true)}
 disabled={bulkRestoreMutation.isPending}
 className="px-4 py-2.5 text-[15px] font-medium bg-blue-500 text-white rounded-xl hover:bg-blue-600 transition-colors disabled:opacity-50"
 >
 Restore Selected ({selectedIds.size})
 </button>
 )}

 {inFederation && selectedIds.size > 0 && (
 <button
 onClick={() => setShowBulkClearTransferConfirm(true)}
 disabled={bulkClearTransferMutation.isPending}
 className="px-4 py-2.5 text-[15px] font-medium bg-indigo-500 text-white rounded-xl hover:bg-indigo-600 transition-colors disabled:opacity-50"
 title="Clear federation_transferred_to so the user can rejoin this bot"
 >
 Clear Federation Transfer ({selectedIds.size})
 </button>
 )}

 <button
 onClick={() => refetch()}
 className="px-4 py-2.5 text-[15px] font-medium bg-[var(--color-surface-tertiary)] text-[var(--color-text-primary)] rounded-xl hover:bg-[var(--color-surface-tertiary)] transition-colors"
 >
 Refresh
 </button>
 </div>
 </div>

 {/* Table */}
 <DataTable
 columns={columns}
 data={data?.users || []}
 keyField="archiveId"
 onRowClick={(user) => navigate(`/users/archived/${user.archiveId}`)}
 isLoading={isLoading}
 emptyMessage="No archived users found"
 sortable={true}
 sortField={sortField}
 sortDirection={sortDirection}
 onSort={handleSort}
 />

 {/* Pagination */}
 {data?.pagination && data.pagination.totalPages > 1 && (
 <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between bg-[var(--color-surface-primary)] rounded-2xl border border-[var(--color-border-default)] shadow-[var(--shadow-sm)] px-6 py-4">
 <p className="text-[14px] text-[var(--color-text-secondary)]">
 Showing {(data.pagination.page - 1) * data.pagination.limit + 1} to{' '}
 {Math.min(
 data.pagination.page * data.pagination.limit,
 data.pagination.total
 )}{' '}
 of {data.pagination.total} users
 </p>
 <div className="flex gap-2">
 <button
 onClick={() => setPage(page - 1)}
 disabled={page === 1}
 className="px-4 py-2 text-[14px] font-medium text-[var(--color-text-primary)] bg-[var(--color-surface-tertiary)] rounded-xl disabled:opacity-50 disabled:cursor-not-allowed hover:bg-[var(--color-surface-tertiary)] transition-colors"
 >
 Previous
 </button>
 <button
 onClick={() => setPage(page + 1)}
 disabled={page >= data.pagination.totalPages}
 className="px-4 py-2 text-[14px] font-medium text-[var(--color-text-primary)] bg-[var(--color-surface-tertiary)] rounded-xl disabled:opacity-50 disabled:cursor-not-allowed hover:bg-[var(--color-surface-tertiary)] transition-colors"
 >
 Next
 </button>
 </div>
 </div>
 )}

 {/* Restore Confirmation Modal */}
 {showRestoreConfirm && userToRestore && (
 <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
 <div className="glass-panel rounded-2xl p-6 max-w-md w-full mx-4 shadow-[var(--shadow-xl)]">
 <h3 className="text-lg font-semibold text-[var(--color-text-primary)] mb-2">
 Restore User
 </h3>
 <p className="text-[var(--color-text-secondary)] mb-4">
 Are you sure you want to restore <strong>{userToRestore.alias}</strong>?
 They will be added back to the lobby with their previous reputation ({userToRestore.reputation}).
 </p>
 <div className="bg-yellow-500/10 rounded-lg p-3 mb-4">
 <p className="text-sm text-yellow-400">
 <strong>Note:</strong> The user will be immediately approved and can start using the lobby again.
 </p>
 </div>
 <div className="flex justify-end gap-3">
 <button
 onClick={() => {
 setShowRestoreConfirm(false);
 setUserToRestore(null);
 }}
 className="px-4 py-2 text-[14px] font-medium text-[var(--color-text-primary)] bg-[var(--color-surface-tertiary)] rounded-xl hover:bg-[var(--color-surface-tertiary)] transition-colors"
 >
 Cancel
 </button>
 <button
 onClick={handleConfirmRestore}
 disabled={restoreMutation.isPending}
 className="px-4 py-2 text-[14px] font-medium bg-blue-500 text-white rounded-xl hover:bg-blue-600 transition-colors disabled:opacity-50"
 >
 {restoreMutation.isPending ? 'Restoring...' : 'Restore User'}
 </button>
 </div>
 </div>
 </div>
 )}

 {/* Bulk Restore Confirmation Modal */}
 {showBulkRestoreConfirm && (
 <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
 <div className="glass-panel rounded-2xl p-6 max-w-md w-full mx-4 shadow-[var(--shadow-xl)]">
 <h3 className="text-lg font-semibold text-[var(--color-text-primary)] mb-2">
 Restore {selectedIds.size} User{selectedIds.size !== 1 ? 's' : ''}
 </h3>
 <p className="text-[var(--color-text-secondary)] mb-4">
 Are you sure you want to restore <strong>{selectedIds.size}</strong> archived user{selectedIds.size !== 1 ? 's' : ''}?
 They will all be added back to the lobby with their previous reputation.
 </p>
 <div className="bg-yellow-500/10 rounded-lg p-3 mb-4">
 <p className="text-sm text-yellow-400">
 <strong>Note:</strong> Each user will be immediately approved. If any individual restore fails, the others still proceed.
 </p>
 </div>
 <div className="flex justify-end gap-3">
 <button
 onClick={() => setShowBulkRestoreConfirm(false)}
 className="px-4 py-2 text-[14px] font-medium text-[var(--color-text-primary)] bg-[var(--color-surface-tertiary)] rounded-xl hover:bg-[var(--color-surface-tertiary)] transition-colors"
 >
 Cancel
 </button>
 <button
 onClick={handleBulkRestore}
 disabled={bulkRestoreMutation.isPending}
 className="px-4 py-2 text-[14px] font-medium bg-blue-500 text-white rounded-xl hover:bg-blue-600 transition-colors disabled:opacity-50"
 >
 {bulkRestoreMutation.isPending ? 'Restoring...' : `Restore ${selectedIds.size}`}
 </button>
 </div>
 </div>
 </div>
 )}

 {/* Bulk Restore Result */}
 {bulkResult && (
 <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
 <div className="glass-panel rounded-2xl p-6 max-w-md w-full mx-4 shadow-[var(--shadow-xl)]">
 <h3 className="text-lg font-semibold text-[var(--color-text-primary)] mb-2">
 Bulk Restore Complete
 </h3>
 <p className="text-[var(--color-text-secondary)] mb-4">
 Restored <strong className="text-blue-400">{bulkResult.restoredCount}</strong> user{bulkResult.restoredCount !== 1 ? 's' : ''}
 {bulkResult.failedCount > 0 && (
 <>, with <strong className="text-red-400">{bulkResult.failedCount}</strong> failure{bulkResult.failedCount !== 1 ? 's' : ''}</>
 )}
 .
 </p>
 <div className="flex justify-end">
 <button
 onClick={() => setBulkResult(null)}
 className="px-4 py-2 text-[14px] font-medium bg-blue-500 text-white rounded-xl hover:bg-blue-600 transition-colors"
 >
 OK
 </button>
 </div>
 </div>
 </div>
 )}

 {/* Bulk Clear-Federation-Transfer Confirmation Modal */}
 {showBulkClearTransferConfirm && (
 <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
 <div className="glass-panel rounded-2xl p-6 max-w-md w-full mx-4 shadow-[var(--shadow-xl)]">
 <h3 className="text-lg font-semibold text-[var(--color-text-primary)] mb-2">
 Clear Federation Transfer for {selectedIds.size} User{selectedIds.size !== 1 ? 's' : ''}
 </h3>
 <p className="text-[var(--color-text-secondary)] mb-4">
 Clear the <code className="px-1 py-0.5 bg-[var(--color-surface-tertiary)] rounded text-[12px]">federation_transferred_to</code> flag on{' '}
 <strong>{selectedIds.size}</strong> user{selectedIds.size !== 1 ? 's' : ''}? After this they can rejoin this bot.
 </p>
 <div className="bg-yellow-500/10 rounded-lg p-3 mb-4">
 <p className="text-sm text-yellow-400">
 <strong>Note:</strong> This only undoes the transfer marker — it does not delete the user from the destination bot.
 </p>
 </div>
 <div className="flex justify-end gap-3">
 <button
 onClick={() => setShowBulkClearTransferConfirm(false)}
 className="px-4 py-2 text-[14px] font-medium text-[var(--color-text-primary)] bg-[var(--color-surface-tertiary)] rounded-xl hover:bg-[var(--color-surface-tertiary)] transition-colors"
 >
 Cancel
 </button>
 <button
 onClick={handleBulkClearTransfer}
 disabled={bulkClearTransferMutation.isPending}
 className="px-4 py-2 text-[14px] font-medium bg-indigo-500 text-white rounded-xl hover:bg-indigo-600 transition-colors disabled:opacity-50"
 >
 {bulkClearTransferMutation.isPending ? 'Clearing...' : `Clear ${selectedIds.size}`}
 </button>
 </div>
 </div>
 </div>
 )}

 {/* Bulk Clear-Transfer Result */}
 {clearTransferResult && (
 <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
 <div className="glass-panel rounded-2xl p-6 max-w-md w-full mx-4 shadow-[var(--shadow-xl)]">
 <h3 className="text-lg font-semibold text-[var(--color-text-primary)] mb-2">
 Federation Transfer Cleared
 </h3>
 <p className="text-[var(--color-text-secondary)] mb-4">
 Cleared the federation transfer marker on{' '}
 <strong className="text-indigo-300">{clearTransferResult.cleared}</strong> user{clearTransferResult.cleared !== 1 ? 's' : ''}.
 </p>
 <div className="flex justify-end">
 <button
 onClick={() => setClearTransferResult(null)}
 className="px-4 py-2 text-[14px] font-medium bg-indigo-500 text-white rounded-xl hover:bg-indigo-600 transition-colors"
 >
 OK
 </button>
 </div>
 </div>
 </div>
 )}
 </div>
 );
}
