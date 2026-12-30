// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { useQuery } from '@tanstack/react-query';
import { getUserBlocks } from '../../api/client';

interface BlockListProps {
 userId: number;
}

export default function BlockList({ userId }: BlockListProps) {
 const { data, isLoading } = useQuery({
 queryKey: ['user-blocks', userId],
 queryFn: () => getUserBlocks(userId),
 });

 if (isLoading) {
 return (
 <div className="glass-panel rounded-2xl p-6">
 <h2 className="text-[17px] font-semibold mb-5 text-[var(--color-text-primary)]">Block Relationships</h2>
 <div className="animate-pulse space-y-3">
 <div className="h-4 bg-[var(--color-surface-tertiary)] rounded w-1/2" />
 <div className="h-4 bg-[var(--color-surface-tertiary)] rounded w-1/3" />
 </div>
 </div>
 );
 }

 const blocking = data?.blocking || [];
 const blockedBy = data?.blockedBy || [];

 return (
 <div className="glass-panel rounded-2xl p-6">
 <h2 className="text-[17px] font-semibold mb-5 text-[var(--color-text-primary)]">Block Relationships</h2>

 <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
 {/* Users this person blocks */}
 <div>
 <h3 className="text-[13px] font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider mb-3">
 Blocking ({blocking.length})
 </h3>
 {blocking.length === 0 ? (
 <p className="text-[13px] text-[var(--color-text-tertiary)] italic">Not blocking anyone</p>
 ) : (
 <div className="space-y-1.5 max-h-48 overflow-y-auto">
 {blocking.map((user) => (
 <div key={user.userId} className="flex items-center gap-2 px-3 py-2 bg-[var(--color-surface-secondary)] rounded-lg">
 <div className="w-6 h-6 rounded-full bg-red-500/15 flex items-center justify-center text-[10px] font-bold text-red-400">
 {user.alias?.[0]?.toUpperCase() || '?'}
 </div>
 <span className="text-[13px] text-[var(--color-text-primary)] font-medium truncate">
 {user.alias}
 </span>
 </div>
 ))}
 </div>
 )}
 </div>

 {/* Users who block this person */}
 <div>
 <h3 className="text-[13px] font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider mb-3">
 Blocked By ({blockedBy.length})
 </h3>
 {blockedBy.length === 0 ? (
 <p className="text-[13px] text-[var(--color-text-tertiary)] italic">Not blocked by anyone</p>
 ) : (
 <div className="space-y-1.5 max-h-48 overflow-y-auto">
 {blockedBy.map((user) => (
 <div key={user.userId} className="flex items-center gap-2 px-3 py-2 bg-[var(--color-surface-secondary)] rounded-lg">
 <div className="w-6 h-6 rounded-full bg-orange-500/15 flex items-center justify-center text-[10px] font-bold text-orange-400">
 {user.alias?.[0]?.toUpperCase() || '?'}
 </div>
 <span className="text-[13px] text-[var(--color-text-primary)] font-medium truncate">
 {user.alias}
 </span>
 </div>
 ))}
 </div>
 )}
 </div>
 </div>
 </div>
 );
}
