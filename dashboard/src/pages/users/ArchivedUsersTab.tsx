import { useState, useCallback, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { getArchivedUsers, restoreArchivedUser } from '../../api/client';
import type { ArchivedUser } from '../../api/client';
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

  // Use external search if provided, otherwise fall back to local search
  const search = externalSearch !== undefined ? externalSearch : localSearch;

  // Restore confirmation state
  const [showRestoreConfirm, setShowRestoreConfirm] = useState(false);
  const [userToRestore, setUserToRestore] = useState<ArchivedUser | null>(null);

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

  const columns: Column<ArchivedUser>[] = [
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
            <span className="font-medium text-gray-900 dark:text-white">
              {user.alias || 'No alias'}
            </span>
            {user.username && (
              <p className="text-xs text-gray-500 dark:text-gray-400">@{user.username}</p>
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
        <code className="text-[13px] text-gray-600 dark:text-gray-400 bg-gray-100 dark:bg-gray-800 px-2 py-1 rounded">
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
          quota_weekly: 'bg-orange-100 dark:bg-orange-500/20 text-orange-700 dark:text-orange-400',
          quota_initial: 'bg-yellow-100 dark:bg-yellow-500/20 text-yellow-700 dark:text-yellow-400',
          incomplete: 'bg-gray-100 dark:bg-gray-500/20 text-gray-700 dark:text-gray-400',
          admin_manual: 'bg-red-100 dark:bg-red-500/20 text-red-700 dark:text-red-400',
          account_blocked_bot: 'bg-purple-100 dark:bg-purple-500/20 text-purple-700 dark:text-purple-400',
          account_deactivated: 'bg-blue-100 dark:bg-blue-500/20 text-blue-700 dark:text-blue-400',
          bot_migration: 'bg-teal-100 dark:bg-teal-500/20 text-teal-700 dark:text-teal-400',
        }[user.deletionReason] || 'bg-gray-100 dark:bg-gray-500/20 text-gray-700 dark:text-gray-400';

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
        <span className="font-medium tabular-nums text-gray-900 dark:text-white">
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
        <span className="text-gray-500 dark:text-gray-400 text-[13px]">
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
          className="px-3 py-1.5 text-[13px] font-medium text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-500/10 rounded-lg transition-colors disabled:opacity-50"
        >
          Restore
        </button>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      {/* Summary Card */}
      <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-5">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="text-center p-4 bg-gray-50 dark:bg-white/5 rounded-xl">
            <p className="text-3xl font-bold text-gray-900 dark:text-white">
              {data?.pagination.total || 0}
            </p>
            <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">Total Archived</p>
          </div>
          <div className="text-center p-4 bg-orange-50 dark:bg-orange-500/10 rounded-xl">
            <p className="text-3xl font-bold text-orange-600 dark:text-orange-400">
              {data?.reasons.filter(r => r === 'quota_weekly' || r === 'quota_initial').length || 0}
            </p>
            <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">Quota Reasons</p>
          </div>
          <div className="text-center p-4 bg-purple-50 dark:bg-purple-500/10 rounded-xl">
            <p className="text-3xl font-bold text-purple-600 dark:text-purple-400">
              {data?.reasons.filter(r => r === 'account_blocked_bot' || r === 'account_deactivated').length || 0}
            </p>
            <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">Account Issues</p>
          </div>
        </div>
      </div>

      {/* Filters */}
      <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-5">
        <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-4">
          {/* Search - only show local search input when no external search is provided */}
          {externalSearch === undefined && (
            <div className="flex-1 min-w-[200px]">
              <input
                type="text"
                value={localSearch}
                onChange={(e) => setLocalSearch(e.target.value)}
                placeholder="Search by alias, username, or telegram ID..."
                className="w-full px-4 py-2.5 text-[15px] bg-gray-100 dark:bg-white/5 border-0 rounded-xl focus:ring-2 focus:ring-blue-500 text-gray-900 dark:text-white placeholder-gray-500"
              />
            </div>
          )}

          {/* Reason filter */}
          <div className="flex items-center gap-3">
            <label className="text-[14px] text-gray-600 dark:text-gray-400">Reason:</label>
            <select
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="px-4 py-2.5 text-[15px] bg-gray-100 dark:bg-white/5 border-0 rounded-xl focus:ring-2 focus:ring-blue-500 text-gray-900 dark:text-white"
            >
              <option value="">All Reasons</option>
              {data?.reasons.map((r) => (
                <option key={r} value={r}>
                  {REASON_LABELS[r] || r}
                </option>
              ))}
            </select>
          </div>

          <button
            onClick={() => refetch()}
            className="px-4 py-2.5 text-[15px] font-medium bg-gray-100 dark:bg-white/5 text-gray-700 dark:text-gray-300 rounded-xl hover:bg-gray-200 dark:hover:bg-white/10 transition-colors"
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
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm px-6 py-4">
          <p className="text-[14px] text-gray-500 dark:text-gray-400">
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
              className="px-4 py-2 text-[14px] font-medium text-gray-700 dark:text-gray-300 bg-gray-100 dark:bg-white/5 rounded-xl disabled:opacity-50 disabled:cursor-not-allowed hover:bg-gray-200 dark:hover:bg-white/10 transition-colors"
            >
              Previous
            </button>
            <button
              onClick={() => setPage(page + 1)}
              disabled={page >= data.pagination.totalPages}
              className="px-4 py-2 text-[14px] font-medium text-gray-700 dark:text-gray-300 bg-gray-100 dark:bg-white/5 rounded-xl disabled:opacity-50 disabled:cursor-not-allowed hover:bg-gray-200 dark:hover:bg-white/10 transition-colors"
            >
              Next
            </button>
          </div>
        </div>
      )}

      {/* Restore Confirmation Modal */}
      {showRestoreConfirm && userToRestore && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl p-6 max-w-md w-full mx-4 shadow-xl">
            <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-2">
              Restore User
            </h3>
            <p className="text-gray-600 dark:text-gray-400 mb-4">
              Are you sure you want to restore <strong>{userToRestore.alias}</strong>?
              They will be added back to the lobby with their previous reputation ({userToRestore.reputation}).
            </p>
            <div className="bg-yellow-50 dark:bg-yellow-500/10 rounded-lg p-3 mb-4">
              <p className="text-sm text-yellow-700 dark:text-yellow-400">
                <strong>Note:</strong> The user will be immediately approved and can start using the lobby again.
              </p>
            </div>
            <div className="flex justify-end gap-3">
              <button
                onClick={() => {
                  setShowRestoreConfirm(false);
                  setUserToRestore(null);
                }}
                className="px-4 py-2 text-[14px] font-medium text-gray-700 dark:text-gray-300 bg-gray-100 dark:bg-white/5 rounded-xl hover:bg-gray-200 dark:hover:bg-white/10 transition-colors"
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
    </div>
  );
}
