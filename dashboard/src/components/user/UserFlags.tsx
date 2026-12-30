// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getUserFlags } from '../../api/client';

interface UserFlagsProps {
 userId: number;
}

export default function UserFlags({ userId }: UserFlagsProps) {
 const [tab, setTab] = useState<'against' | 'created'>('against');

 const { data, isLoading } = useQuery({
 queryKey: ['user-flags', userId],
 queryFn: () => getUserFlags(userId),
 });

 if (isLoading) {
 return (
 <div className="glass-panel rounded-2xl p-6">
 <h2 className="text-[17px] font-semibold mb-5 text-[var(--color-text-primary)]">Flags</h2>
 <div className="animate-pulse space-y-3">
 <div className="h-4 bg-[var(--color-surface-tertiary)] rounded w-1/2" />
 <div className="h-4 bg-[var(--color-surface-tertiary)] rounded w-2/3" />
 </div>
 </div>
 );
 }

 const flagsAgainst = data?.flagsAgainst || [];
 const flagsCreated = data?.flagsCreated || [];
 const currentFlags = tab === 'against' ? flagsAgainst : flagsCreated;

 const statusColors: Record<string, string> = {
 open: 'bg-red-500/15 text-red-400',
 resolved: 'bg-green-500/15 text-green-400',
 dismissed: 'bg-[var(--color-surface-tertiary)]  text-[var(--color-text-primary)] text-slate-500',
 };

 return (
 <div className="glass-panel rounded-2xl p-6">
 <h2 className="text-[17px] font-semibold mb-4 text-[var(--color-text-primary)]">Flags</h2>

 {/* Tab switcher */}
 <div className="flex gap-1 p-1 bg-[var(--color-surface-tertiary)] rounded-xl mb-4">
 <button
 onClick={() => setTab('against')}
 className={`flex-1 px-3 py-2 text-[13px] font-medium rounded-lg transition-all ${
 tab === 'against'
 ? 'bg-[var(--color-surface-tertiary)] text-[var(--color-text-primary)] shadow-[var(--shadow-sm)]'
 : 'text-[var(--color-text-secondary)]'
 }`}
 >
 Against ({flagsAgainst.length})
 </button>
 <button
 onClick={() => setTab('created')}
 className={`flex-1 px-3 py-2 text-[13px] font-medium rounded-lg transition-all ${
 tab === 'created'
 ? 'bg-[var(--color-surface-tertiary)] text-[var(--color-text-primary)] shadow-[var(--shadow-sm)]'
 : 'text-[var(--color-text-secondary)]'
 }`}
 >
 Created ({flagsCreated.length})
 </button>
 </div>

 {currentFlags.length === 0 ? (
 <p className="text-[13px] text-[var(--color-text-tertiary)] italic py-2">
 {tab === 'against' ? 'No flags against this user' : 'No flags created by this user'}
 </p>
 ) : (
 <div className="space-y-2 max-h-64 overflow-y-auto">
 {currentFlags.map((flag) => (
 <div key={flag.id} className="p-3 bg-white/[0.02] rounded-xl">
 <div className="flex items-center gap-2 mb-1">
 <span className={`px-2 py-0.5 text-[11px] font-medium rounded-md ${statusColors[flag.status] || statusColors.open}`}>
 {flag.status}
 </span>
 <span className="text-[11px] text-[var(--color-text-tertiary)]">
 #{flag.id}
 </span>
 <span className="text-[11px] text-[var(--color-text-tertiary)]">
 {new Date(flag.createdAt).toLocaleDateString()}
 </span>
 </div>
 {flag.reason && (
 <p className="text-[13px] text-[var(--color-text-primary)]">{flag.reason}</p>
 )}
 {tab === 'against' && flag.reporterAlias && (
 <p className="text-[12px] text-[var(--color-text-tertiary)] mt-1">
 By: {flag.reporterAlias}
 </p>
 )}
 {tab === 'created' && flag.flaggedAlias && (
 <p className="text-[12px] text-[var(--color-text-tertiary)] mt-1">
 Against: {flag.flaggedAlias}
 </p>
 )}
 </div>
 ))}
 </div>
 )}
 </div>
 );
}
