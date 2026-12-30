// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import type { User } from '../../types';

interface UserStatisticsProps {
 user: User;
}

export default function UserStatistics({ user }: UserStatisticsProps) {
 if (!user.stats) return null;

 const mediaByType = user.stats.mediaByType || {};
 const mediaTypes = Object.entries(mediaByType).filter(([, count]) => count > 0);

 return (
 <div className="glass-panel rounded-2xl p-6">
 <h2 className="text-[17px] font-semibold mb-5 text-[var(--color-text-primary)]">Statistics</h2>
 <dl className="grid grid-cols-2 md:grid-cols-4 gap-5">
 <div className="bg-white/[0.02] rounded-xl p-4">
 <dt className="text-[13px] text-[var(--color-text-secondary)] mb-1">Total Messages</dt>
 <dd className="text-[24px] font-semibold tracking-tight text-[var(--color-text-primary)]">{user.stats.totalMessages}</dd>
 </div>
 <div className="bg-white/[0.02] rounded-xl p-4">
 <dt className="text-[13px] text-[var(--color-text-secondary)] mb-1">Total Media</dt>
 <dd className="text-[24px] font-semibold tracking-tight text-[var(--color-text-primary)]">{user.stats.totalMedia}</dd>
 </div>
 <div className="bg-white/[0.02] rounded-xl p-4">
 <dt className="text-[13px] text-[var(--color-text-secondary)] mb-1">Reputation</dt>
 <dd className="text-[24px] font-semibold tracking-tight text-[var(--color-text-primary)]">{user.reputation}</dd>
 </div>
 <div className="bg-orange-500/10 rounded-xl p-4">
 <dt className="text-[13px] text-[var(--color-text-secondary)] mb-1">Warnings</dt>
 <dd className="text-[24px] font-semibold tracking-tight text-orange-600">
 {user.stats.warningsCount}
 </dd>
 </div>
 </dl>

 {/* Media Breakdown */}
 {mediaTypes.length > 0 && (
 <div className="mt-5 pt-5 border-t border-white/[0.06]">
 <h3 className="text-[13px] font-semibold text-[var(--color-text-secondary)] uppercase tracking-wider mb-3">Media Breakdown</h3>
 <div className="flex flex-wrap gap-2">
 {mediaTypes.map(([type, count]) => (
 <div key={type} className="flex items-center gap-2 px-3 py-2 bg-[var(--color-surface-secondary)] rounded-lg">
 <span className="text-[13px] text-[var(--color-text-secondary)] capitalize">{type}</span>
 <span className="text-[14px] font-semibold text-[var(--color-text-primary)]">{count}</span>
 </div>
 ))}
 </div>
 </div>
 )}
 </div>
 );
}
