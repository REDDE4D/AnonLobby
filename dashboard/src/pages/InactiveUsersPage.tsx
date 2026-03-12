import { useState, useCallback } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { getInactiveUsers, deleteUser, bulkDeleteUsers } from '../api/client';
import DataTable from '../components/DataTable';
import type { User } from '../types';
import type { Column } from '../components/DataTable';

export default function InactiveUsersPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();

  // Parse URL params or use defaults
  const page = parseInt(searchParams.get('page') || '1');
  const days = parseInt(searchParams.get('days') || '7');
  const sortField = searchParams.get('sortField') || 'lastActiveAt';
  const sortDirection = (searchParams.get('sortDirection') || 'asc') as 'asc' | 'desc';

  // Selection state for bulk actions
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
  const [showBulkDeleteConfirm, setShowBulkDeleteConfirm] = useState(false);
  const [userToDelete, setUserToDelete] = useState<User | null>(null);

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
  const setDays = (value: number) => {
    setSelectedIds(new Set());
    updateParams({ days: String(value), page: '1' });
  };

  const handleSort = useCallback((field: string, direction: 'asc' | 'desc') => {
    updateParams({ sortField: field, sortDirection: direction });
  }, [updateParams]);

  const { data, isLoading, refetch } = useQuery({
    queryKey: ['inactive-users', page, days, sortField, sortDirection],
    queryFn: () =>
      getInactiveUsers({
        page,
        limit: 20,
        days,
        sortField: sortField || undefined,
        sortDirection: sortField ? sortDirection : undefined,
      }),
  });

  // Delete single user mutation
  const deleteMutation = useMutation({
    mutationFn: (userId: number) => deleteUser(userId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['inactive-users'] });
      setShowDeleteConfirm(false);
      setUserToDelete(null);
    },
  });

  // Bulk delete mutation
  const bulkDeleteMutation = useMutation({
    mutationFn: (userIds: number[]) => bulkDeleteUsers(userIds),
    onSuccess: (result) => {
      queryClient.invalidateQueries({ queryKey: ['inactive-users'] });
      setShowBulkDeleteConfirm(false);
      setSelectedIds(new Set());
      // Show result in console for now
      console.log(`Deleted ${result.deleted} users, ${result.failed} failed`);
    },
  });

  const handleDeleteClick = (user: User, e: React.MouseEvent) => {
    e.stopPropagation();
    setUserToDelete(user);
    setShowDeleteConfirm(true);
  };

  const handleConfirmDelete = () => {
    if (userToDelete) {
      deleteMutation.mutate(userToDelete.id);
    }
  };

  const handleBulkDelete = () => {
    if (selectedIds.size > 0) {
      bulkDeleteMutation.mutate(Array.from(selectedIds));
    }
  };

  const toggleSelection = (userId: number) => {
    const newSelected = new Set(selectedIds);
    if (newSelected.has(userId)) {
      newSelected.delete(userId);
    } else {
      newSelected.add(userId);
    }
    setSelectedIds(newSelected);
  };

  const toggleSelectAll = () => {
    const currentUsersLength = data?.users?.length ?? 0;
    if (selectedIds.size === currentUsersLength) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(data?.users?.map(u => u.id) ?? []));
    }
  };

  // Calculate days since last active
  const getDaysAgo = (date: string | undefined): string => {
    if (!date) return 'Never';
    const days = Math.floor((Date.now() - new Date(date).getTime()) / (1000 * 60 * 60 * 24));
    if (days === 0) return 'Today';
    if (days === 1) return '1 day ago';
    return `${days} days ago`;
  };

  const usersLength = data?.users?.length ?? 0;

  const columns: Column<User>[] = [
    {
      key: 'select',
      header: '',
      render: (user: User) => (
        <input
          type="checkbox"
          checked={selectedIds.has(user.id)}
          onChange={() => toggleSelection(user.id)}
          onClick={(e) => e.stopPropagation()}
          className="w-4 h-4 rounded border-gray-300 dark:border-gray-600 text-blue-500 focus:ring-blue-500"
        />
      ),
    },
    {
      key: 'alias',
      header: 'User',
      sortable: true,
      sortKey: 'alias',
      render: (user: User) => (
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-full bg-gradient-to-br from-orange-400 to-red-500 flex items-center justify-center text-white font-medium text-sm">
            {(user.alias || '?')[0].toUpperCase()}
          </div>
          <div>
            <span className="font-medium text-gray-900 dark:text-white">{user.alias}</span>
          </div>
        </div>
      ),
    },
    {
      key: 'lastActiveAt',
      header: 'Last Active',
      sortable: true,
      sortKey: 'lastActiveAt',
      render: (user: User) => (
        <span className="text-red-600 dark:text-red-400 font-medium text-[13px]">
          {getDaysAgo(user.lastActiveAt)}
        </span>
      ),
    },
    {
      key: 'weeklyMediaCount',
      header: 'Weekly Media',
      sortable: true,
      sortKey: 'weeklyMediaCount',
      render: (user: User) => {
        const quota = data?.summary.weeklyQuota || 25;
        const progress = Math.min((user.weeklyMediaCount / quota) * 100, 100);
        return (
          <div className="flex items-center gap-2">
            <div className="w-20 h-2 bg-gray-200 dark:bg-gray-700 rounded-full overflow-hidden">
              <div
                className="h-full bg-red-500 rounded-full"
                style={{ width: `${progress}%` }}
              />
            </div>
            <span className="text-[13px] tabular-nums text-gray-600 dark:text-gray-400">
              {user.weeklyMediaCount}/{quota}
            </span>
          </div>
        );
      },
    },
    {
      key: 'reputation',
      header: 'Reputation',
      sortable: true,
      sortKey: 'reputation',
      render: (user: User) => (
        <span className="font-medium tabular-nums text-gray-900 dark:text-white">
          {user.reputation.toLocaleString()}
        </span>
      ),
    },
    {
      key: 'joinedAt',
      header: 'Joined',
      sortable: true,
      sortKey: 'joinedAt',
      render: (user: User) =>
        user.joinedAt ? (
          <span className="text-gray-500 dark:text-gray-400 text-[13px]">
            {new Date(user.joinedAt).toLocaleDateString()}
          </span>
        ) : (
          <span className="text-gray-400 dark:text-gray-500 text-[13px]">-</span>
        ),
    },
    {
      key: 'actions',
      header: 'Actions',
      render: (user: User) => (
        <button
          onClick={(e) => handleDeleteClick(user, e)}
          disabled={deleteMutation.isPending}
          className="px-3 py-1.5 text-[13px] font-medium text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 rounded-lg transition-colors disabled:opacity-50"
        >
          Remove
        </button>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-2xl md:text-[28px] font-semibold text-gray-900 dark:text-white tracking-tight">
          Inactive Users
        </h1>
        <p className="mt-1 text-[15px] text-gray-500 dark:text-gray-400">
          Users who haven't been active and missed their weekly quota
        </p>
      </div>

      {/* Summary Card */}
      <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-5">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="text-center p-4 bg-red-50 dark:bg-red-500/10 rounded-xl">
            <p className="text-3xl font-bold text-red-600 dark:text-red-400">
              {data?.pagination.total || 0}
            </p>
            <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">Inactive Users</p>
          </div>
          <div className="text-center p-4 bg-gray-50 dark:bg-white/5 rounded-xl">
            <p className="text-3xl font-bold text-gray-900 dark:text-white">
              {data?.summary.inactiveDays || days}+
            </p>
            <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">Days Inactive</p>
          </div>
          <div className="text-center p-4 bg-gray-50 dark:bg-white/5 rounded-xl">
            <p className="text-3xl font-bold text-gray-900 dark:text-white">
              &lt;{data?.summary.weeklyQuota || 25}
            </p>
            <p className="text-sm text-gray-600 dark:text-gray-400 mt-1">Weekly Media Required</p>
          </div>
        </div>
      </div>

      {/* Filters & Actions */}
      <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <label className="text-[14px] text-gray-600 dark:text-gray-400">Inactive for:</label>
            <select
              value={days}
              onChange={(e) => setDays(parseInt(e.target.value))}
              className="px-4 py-2.5 text-[15px] bg-gray-100 dark:bg-white/5 border-0 rounded-xl focus:ring-2 focus:ring-blue-500 text-gray-900 dark:text-white"
            >
              <option value="7">7+ days</option>
              <option value="14">14+ days</option>
              <option value="30">30+ days</option>
              <option value="60">60+ days</option>
              <option value="90">90+ days</option>
            </select>
            {usersLength > 0 && (
              <button
                onClick={toggleSelectAll}
                className="px-3 py-2 text-[14px] font-medium text-gray-700 dark:text-gray-300 bg-gray-100 dark:bg-white/5 rounded-lg hover:bg-gray-200 dark:hover:bg-white/10 transition-colors"
              >
                {selectedIds.size === usersLength ? 'Deselect All' : 'Select All'}
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            {selectedIds.size > 0 && (
              <button
                onClick={() => setShowBulkDeleteConfirm(true)}
                disabled={bulkDeleteMutation.isPending}
                className="px-4 py-2.5 text-[15px] font-medium bg-red-500 text-white rounded-xl hover:bg-red-600 transition-colors disabled:opacity-50"
              >
                Remove Selected ({selectedIds.size})
              </button>
            )}
            <button
              onClick={() => refetch()}
              className="px-4 py-2.5 text-[15px] font-medium bg-gray-100 dark:bg-white/5 text-gray-700 dark:text-gray-300 rounded-xl hover:bg-gray-200 dark:hover:bg-white/10 transition-colors"
            >
              Refresh
            </button>
          </div>
        </div>
      </div>

      {/* Table */}
      <DataTable
        columns={columns}
        data={data?.users || []}
        keyField="id"
        onRowClick={(user) => navigate(`/users/${user.id}`)}
        isLoading={isLoading}
        emptyMessage="No inactive users found"
        sortable={true}
        sortField={sortField}
        sortDirection={sortDirection}
        onSort={handleSort}
      />

      {/* Pagination */}
      {data?.pagination && data.pagination.totalPages > 1 && (
        <div className="flex items-center justify-between bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm px-6 py-4">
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

      {/* Delete Confirmation Modal */}
      {showDeleteConfirm && userToDelete && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl p-6 max-w-md w-full mx-4 shadow-xl">
            <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-2">
              Remove User
            </h3>
            <p className="text-gray-600 dark:text-gray-400 mb-4">
              Are you sure you want to remove <strong>{userToDelete.alias}</strong>? This action cannot be undone.
            </p>
            <div className="flex justify-end gap-3">
              <button
                onClick={() => {
                  setShowDeleteConfirm(false);
                  setUserToDelete(null);
                }}
                className="px-4 py-2 text-[14px] font-medium text-gray-700 dark:text-gray-300 bg-gray-100 dark:bg-white/5 rounded-xl hover:bg-gray-200 dark:hover:bg-white/10 transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmDelete}
                disabled={deleteMutation.isPending}
                className="px-4 py-2 text-[14px] font-medium bg-red-500 text-white rounded-xl hover:bg-red-600 transition-colors disabled:opacity-50"
              >
                {deleteMutation.isPending ? 'Removing...' : 'Remove'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bulk Delete Confirmation Modal */}
      {showBulkDeleteConfirm && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl p-6 max-w-md w-full mx-4 shadow-xl">
            <h3 className="text-lg font-semibold text-gray-900 dark:text-white mb-2">
              Remove {selectedIds.size} Users
            </h3>
            <p className="text-gray-600 dark:text-gray-400 mb-4">
              Are you sure you want to remove <strong>{selectedIds.size}</strong> users? This action cannot be undone.
            </p>
            <div className="flex justify-end gap-3">
              <button
                onClick={() => setShowBulkDeleteConfirm(false)}
                className="px-4 py-2 text-[14px] font-medium text-gray-700 dark:text-gray-300 bg-gray-100 dark:bg-white/5 rounded-xl hover:bg-gray-200 dark:hover:bg-white/10 transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handleBulkDelete}
                disabled={bulkDeleteMutation.isPending}
                className="px-4 py-2 text-[14px] font-medium bg-red-500 text-white rounded-xl hover:bg-red-600 transition-colors disabled:opacity-50"
              >
                {bulkDeleteMutation.isPending ? 'Removing...' : 'Remove All'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
