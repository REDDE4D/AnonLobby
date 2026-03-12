import { useState, useCallback } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { getUsers } from '../../api/client';
import { getRoles } from '../../api/roleClient';
import DataTable from '../../components/DataTable';
import type { User, Role } from '../../types';
import type { Column } from '../../components/DataTable';

interface ActiveUsersTabProps {
  externalSearch?: string;
}

export default function ActiveUsersTab({ externalSearch }: ActiveUsersTabProps) {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  // Parse URL params or use defaults
  const page = parseInt(searchParams.get('page') || '1');
  const localSearch = searchParams.get('search') || '';
  const roleFilter = searchParams.get('role') || '';
  const statusFilter = searchParams.get('status') || '';
  const sortField = searchParams.get('sortField') || '';
  const sortDirection = (searchParams.get('sortDirection') || 'desc') as 'asc' | 'desc';

  // Use externalSearch when provided, otherwise fall back to local search
  const effectiveSearch = externalSearch !== undefined ? externalSearch : localSearch;

  // Additional filters
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);
  const joinedAfter = searchParams.get('joinedAfter') || '';
  const joinedBefore = searchParams.get('joinedBefore') || '';
  const reputationMin = searchParams.get('reputationMin') || '';
  const reputationMax = searchParams.get('reputationMax') || '';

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
  const setSearch = (value: string) => updateParams({ search: value || undefined, page: '1' });
  const setRoleFilter = (value: string) => updateParams({ role: value || undefined, page: '1' });
  const setStatusFilter = (value: string) => updateParams({ status: value || undefined, page: '1' });

  const handleSort = useCallback((field: string, direction: 'asc' | 'desc') => {
    updateParams({ sortField: field, sortDirection: direction });
  }, [updateParams]);

  const { data: rolesData } = useQuery({
    queryKey: ['roles'],
    queryFn: getRoles,
  });

  const allRoles: Role[] = rolesData?.roles || [];
  const sortedAllRoles = [...allRoles].sort((a, b) => a.hierarchy_level - b.hierarchy_level);

  // Build a lookup map for role display
  const rolesById = new Map(allRoles.map((r) => [r.id, r]));
  const rolesByName = new Map(allRoles.map((r) => [r.name, r]));

  const { data, isLoading } = useQuery({
    queryKey: ['users', page, effectiveSearch, roleFilter, statusFilter, sortField, sortDirection, joinedAfter, joinedBefore, reputationMin, reputationMax],
    queryFn: () =>
      getUsers({
        page,
        limit: 20,
        search: effectiveSearch || undefined,
        role: roleFilter || undefined,
        status: statusFilter || undefined,
        sortField: sortField || undefined,
        sortDirection: sortField ? sortDirection : undefined,
        joinedAfter: joinedAfter || undefined,
        joinedBefore: joinedBefore || undefined,
        reputationMin: reputationMin ? parseInt(reputationMin) : undefined,
        reputationMax: reputationMax ? parseInt(reputationMax) : undefined,
      }),
  });

  const columns: Column<User>[] = [
    {
      key: 'alias',
      header: 'User',
      sortable: true,
      sortKey: 'alias',
      render: (user: User) => (
        <div className="flex items-center gap-3">
          <div className="w-9 h-9 rounded-full bg-gradient-to-br from-blue-400 to-purple-500 flex items-center justify-center text-white font-medium text-sm">
            {(user.alias || '?')[0].toUpperCase()}
          </div>
          <div>
            <span className="font-medium text-gray-900 dark:text-white">{user.alias}</span>
            {user.isWhitelisted && (
              <span className="ml-2 inline-flex items-center text-emerald-500" title="Whitelisted">
                <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 20 20">
                  <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
                </svg>
              </span>
            )}
          </div>
        </div>
      ),
    },
    {
      key: 'role',
      header: 'Role',
      sortable: true,
      sortKey: 'role',
      render: (user: User) => {
        const role = (user.roleId ? rolesById.get(user.roleId) : undefined) || rolesByName.get(user.role);
        const fallbackClass =
          user.role === 'admin'
            ? 'bg-purple-500/10 text-purple-600 dark:text-purple-400'
            : user.role === 'mod'
            ? 'bg-blue-500/10 text-blue-600 dark:text-blue-400'
            : 'bg-gray-500/10 text-gray-600 dark:text-gray-400';
        return (
          <span
            className={`px-2.5 py-1 text-[12px] font-medium rounded-full ${role?.color ? '' : fallbackClass}`}
            style={role?.color ? {
              backgroundColor: `${role.color}1A`,
              color: role.color,
            } : undefined}
          >
            {role?.emoji && `${role.emoji} `}
            {role?.display_tag || role?.name || user.role}
          </span>
        );
      },
    },
    {
      key: 'status',
      header: 'Status',
      render: (user: User) => (
        <span
          className={`px-2.5 py-1 text-[12px] font-medium rounded-full ${
            user.isBanned
              ? 'bg-red-500/10 text-red-600 dark:text-red-400'
              : 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
          }`}
        >
          {user.isBanned ? 'Banned' : 'Active'}
        </span>
      ),
    },
    {
      key: 'reputation',
      header: 'Reputation',
      sortable: true,
      sortKey: 'reputation',
      render: (user: User) => (
        <span className="font-medium tabular-nums text-gray-900 dark:text-white">{user.reputation.toLocaleString()}</span>
      ),
    },
    {
      key: 'weeklyMediaCount',
      header: 'Weekly Media',
      sortable: true,
      sortKey: 'weeklyMediaCount',
      render: (user: User) => (
        <span className="tabular-nums text-gray-600 dark:text-gray-400">{user.weeklyMediaCount}</span>
      ),
    },
    {
      key: 'lastActiveAt',
      header: 'Last Active',
      sortable: true,
      sortKey: 'lastActiveAt',
      render: (user: User) =>
        user.lastActiveAt ? (
          <span className="text-gray-500 dark:text-gray-400 text-[13px]">
            {new Date(user.lastActiveAt).toLocaleDateString()}
          </span>
        ) : (
          <span className="text-gray-400 dark:text-gray-500 text-[13px]">Never</span>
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
  ];

  const hasActiveFilters = joinedAfter || joinedBefore || reputationMin || reputationMax;

  return (
    <div className="space-y-6">
      {/* Filters */}
      <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-5 space-y-4">
        <div className="flex flex-wrap gap-4">
          {/* Only show local search bar when no external search is driving it */}
          {externalSearch === undefined && (
            <div className="flex-1 min-w-0 sm:min-w-[280px]">
              <div className="relative">
                <svg
                  className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-400"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  strokeWidth={1.5}
                >
                  <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
                </svg>
                <input
                  type="text"
                  placeholder="Search by alias, username, name, or Telegram ID..."
                  value={localSearch}
                  onChange={(e) => setSearch(e.target.value)}
                  className="w-full pl-12 pr-4 py-3 text-[15px] bg-gray-100 dark:bg-white/5 border-0 rounded-xl focus:ring-2 focus:ring-blue-500 text-gray-900 dark:text-white placeholder-gray-400"
                />
              </div>
            </div>
          )}
          <select
            value={roleFilter}
            onChange={(e) => setRoleFilter(e.target.value)}
            className="px-4 py-3 text-[15px] bg-gray-100 dark:bg-white/5 border-0 rounded-xl focus:ring-2 focus:ring-blue-500 text-gray-900 dark:text-white"
          >
            <option value="">All Roles</option>
            {sortedAllRoles.map((r) => (
              <option key={r.id} value={r.name}>
                {r.emoji ? `${r.emoji} ` : ''}{r.name}
              </option>
            ))}
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-4 py-3 text-[15px] bg-gray-100 dark:bg-white/5 border-0 rounded-xl focus:ring-2 focus:ring-blue-500 text-gray-900 dark:text-white"
          >
            <option value="">All Status</option>
            <option value="active">Active</option>
            <option value="banned">Banned</option>
            <option value="whitelisted">Whitelisted</option>
          </select>
          <button
            onClick={() => setShowAdvancedFilters(!showAdvancedFilters)}
            className={`px-4 py-3 text-[15px] font-medium rounded-xl transition-colors ${
              showAdvancedFilters || hasActiveFilters
                ? 'bg-blue-500 text-white'
                : 'bg-gray-100 dark:bg-white/5 text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-white/10'
            }`}
          >
            <div className="flex items-center gap-2">
              <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
                <path strokeLinecap="round" strokeLinejoin="round" d="M10.5 6h9.75M10.5 6a1.5 1.5 0 11-3 0m3 0a1.5 1.5 0 10-3 0M3.75 6H7.5m3 12h9.75m-9.75 0a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m-3.75 0H7.5m9-6h3.75m-3.75 0a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m-9.75 0h9.75" />
              </svg>
              <span>Filters</span>
              {hasActiveFilters && (
                <span className="w-2 h-2 rounded-full bg-white"></span>
              )}
            </div>
          </button>
        </div>

        {/* Advanced Filters */}
        {showAdvancedFilters && (
          <div className="pt-4 border-t border-gray-100 dark:border-white/[0.08] grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-[13px] font-medium text-gray-500 dark:text-gray-400 mb-1.5">
                Joined After
              </label>
              <input
                type="date"
                value={joinedAfter}
                onChange={(e) => updateParams({ joinedAfter: e.target.value || undefined, page: '1' })}
                className="w-full px-3 py-2 text-[14px] bg-gray-100 dark:bg-white/5 border-0 rounded-lg focus:ring-2 focus:ring-blue-500 text-gray-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-[13px] font-medium text-gray-500 dark:text-gray-400 mb-1.5">
                Joined Before
              </label>
              <input
                type="date"
                value={joinedBefore}
                onChange={(e) => updateParams({ joinedBefore: e.target.value || undefined, page: '1' })}
                className="w-full px-3 py-2 text-[14px] bg-gray-100 dark:bg-white/5 border-0 rounded-lg focus:ring-2 focus:ring-blue-500 text-gray-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-[13px] font-medium text-gray-500 dark:text-gray-400 mb-1.5">
                Min Reputation
              </label>
              <input
                type="number"
                value={reputationMin}
                onChange={(e) => updateParams({ reputationMin: e.target.value || undefined, page: '1' })}
                placeholder="0"
                className="w-full px-3 py-2 text-[14px] bg-gray-100 dark:bg-white/5 border-0 rounded-lg focus:ring-2 focus:ring-blue-500 text-gray-900 dark:text-white"
              />
            </div>
            <div>
              <label className="block text-[13px] font-medium text-gray-500 dark:text-gray-400 mb-1.5">
                Max Reputation
              </label>
              <input
                type="number"
                value={reputationMax}
                onChange={(e) => updateParams({ reputationMax: e.target.value || undefined, page: '1' })}
                placeholder="1000000"
                className="w-full px-3 py-2 text-[14px] bg-gray-100 dark:bg-white/5 border-0 rounded-lg focus:ring-2 focus:ring-blue-500 text-gray-900 dark:text-white"
              />
            </div>
          </div>
        )}

        {/* Active filters summary */}
        {hasActiveFilters && (
          <div className="flex flex-wrap items-center gap-2 pt-2">
            <span className="text-[13px] text-gray-500 dark:text-gray-400">Active filters:</span>
            {joinedAfter && (
              <span className="inline-flex items-center gap-1 px-2 py-1 text-[12px] bg-blue-500/10 text-blue-600 dark:text-blue-400 rounded-full">
                Joined after: {joinedAfter}
                <button
                  onClick={() => updateParams({ joinedAfter: undefined, page: '1' })}
                  className="hover:text-blue-800 dark:hover:text-blue-200"
                >
                  <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </span>
            )}
            {joinedBefore && (
              <span className="inline-flex items-center gap-1 px-2 py-1 text-[12px] bg-blue-500/10 text-blue-600 dark:text-blue-400 rounded-full">
                Joined before: {joinedBefore}
                <button
                  onClick={() => updateParams({ joinedBefore: undefined, page: '1' })}
                  className="hover:text-blue-800 dark:hover:text-blue-200"
                >
                  <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </span>
            )}
            {reputationMin && (
              <span className="inline-flex items-center gap-1 px-2 py-1 text-[12px] bg-blue-500/10 text-blue-600 dark:text-blue-400 rounded-full">
                Min rep: {reputationMin}
                <button
                  onClick={() => updateParams({ reputationMin: undefined, page: '1' })}
                  className="hover:text-blue-800 dark:hover:text-blue-200"
                >
                  <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </span>
            )}
            {reputationMax && (
              <span className="inline-flex items-center gap-1 px-2 py-1 text-[12px] bg-blue-500/10 text-blue-600 dark:text-blue-400 rounded-full">
                Max rep: {reputationMax}
                <button
                  onClick={() => updateParams({ reputationMax: undefined, page: '1' })}
                  className="hover:text-blue-800 dark:hover:text-blue-200"
                >
                  <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </span>
            )}
            <button
              onClick={() => updateParams({
                joinedAfter: undefined,
                joinedBefore: undefined,
                reputationMin: undefined,
                reputationMax: undefined,
                page: '1',
              })}
              className="text-[12px] text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200"
            >
              Clear all
            </button>
          </div>
        )}
      </div>

      {/* Table */}
      <DataTable
        columns={columns}
        data={data?.users || []}
        keyField="id"
        onRowClick={(user) => navigate(`/users/${user.id}`)}
        isLoading={isLoading}
        emptyMessage="No users found"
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
    </div>
  );
}
