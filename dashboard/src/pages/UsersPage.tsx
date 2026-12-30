// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { useState, useEffect, useRef } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useAuth } from '../context/AuthContext';
import { searchAllUsers } from '../api/client';
import { getRoles } from '../api/roleClient';
import type { GlobalSearchResult } from '../api/client';
import type { Role } from '../types';
import { PageHeader, Card, Badge, EmptyState } from '../components/ui';
import ActiveUsersTab from './users/ActiveUsersTab';
import InactiveUsersTab from './users/InactiveUsersTab';
import ArchivedUsersTab from './users/ArchivedUsersTab';
import CheckBlockedTab from './users/CheckBlockedTab';

type TabId = 'all' | 'inactive' | 'archived' | 'blocked';

interface TabDef {
 id: TabId;
 label: string;
 adminOnly: boolean;
}

const tabs: TabDef[] = [
 { id: 'all', label: 'All Users', adminOnly: false },
 { id: 'inactive', label: 'Inactive', adminOnly: true },
 { id: 'archived', label: 'Archived', adminOnly: true },
 { id: 'blocked', label: 'Blocked Check', adminOnly: true },
];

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

export default function UsersPage() {
 const { isAdmin } = useAuth();
 const navigate = useNavigate();
 const [searchParams, setSearchParams] = useSearchParams();
 const activeTab = (searchParams.get('tab') as TabId) || 'all';

 const [globalSearch, setGlobalSearch] = useState('');
 const [debouncedSearch, setDebouncedSearch] = useState('');
 const inputRef = useRef<HTMLInputElement>(null);

 const visibleTabs = tabs.filter((tab) => !tab.adminOnly || isAdmin);

 const setTab = (tabId: TabId) => {
 const newParams = new URLSearchParams();
 newParams.set('tab', tabId);
 setSearchParams(newParams);
 };

 // Debounce search input
 useEffect(() => {
 const timer = setTimeout(() => {
 setDebouncedSearch(globalSearch.trim());
 }, 300);
 return () => clearTimeout(timer);
 }, [globalSearch]);

 // Roles query for displaying role names
 const { data: rolesData } = useQuery({
 queryKey: ['roles'],
 queryFn: getRoles,
 });

 const allRoles: Role[] = rolesData?.roles || [];
 const rolesByName = new Map(allRoles.map((r) => [r.name, r]));

 // Global search query - only runs when there's a search term and user is admin
 const { data: searchResults, isLoading: isSearching } = useQuery({
 queryKey: ['global-user-search', debouncedSearch],
 queryFn: () => searchAllUsers(debouncedSearch, 20),
 enabled: isAdmin && debouncedSearch.length >= 2,
 });

 const isGlobalSearchActive = isAdmin && debouncedSearch.length >= 2;
 const totalResults = searchResults
 ? searchResults.active.length + searchResults.archived.length
 : 0;

 return (
 <div className="space-y-6">
 {/* Header */}
 <PageHeader
 title="Users"
 description="Manage lobby members, inactive users, and archived accounts"
 accentColor="var(--color-section-users)"
 />

 {/* Global Search Bar (admin only) */}
 {isAdmin && (
 <Card padding="sm">
 <div className="relative">
 <svg
 className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5"
 style={{ color: 'var(--color-text-tertiary)' }}
 fill="none"
 viewBox="0 0 24 24"
 stroke="currentColor"
 strokeWidth={1.5}
 >
 <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
 </svg>
 <input
 ref={inputRef}
 type="text"
 placeholder="Search all users (active &amp; archived) by alias, username, name, or Telegram ID..."
 value={globalSearch}
 onChange={(e) => setGlobalSearch(e.target.value)}
 className="w-full pl-12 pr-10 py-3 text-[15px] border-0 rounded-xl focus:ring-2 focus:ring-[var(--color-accent-blue)] focus:outline-none text-[var(--color-text-primary)] placeholder-[var(--color-text-tertiary)]"
 style={{ backgroundColor: 'var(--color-surface-tertiary)' }}
 />
 {globalSearch && (
 <button
 onClick={() => {
 setGlobalSearch('');
 inputRef.current?.focus();
 }}
 className="absolute right-3 top-1/2 -translate-y-1/2 p-1 hover:opacity-70 transition-opacity"
 style={{ color: 'var(--color-text-tertiary)' }}
 >
 <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M6 18L18 6M6 6l12 12" />
 </svg>
 </button>
 )}
 </div>
 </Card>
 )}

 {/* Global Search Results (replaces tabs when active) */}
 {isGlobalSearchActive ? (
 <GlobalSearchResults
 results={searchResults}
 isLoading={isSearching}
 searchTerm={debouncedSearch}
 totalResults={totalResults}
 rolesByName={rolesByName}
 onNavigateToUser={(id) => navigate(`/users/${id}`)}
 onNavigateToArchivedUser={(archiveId) => navigate(`/users/archived/${archiveId}`)}
 />
 ) : (
 <>
 {/* Tab Bar */}
 <div className="flex gap-1.5 overflow-x-auto scrollbar-hide">
 {visibleTabs.map((tab) => (
 <button
 key={tab.id}
 onClick={() => setTab(tab.id)}
 className={`flex-shrink-0 px-4 py-2 text-[13px] font-medium rounded-lg border transition-all duration-200 ${
 activeTab === tab.id
 ? 'bg-indigo-500/15 border-indigo-500/25 text-white shadow-[0_0_12px_rgba(99,102,241,0.15)]'
 : 'bg-white/[0.04] border-white/[0.08] text-slate-400 hover:bg-white/[0.07] hover:text-slate-200'
 }`}
 >
 {tab.label}
 </button>
 ))}
 </div>

 {/* Tab Content */}
 {activeTab === 'all' && <ActiveUsersTab />}
 {activeTab === 'inactive' && isAdmin && <InactiveUsersTab />}
 {activeTab === 'archived' && isAdmin && <ArchivedUsersTab />}
 {activeTab === 'blocked' && isAdmin && <CheckBlockedTab />}
 </>
 )}
 </div>
 );
}

