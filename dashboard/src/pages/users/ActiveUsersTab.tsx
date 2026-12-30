// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { useState, useCallback, useRef } from 'react';
import { useQuery, useQueryClient, useMutation } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { getUsers } from '../../api/client';
import { getRoles } from '../../api/roleClient';
import * as federationApi from '../../api/federationApi';
import { useBot } from '../../context/BotContext';
import DataTable from '../../components/DataTable';
import { Modal, Button } from '../../components/ui';
import type { User, Role } from '../../types';
import type { Column } from '../../components/DataTable';
import type { FederationGroup } from '../../api/federationApi';
import { bulkResetQuota } from '../../api/userApi';
import { useAuth } from '../../context/AuthContext';

interface ActiveUsersTabProps {
 externalSearch?: string;
}

export default function ActiveUsersTab({ externalSearch }: ActiveUsersTabProps) {
 const navigate = useNavigate();
 const queryClient = useQueryClient();
 const [searchParams, setSearchParams] = useSearchParams();
 const { currentBot } = useBot();
 const { isAdmin } = useAuth();

 // Parse URL params or use defaults
 const page = parseInt(searchParams.get('page') || '1');
 const localSearch = searchParams.get('search') || '';
 const roleFilter = searchParams.get('role') || '';
 const excludeRoles = searchParams.get('excludeRoles') || '';
 const statusFilter = searchParams.get('status') || '';
 const perPage = parseInt(searchParams.get('perPage') || '20');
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

 // Selection state for bulk transfer
 const [selectedUserIds, setSelectedUserIds] = useState<Set<number>>(new Set());
 const [showTransferModal, setShowTransferModal] = useState(false);
 const [selectedTargetBot, setSelectedTargetBot] = useState('');
 const [transferProgress, setTransferProgress] = useState<{ current: number; total: number; errors: string[] } | null>(null);
 const transferAbortRef = useRef(false);

 // Bulk quota reset state
 const [showResetQuotaConfirm, setShowResetQuotaConfirm] = useState(false);

 const bulkResetQuotaMutation = useMutation({
  mutationFn: (ids: number[]) => bulkResetQuota(ids),
  onSuccess: (result) => {
   queryClient.invalidateQueries({ queryKey: ['users'] });
   setShowResetQuotaConfirm(false);
   setSelectedUserIds(new Set());
   alert(`Weekly quota reset for ${result.count} user${result.count !== 1 ? 's' : ''}.`);
  },
  onError: (error: Error) => {
   alert(`Failed to reset quotas: ${error.message}`);
  },
 });

 // Detect if current bot is in a federation
 const { data: federationGroups } = useQuery({
  queryKey: ['federations'],
  queryFn: federationApi.getFederationGroups,
 });

 const federation: FederationGroup | undefined = federationGroups?.find(
  (g) => currentBot && g.botIds.includes(currentBot.id)
 );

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
 queryKey: ['users', page, perPage, effectiveSearch, roleFilter, excludeRoles, statusFilter, sortField, sortDirection, joinedAfter, joinedBefore, reputationMin, reputationMax],
 queryFn: () =>
 getUsers({
 page,
 limit: perPage,
 search: effectiveSearch || undefined,
 role: roleFilter || undefined,
 excludeRoles: excludeRoles || undefined,
 status: statusFilter || undefined,
 sortField: sortField || undefined,
 sortDirection: sortField ? sortDirection : undefined,
 joinedAfter: joinedAfter || undefined,
 joinedBefore: joinedBefore || undefined,
 reputationMin: reputationMin ? parseInt(reputationMin) : undefined,
 reputationMax: reputationMax ? parseInt(reputationMax) : undefined,
 }),
 });

 const users = data?.users || [];
 const allOnPageSelected = users.length > 0 && users.every((u) => selectedUserIds.has(u.id));

 const toggleUser = (userId: number) => {
  setSelectedUserIds((prev) => {
   const next = new Set(prev);
   if (next.has(userId)) next.delete(userId);
   else next.add(userId);
   return next;
  });
 };

 const toggleAllOnPage = () => {
  setSelectedUserIds((prev) => {
   const next = new Set(prev);
   if (allOnPageSelected) {
    users.forEach((u) => next.delete(u.id));
   } else {
    users.forEach((u) => next.add(u.id));
   }
   return next;
  });
 };

 // Build columns — prepend checkbox column when in a federation
 const baseColumns: Column<User>[] = [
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
 <span className="font-medium text-[var(--color-text-primary)]">{user.alias}</span>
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
 ? 'bg-purple-500/10 text-purple-400'
 : user.role === 'mod'
 ? 'bg-blue-500/10 text-blue-400'
 : 'bg-gray-500/10 text-[var(--color-text-secondary)]';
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
 ? 'bg-red-500/10 text-red-400'
 : 'bg-emerald-500/10 text-emerald-400'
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
 <span className="font-medium tabular-nums text-[var(--color-text-primary)]">{user.reputation.toLocaleString()}</span>
 ),
 },
 {
 key: 'weeklyMediaCount',
 header: 'Weekly Media',
 sortable: true,
 sortKey: 'weeklyMediaCount',
 render: (user: User) => (
 <span className="tabular-nums text-[var(--color-text-secondary)]">{user.weeklyMediaCount}</span>
 ),
 },
 {
 key: 'lastActiveAt',
 header: 'Last Active',
 sortable: true,
 sortKey: 'lastActiveAt',
 render: (user: User) =>
 user.lastActiveAt ? (
 <span className="text-[var(--color-text-secondary)] text-[13px]">
 {new Date(user.lastActiveAt).toLocaleDateString()}
 </span>
 ) : (
 <span className="text-[var(--color-text-tertiary)] text-[13px]">Never</span>
 ),
 },
 {
 key: 'joinedAt',
 header: 'Joined',
 sortable: true,
 sortKey: 'joinedAt',
 render: (user: User) =>
 user.joinedAt ? (
 <span className="text-[var(--color-text-secondary)] text-[13px]">
 {new Date(user.joinedAt).toLocaleDateString()}
 </span>
 ) : (
 <span className="text-[var(--color-text-tertiary)] text-[13px]">-</span>
 ),
 },
 ];

 const showCheckboxes = isAdmin;
 const columns: Column<User>[] = showCheckboxes
  ? [
   {
    key: '_select',
    header: '',
    headerRender: () => (
     <input
      type="checkbox"
      checked={allOnPageSelected}
      onChange={toggleAllOnPage}
      className="w-4 h-4 rounded border-white/20 bg-white/5 text-indigo-500 focus:ring-indigo-500/30 cursor-pointer"
     />
    ),
    className: 'w-10',
    render: (user: User) => (
     <input
      type="checkbox"
      checked={selectedUserIds.has(user.id)}
      onChange={(e) => { e.stopPropagation(); toggleUser(user.id); }}
      onClick={(e) => e.stopPropagation()}
      className="w-4 h-4 rounded border-white/20 bg-white/5 text-indigo-500 focus:ring-indigo-500/30 cursor-pointer"
     />
    ),
   },
   ...baseColumns,
  ]
  : baseColumns;

 // Bulk transfer handler
 const handleBulkTransfer = async () => {
  if (!federation || !selectedTargetBot) return;

  const selectedUsers = users.filter((u) => selectedUserIds.has(u.id));
  const telegramIds = selectedUsers.map((u) => Number(u.telegramId));
  const total = telegramIds.length;
  const errors: string[] = [];

  transferAbortRef.current = false;
  setTransferProgress({ current: 0, total, errors: [] });

  for (let i = 0; i < telegramIds.length; i++) {
   if (transferAbortRef.current) break;
   try {
    await federationApi.transferUser(federation._id, telegramIds[i], selectedTargetBot);
   } catch {
    errors.push(`Failed to transfer user ${telegramIds[i]}`);
   }
   setTransferProgress({ current: i + 1, total, errors: [...errors] });
  }

  // Done — refresh data
  queryClient.invalidateQueries({ queryKey: ['users'] });
  queryClient.invalidateQueries({ queryKey: ['federations'] });
  queryClient.invalidateQueries({ queryKey: ['federation-users'] });
 };

 const closeTransferModal = () => {
  setShowTransferModal(false);
  setSelectedTargetBot('');
  setTransferProgress(null);
  transferAbortRef.current = false;
  if (transferProgress && transferProgress.current > 0) {
   setSelectedUserIds(new Set());
  }
 };

 const hasActiveFilters = joinedAfter || joinedBefore || reputationMin || reputationMax || excludeRoles;

 return (
 <div className="space-y-6">
 {/* Filters */}
 <div className="glass-panel rounded-xl p-4 space-y-4">
 <div className="flex flex-wrap gap-4">
 {/* Only show local search bar when no external search is driving it */}
 {externalSearch === undefined && (
 <div className="flex-1 min-w-0 sm:min-w-[280px]">
 <div className="relative">
 <svg
 className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-[var(--color-text-tertiary)]"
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
 className="w-full pl-12 pr-4 py-2.5 text-[14px] bg-white/[0.04] border border-white/[0.08] rounded-lg focus:ring-2 focus:ring-indigo-500/50 focus:border-indigo-500/30 text-white placeholder-slate-500 outline-none transition-all"
 />
 </div>
 </div>
 )}
 <select
 value={roleFilter}
 onChange={(e) => setRoleFilter(e.target.value)}
 className="px-3 py-2.5 text-[14px] bg-white/[0.04] border border-white/[0.08] rounded-lg focus:ring-2 focus:ring-indigo-500/50 text-white outline-none transition-all"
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
 className="px-3 py-2.5 text-[14px] bg-white/[0.04] border border-white/[0.08] rounded-lg focus:ring-2 focus:ring-indigo-500/50 text-white outline-none transition-all"
 >
 <option value="">All Status</option>
 <option value="active">Active</option>
 <option value="banned">Banned</option>
 <option value="whitelisted">Whitelisted</option>
 </select>
 <select
 value={excludeRoles}
 onChange={(e) => updateParams({ excludeRoles: e.target.value || undefined, page: '1' })}
 className="px-3 py-2.5 text-[14px] bg-white/[0.04] border border-white/[0.08] rounded-lg focus:ring-2 focus:ring-indigo-500/50 text-white outline-none transition-all"
 >
 <option value="">No Exclusions</option>
 {sortedAllRoles.map((r) => (
 <option key={r.id} value={r.name}>
 {`Exclude ${r.emoji ? `${r.emoji} ` : ''}${r.name}`}
 </option>
 ))}
 {sortedAllRoles.length >= 2 && (
 <option value={sortedAllRoles.filter(r => r.name !== 'user').map(r => r.name).join(',')}>
 Exclude all staff
 </option>
 )}
 </select>
 <select
 value={String(perPage)}
 onChange={(e) => updateParams({ perPage: e.target.value === '20' ? undefined : e.target.value, page: '1' })}
 className="px-3 py-2.5 text-[14px] bg-white/[0.04] border border-white/[0.08] rounded-lg focus:ring-2 focus:ring-indigo-500/50 text-white outline-none transition-all"
 >
 <option value="20">20 / page</option>
 <option value="50">50 / page</option>
 <option value="100">100 / page</option>
 </select>
 <button
 onClick={() => setShowAdvancedFilters(!showAdvancedFilters)}
 className={`px-3 py-2.5 text-[14px] font-medium rounded-lg border transition-all ${
 showAdvancedFilters || hasActiveFilters
 ? 'bg-indigo-500/15 border-indigo-500/25 text-indigo-300'
 : 'bg-white/[0.04] border-white/[0.08] text-slate-400 hover:bg-white/[0.07] hover:text-slate-200'
 }`}
 >
 <div className="flex items-center gap-2">
 <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M10.5 6h9.75M10.5 6a1.5 1.5 0 11-3 0m3 0a1.5 1.5 0 10-3 0M3.75 6H7.5m3 12h9.75m-9.75 0a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m-3.75 0H7.5m9-6h3.75m-3.75 0a1.5 1.5 0 01-3 0m3 0a1.5 1.5 0 00-3 0m-9.75 0h9.75" />
 </svg>
 <span>Filters</span>
 {hasActiveFilters && (
 <span className="w-2 h-2 rounded-full bg-[var(--color-surface-primary)]"></span>
 )}
 </div>
 </button>
 </div>

 {/* Advanced Filters */}
 {showAdvancedFilters && (
 <div className="pt-4 border-t border-white/[0.06] grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
 <div>
 <label className="block text-[13px] font-medium text-[var(--color-text-secondary)] mb-1.5">
 Joined After
 </label>
 <input
 type="date"
 value={joinedAfter}
 onChange={(e) => updateParams({ joinedAfter: e.target.value || undefined, page: '1' })}
 className="w-full px-3 py-2 text-[14px] bg-white/[0.04] border border-white/[0.08] rounded-lg focus:ring-2 focus:ring-indigo-500/50 text-white outline-none transition-all"
 />
 </div>
 <div>
 <label className="block text-[13px] font-medium text-[var(--color-text-secondary)] mb-1.5">
 Joined Before
 </label>
 <input
 type="date"
 value={joinedBefore}
 onChange={(e) => updateParams({ joinedBefore: e.target.value || undefined, page: '1' })}
 className="w-full px-3 py-2 text-[14px] bg-white/[0.04] border border-white/[0.08] rounded-lg focus:ring-2 focus:ring-indigo-500/50 text-white outline-none transition-all"
 />
 </div>
 <div>
 <label className="block text-[13px] font-medium text-[var(--color-text-secondary)] mb-1.5">
 Min Reputation
 </label>
 <input
 type="number"
 value={reputationMin}
 onChange={(e) => updateParams({ reputationMin: e.target.value || undefined, page: '1' })}
 placeholder="0"
 className="w-full px-3 py-2 text-[14px] bg-white/[0.04] border border-white/[0.08] rounded-lg focus:ring-2 focus:ring-indigo-500/50 text-white outline-none transition-all"
 />
 </div>
 <div>
 <label className="block text-[13px] font-medium text-[var(--color-text-secondary)] mb-1.5">
 Max Reputation
 </label>
 <input
 type="number"
 value={reputationMax}
 onChange={(e) => updateParams({ reputationMax: e.target.value || undefined, page: '1' })}
 placeholder="1000000"
 className="w-full px-3 py-2 text-[14px] bg-white/[0.04] border border-white/[0.08] rounded-lg focus:ring-2 focus:ring-indigo-500/50 text-white outline-none transition-all"
 />
 </div>
 </div>
 )}

 {/* Active filters summary */}
 {hasActiveFilters && (
 <div className="flex flex-wrap items-center gap-2 pt-2">
 <span className="text-[13px] text-[var(--color-text-secondary)]">Active filters:</span>
 {joinedAfter && (
 <span className="inline-flex items-center gap-1 px-2 py-1 text-[12px] bg-blue-500/10 text-blue-400 rounded-full">
 Joined after: {joinedAfter}
 <button
 onClick={() => updateParams({ joinedAfter: undefined, page: '1' })}
 className="hover:text-blue-400 hover:text-blue-300"
 >
 <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
 </svg>
 </button>
 </span>
 )}
 {joinedBefore && (
 <span className="inline-flex items-center gap-1 px-2 py-1 text-[12px] bg-blue-500/10 text-blue-400 rounded-full">
 Joined before: {joinedBefore}
 <button
 onClick={() => updateParams({ joinedBefore: undefined, page: '1' })}
 className="hover:text-blue-400 hover:text-blue-300"
 >
 <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
 </svg>
 </button>
 </span>
 )}
 {reputationMin && (
 <span className="inline-flex items-center gap-1 px-2 py-1 text-[12px] bg-blue-500/10 text-blue-400 rounded-full">
 Min rep: {reputationMin}
 <button
 onClick={() => updateParams({ reputationMin: undefined, page: '1' })}
 className="hover:text-blue-400 hover:text-blue-300"
 >
 <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
 </svg>
 </button>
 </span>
 )}
 {reputationMax && (
 <span className="inline-flex items-center gap-1 px-2 py-1 text-[12px] bg-blue-500/10 text-blue-400 rounded-full">
 Max rep: {reputationMax}
 <button
 onClick={() => updateParams({ reputationMax: undefined, page: '1' })}
 className="hover:text-blue-400 hover:text-blue-300"
 >
 <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
 </svg>
 </button>
 </span>
 )}
 {excludeRoles && (
 <span className="inline-flex items-center gap-1 px-2 py-1 text-[12px] bg-blue-500/10 text-blue-400 rounded-full">
 Excluding: {excludeRoles}
 <button
 onClick={() => updateParams({ excludeRoles: undefined, page: '1' })}
 className="hover:text-blue-400 hover:text-blue-300"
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
 excludeRoles: undefined,
 page: '1',
 })}
 className="text-[12px] text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)] hover:text-slate-200"
 >
 Clear all
 </button>
 </div>
 )}
 </div>

 {/* Table */}
 <DataTable
 columns={columns}
 data={users}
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
 <div className="glass-panel rounded-xl flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between px-5 py-3">
 <p className="text-[13px] text-slate-400">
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
 className="px-3 py-1.5 text-[13px] font-medium text-slate-300 bg-white/[0.04] border border-white/[0.08] rounded-lg disabled:opacity-40 disabled:cursor-not-allowed hover:bg-white/[0.08] transition-all"
 >
 Previous
 </button>
 <button
 onClick={() => setPage(page + 1)}
 disabled={page >= data.pagination.totalPages}
 className="px-3 py-1.5 text-[13px] font-medium text-slate-300 bg-white/[0.04] border border-white/[0.08] rounded-lg disabled:opacity-40 disabled:cursor-not-allowed hover:bg-white/[0.08] transition-all"
 >
 Next
 </button>
 </div>
 </div>
 )}

 {/* Floating bulk action bar */}
 {isAdmin && selectedUserIds.size > 0 && (
  <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 flex items-center gap-4 px-5 py-3 rounded-xl bg-[#1e1b2e] border border-indigo-500/30 shadow-lg shadow-black/40">
   <span className="text-sm text-slate-300">
    {selectedUserIds.size} user{selectedUserIds.size !== 1 ? 's' : ''} selected
   </span>
   <button
    onClick={() => setShowResetQuotaConfirm(true)}
    disabled={bulkResetQuotaMutation.isPending}
    className="px-4 py-1.5 text-sm font-medium rounded-lg bg-amber-500 text-white hover:bg-amber-400 transition-colors disabled:opacity-50"
   >
    Reset Quota ({selectedUserIds.size})
   </button>
   {federation && (
    <button
     onClick={() => { setShowTransferModal(true); setSelectedTargetBot(''); setTransferProgress(null); }}
     className="px-4 py-1.5 text-sm font-medium rounded-lg bg-indigo-500 text-white hover:bg-indigo-400 transition-colors"
    >
     Transfer to...
    </button>
   )}
   <button
    onClick={() => setSelectedUserIds(new Set())}
    className="px-3 py-1.5 text-sm text-slate-400 hover:text-slate-200 transition-colors"
   >
    Clear
   </button>
  </div>
 )}

 {/* Bulk reset-quota confirmation modal */}
 {showResetQuotaConfirm && (
  <Modal isOpen onClose={() => setShowResetQuotaConfirm(false)} title="Reset Weekly Quota">
   <div className="space-y-4">
    <p className="text-sm text-[var(--color-text-secondary)]">
     Reset the weekly quota for <strong>{selectedUserIds.size}</strong> selected user{selectedUserIds.size !== 1 ? 's' : ''}? Their weekly counter returns to 0 and a fresh 7-day window starts now.
    </p>
    <div className="flex gap-2 justify-end">
     <Button variant="secondary" onClick={() => setShowResetQuotaConfirm(false)}>Cancel</Button>
     <Button
      variant="primary"
      onClick={() => bulkResetQuotaMutation.mutate(Array.from(selectedUserIds))}
      disabled={bulkResetQuotaMutation.isPending}
     >
      {bulkResetQuotaMutation.isPending ? 'Resetting...' : 'Reset Quota'}
     </Button>
    </div>
   </div>
  </Modal>
 )}

 {/* Bulk transfer modal */}
 {showTransferModal && federation && (
  <Modal isOpen onClose={closeTransferModal} title="Bulk Transfer Users">
   <div className="space-y-4">
    {!transferProgress ? (
     <>
      <p className="text-sm text-[var(--color-text-secondary)]">
       Transfer <strong>{selectedUserIds.size}</strong> user{selectedUserIds.size !== 1 ? 's' : ''} to another bot in the federation.
       Their alias, role, reputation, and profile will be copied.
      </p>
      <div>
       <label className="block text-sm font-medium mb-2">Target Bot</label>
       <select
        className="w-full p-2 rounded border border-[var(--color-border)] bg-[var(--color-bg-primary)] text-[var(--color-text-primary)]"
        value={selectedTargetBot}
        onChange={(e) => setSelectedTargetBot(e.target.value)}
       >
        <option value="">Select a bot...</option>
        {federation.bots
         .filter((b) => b.id !== currentBot?.id)
         .map((bot) => (
          <option key={bot.id} value={bot.id}>
           {bot.name}{bot.telegramBotUsername ? ` (@${bot.telegramBotUsername})` : ''}
          </option>
         ))}
       </select>
      </div>
      <div className="flex gap-2 justify-end">
       <Button variant="secondary" onClick={closeTransferModal}>Cancel</Button>
       <Button
        variant="primary"
        onClick={handleBulkTransfer}
        disabled={!selectedTargetBot}
       >
        Transfer
       </Button>
      </div>
     </>
    ) : (
     <>
      <div className="space-y-3">
       <div className="flex justify-between text-sm">
        <span>Transferring users...</span>
        <span className="tabular-nums">{transferProgress.current} / {transferProgress.total}</span>
       </div>
       <div className="w-full h-2 rounded-full bg-white/10 overflow-hidden">
        <div
         className="h-full rounded-full bg-indigo-500 transition-all duration-200"
         style={{ width: `${(transferProgress.current / transferProgress.total) * 100}%` }}
        />
       </div>
       {transferProgress.errors.length > 0 && (
        <div className="text-sm text-red-400 space-y-1">
         {transferProgress.errors.map((err, i) => (
          <p key={i}>{err}</p>
         ))}
        </div>
       )}
      </div>
      {transferProgress.current === transferProgress.total ? (
       <div className="flex gap-2 justify-end">
        <Button variant="primary" onClick={closeTransferModal}>
         Done{transferProgress.errors.length > 0 ? ` (${transferProgress.errors.length} failed)` : ''}
        </Button>
       </div>
      ) : (
       <div className="flex gap-2 justify-end">
        <Button variant="secondary" onClick={() => { transferAbortRef.current = true; }}>
         Cancel
        </Button>
       </div>
      )}
     </>
    )}
   </div>
  </Modal>
 )}
 </div>
 );
}
