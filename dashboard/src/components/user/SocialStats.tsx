// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import type { ExtendedStats } from '../../types';

interface SocialStatsProps {
 extendedStats?: ExtendedStats;
}

function RatioBar({ given, received, label }: { given: number; received: number; label: string }) {
 const total = given + received;
 const givenPct = total > 0 ? (given / total) * 100 : 50;

 return (
 <div>
 <div className="flex items-center justify-between mb-1.5">
 <span className="text-[12px] font-medium text-[var(--color-text-secondary)]">{label}</span>
 <span className="text-[12px] tabular-nums text-[var(--color-text-tertiary)]">
 {given} given / {received} received
 </span>
 </div>
 <div className="flex h-2.5 rounded-full overflow-hidden bg-[var(--color-surface-tertiary)] ">
 <div
 className="bg-blue-500 bg-blue-400 transition-all duration-500"
 style={{ width: `${givenPct}%` }}
 />
 <div
 className="bg-purple-500 bg-purple-400 transition-all duration-500"
 style={{ width: `${100 - givenPct}%` }}
 />
 </div>
 <div className="flex justify-between mt-1">
 <span className="text-[11px] text-blue-400">Given</span>
 <span className="text-[11px] text-purple-400">Received</span>
 </div>
 </div>
 );
}

export default function SocialStats({ extendedStats }: SocialStatsProps) {
 if (!extendedStats) return null;

 return (
 <div className="glass-panel rounded-2xl p-6">
 <h2 className="text-[17px] font-semibold mb-5 text-[var(--color-text-primary)]">Social</h2>

 {/* Followers / Following */}
 <div className="flex gap-6 mb-6">
 <div>
 <p className="text-2xl font-bold tabular-nums text-[var(--color-text-primary)]">
 {extendedStats.followersCount}
 </p>
 <p className="text-[12px] text-[var(--color-text-secondary)]">Followers</p>
 </div>
 <div>
 <p className="text-2xl font-bold tabular-nums text-[var(--color-text-primary)]">
 {extendedStats.followingCount}
 </p>
 <p className="text-[12px] text-[var(--color-text-secondary)]">Following</p>
 </div>
 </div>

 {/* Likes Ratio */}
 <div className="space-y-5">
 <RatioBar
 given={extendedStats.likesGiven}
 received={extendedStats.likesReceived}
 label="Likes"
 />
 <RatioBar
 given={extendedStats.dislikesGiven}
 received={extendedStats.dislikesReceived}
 label="Dislikes"
 />
 </div>
 </div>
 );
}