// Global search results component
function GlobalSearchResults({
 results,
 isLoading,
 searchTerm,
 totalResults,
 rolesByName,
 onNavigateToUser,
 onNavigateToArchivedUser,
}: {
 results: GlobalSearchResult | undefined;
 isLoading: boolean;
 searchTerm: string;
 totalResults: number;
 rolesByName: Map<string, Role>;
 onNavigateToUser: (id: number) => void;
 onNavigateToArchivedUser: (archiveId: number) => void;
}) {
 if (isLoading) {
 return (
 <Card className="p-12 text-center">
 <div className="w-10 h-10 mx-auto mb-4">
 <div className="w-full h-full rounded-full border-2 border-[var(--color-border-default)] border-t-[var(--color-accent-blue)] animate-spin" />
 </div>
 <p className="text-[15px]" style={{ color: 'var(--color-text-secondary)' }}>Searching...</p>
 </Card>
 );
 }

 if (!results || totalResults === 0) {
 return (
 <Card>
 <EmptyState
 icon={
 <div className="w-16 h-16 rounded-full flex items-center justify-center" style={{ backgroundColor: 'var(--color-surface-tertiary)' }}>
 <svg className="w-8 h-8" style={{ color: 'var(--color-text-tertiary)' }} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z" />
 </svg>
 </div>
 }
 title="No users found"
 description={`No results for "${searchTerm}" across all user lists`}
 />
 </Card>
 );
 }

 return (
 <div className="space-y-6">
 {/* Results summary */}
 <div className="flex items-center gap-2">
 <p className="text-[14px]" style={{ color: 'var(--color-text-secondary)' }}>
 Found <span className="font-medium" style={{ color: 'var(--color-text-primary)' }}>{totalResults}</span> result{totalResults !== 1 ? 's' : ''} for "{searchTerm}"
 </p>
 </div>

 {/* Active users results */}
 {results.active.length > 0 && (
 <div>
 <h3 className="text-[14px] font-semibold uppercase tracking-wider mb-3 flex items-center gap-2" style={{ color: 'var(--color-text-secondary)' }}>
 <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
 Active Users ({results.active.length})
 </h3>
 <Card padding="none" className="overflow-hidden">
 <div className="divide-y divide-[var(--color-border-default)]">
 {results.active.map((user) => (
 <div
 key={`active-${user.id}`}
 onClick={() => onNavigateToUser(user.id)}
 className="flex items-center gap-4 px-6 py-4 cursor-pointer hover:bg-[var(--color-surface-secondary)] transition-colors"
 >
 <div className="w-10 h-10 rounded-full bg-gradient-to-br from-blue-400 to-purple-500 flex items-center justify-center text-white font-medium text-sm flex-shrink-0">
 {(user.alias || '?')[0].toUpperCase()}
 </div>
 <div className="flex-1 min-w-0">
 <div className="flex items-center gap-2">
 <span className="font-medium truncate" style={{ color: 'var(--color-text-primary)' }}>{user.alias}</span>
 {(() => {
 const role = rolesByName.get(user.role);
 const fallbackClass =
 user.role === 'admin'
 ? 'bg-purple-500/10 text-purple-400'
 : user.role === 'mod'
 ? 'bg-blue-500/10 text-blue-400'
 : 'bg-gray-500/10 text-[var(--color-text-secondary)]';
 return (
 <span
 className={`px-2 py-0.5 text-[11px] font-medium rounded-full ${role?.color ? '' : fallbackClass}`}
 style={role?.color ? {
 backgroundColor: `${role.color}1A`,
 color: role.color,
 } : undefined}
 >
 {role?.emoji && `${role.emoji} `}
 {role?.display_tag || role?.name || user.role}
 </span>
 );
 })()}
 {user.isBanned && (
 <Badge variant="danger">Banned</Badge>
 )}
 {user.isWhitelisted && (
 <span className="text-emerald-500" title="Whitelisted">
 <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 20 20">
 <path fillRule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clipRule="evenodd" />
 </svg>
 </span>
 )}
 </div>
 <p className="text-[13px] truncate" style={{ color: 'var(--color-text-secondary)' }}>
 {user.username ? `@${user.username}` : ''}{user.username && user.firstName ? ' · ' : ''}{user.firstName || ''} · ID: {user.telegramId}
 </p>
 </div>
 <div className="text-right flex-shrink-0">
 <p className="text-[14px] font-medium tabular-nums" style={{ color: 'var(--color-text-primary)' }}>{user.reputation.toLocaleString()} rep</p>
 {user.lastActiveAt && (
 <p className="text-[12px]" style={{ color: 'var(--color-text-tertiary)' }}>
 {new Date(user.lastActiveAt).toLocaleDateString()}
 </p>
 )}
 </div>
 <svg className="w-5 h-5 flex-shrink-0" style={{ color: 'var(--color-text-tertiary)' }} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" />
 </svg>
 </div>
 ))}
 </div>
 </Card>
 </div>
 )}

 {/* Archived users results */}
 {results.archived.length > 0 && (
 <div>
 <h3 className="text-[14px] font-semibold uppercase tracking-wider mb-3 flex items-center gap-2" style={{ color: 'var(--color-text-secondary)' }}>
 <span className="w-2 h-2 rounded-full bg-gray-400"></span>
 Archived Users ({results.archived.length})
 </h3>
 <Card padding="none" className="overflow-hidden">
 <div className="divide-y divide-[var(--color-border-default)]">
 {results.archived.map((user) => {
 const reasonLabel = REASON_LABELS[user.deletionReason] || user.deletionReason;
 const reasonColor = {
 quota_weekly: 'bg-orange-500/10 text-orange-400',
 quota_initial: 'bg-yellow-500/10 text-yellow-400',
 incomplete: 'bg-gray-500/10 text-[var(--color-text-secondary)]',
 admin_manual: 'bg-red-500/10 text-red-400',
 account_blocked_bot: 'bg-purple-500/10 text-purple-400',
 account_deactivated: 'bg-blue-500/10 text-blue-400',
 bot_migration: 'bg-teal-500/10 text-teal-400',
 }[user.deletionReason] || 'bg-gray-500/10 text-[var(--color-text-secondary)]';

 return (
 <div
 key={`archived-${user.archiveId}`}
 onClick={() => onNavigateToArchivedUser(user.archiveId)}
 className="flex items-center gap-4 px-6 py-4 cursor-pointer hover:bg-[var(--color-surface-secondary)] transition-colors"
 >
 <div className="w-10 h-10 rounded-full bg-gradient-to-br from-gray-400 to-gray-600 flex items-center justify-center text-white font-medium text-sm flex-shrink-0">
 {user.alias?.[0]?.toUpperCase() || '?'}
 </div>
 <div className="flex-1 min-w-0">
 <div className="flex items-center gap-2">
 <span className="font-medium truncate" style={{ color: 'var(--color-text-primary)' }}>{user.alias || 'No alias'}</span>
 <span className={`px-2 py-0.5 text-[11px] font-medium rounded-full ${reasonColor}`}>
 {reasonLabel}
 </span>
 </div>
 <p className="text-[13px] truncate" style={{ color: 'var(--color-text-secondary)' }}>
 {user.username ? `@${user.username}` : ''}{user.username && user.firstName ? ' · ' : ''}{user.firstName || ''} · ID: {user.telegramId}
 </p>
 </div>
 <div className="text-right flex-shrink-0">
 <p className="text-[14px] font-medium tabular-nums" style={{ color: 'var(--color-text-primary)' }}>{user.reputation.toLocaleString()} rep</p>
 {user.archivedAt && (
 <p className="text-[12px]" style={{ color: 'var(--color-text-tertiary)' }}>
 Archived {new Date(user.archivedAt).toLocaleDateString()}
 </p>
 )}
 </div>
 <svg className="w-5 h-5 flex-shrink-0" style={{ color: 'var(--color-text-tertiary)' }} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" />
 </svg>
 </div>
 );
 })}
 </div>
 </Card>
 </div>
 )}
 </div>
 );
}
