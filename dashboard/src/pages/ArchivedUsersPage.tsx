import { useState, useCallback } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { getArchivedUsers, restoreArchivedUser, bulkRestoreArchivedUsers } from '../api/client';
import type { ArchivedUser } from '../api/client';
import DataTable from '../components/DataTable';
import type { Column } from '../components/DataTable';
import { PageHeader } from '../components/ui';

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

export default function ArchivedUsersPage() {
 const queryClient = useQueryClient();
 const [searchParams, setSearchParams] = useSearchParams();

 // Parse URL params or use defaults
 const page = parseInt(searchParams.get('page') || '1');
 const reason = searchParams.get('reason') || '';
 const search = searchParams.get('search') || '';
 const sortField = searchParams.get('sortField') || 'archivedAt';
 const sortDirection = (searchParams.get('sortDirection') || 'desc') as 'asc' | 'desc';

 // Restore confirmation state
 const [showRestoreConfirm, setShowRestoreConfirm] = useState(false);
 const [userToRestore, setUserToRestore] = useState<ArchivedUser | null>(null);

 // Bulk selection state
 const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
 const [showBulkRestoreConfirm, setShowBulkRestoreConfirm] = useState(false);
 const [bulkResult, setBulkResult] = useState<{ restoredCount: number; failedCount: number } | null>(null);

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

 const setPage = (newPage: number) => updateParams({ page: String(newPage) });
 const setReason = (value: string) => updateParams({ reason: value || undefined, page: '1' });
 const setSearch = (value: string) => updateParams({ search: value || undefined, page: '1' });

 const handleSort = useCallback((field: string, direction: 'asc' | 'desc') => {
 updateParams({ sortField: field, sortDirection: direction });
 }, [updateParams]);

 const { data, isLoading, refetch } = useQuery({
 queryKey: ['archived-users', page, reason, search, sortField, sortDirection],
 queryFn: () =>
 getArchivedUsers({
 page,
 limit: 20,
 reason: reason || undefined,
 search: search || undefined,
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
 incomplete: 'bg-[var(--color-surface-tertiary)]  text-[var(--color-text-primary)] text-slate-500',
 admin_manual: 'bg-red-500/15 text-red-400',
 account_blocked_bot: 'bg-purple-500/15 text-purple-400',
 account_deactivated: 'bg-blue-500/15 text-blue-400',
 bot_migration: 'bg-teal-500/15 text-teal-400',
 }[user.deletionReason] || 'bg-[var(--color-surface-tertiary)]  text-[var(--color-text-primary)] text-slate-500';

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
 <PageHeader
 title="Archived Users"
 description="Users who were removed from the lobby with their data preserved"
 accentColor="var(--color-section-users)"
 />

 {/* Summary Card */}
 <div className="glass-panel rounded-2xl p-5">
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
 <div className="glass-panel rounded-2xl p-5">
 <div className="flex flex-wrap items-center gap-4">
 {/* Search */}
 <div className="flex-1 min-w-[200px]">
 <input
 type="text"
 value={search}
 onChange={(e) => setSearch(e.target.value)}
 placeholder="Search by alias, username, or telegram ID..."
 className="w-full px-4 py-2.5 text-[15px] bg-[var(--color-surface-tertiary)] border-0 rounded-xl focus:ring-2 focus:ring-indigo-500 text-[var(--color-text-primary)] placeholder-gray-500"
 />
 </div>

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
 isLoading={isLoading}
 emptyMessage="No archived users found"
 sortable={true}
 sortField={sortField}
 sortDirection={sortDirection}
 onSort={handleSort}
 />

 {/* Pagination */}
 {data?.pagination && data.pagination.totalPages > 1 && (
 <div className="flex items-center justify-between glass-panel rounded-2xl px-6 py-4">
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

 {/* Bulk Restore Result Toast */}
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
 </div>
 );
}
