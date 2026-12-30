// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import type { User } from '../../types';

interface ActivityEngagementProps {
 user: User;
}

function StatItem({ label, value, icon }: { label: string; value: number | string; icon: string }) {
 return (
 <div className="p-3 bg-white/[0.02] rounded-xl">
 <div className="flex items-center gap-2 mb-1">
 <span className="text-base">{icon}</span>
 <p className="text-[12px] font-medium text-[var(--color-text-secondary)]">{label}</p>
 </div>
 <p className="text-[18px] font-semibold tabular-nums text-[var(--color-text-primary)]">{value}</p>
 </div>
 );
}

export default function ActivityEngagement({ user }: ActivityEngagementProps) {
 const stats = user.extendedStats;
 const totalMessages = user.stats?.totalMessages || 0;

 // Calculate avg messages per day
 let avgPerDay = '0';
 if (user.joinedAt) {
 const daysSinceJoined = Math.max(
 1,
 Math.floor((Date.now() - new Date(user.joinedAt).getTime()) / (1000 * 60 * 60 * 24))
 );
 avgPerDay = (totalMessages / daysSinceJoined).toFixed(1);
 }

 // Days since last media
 let daysSinceLastMedia: string = 'N/A';
 if (user.lastMediaAt) {
 const days = Math.floor((Date.now() - new Date(user.lastMediaAt).getTime()) / (1000 * 60 * 60 * 24));
 daysSinceLastMedia = days === 0 ? 'Today' : days === 1 ? '1 day' : `${days} days`;
 }

 return (
 <div className="glass-panel rounded-2xl p-6">
 <h2 className="text-[17px] font-semibold mb-5 text-[var(--color-text-primary)]">Activity & Engagement</h2>

 <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
 <StatItem icon="📊" label="Avg/Day" value={avgPerDay} />
 <StatItem icon="📸" label="Last Media" value={daysSinceLastMedia} />
 <StatItem icon="📋" label="Polls Created" value={stats?.pollsCreated ?? 0} />
 <StatItem icon="🗳️" label="Votes Cast" value={stats?.pollVotesCast ?? 0} />
 <StatItem icon="😊" label="Reactions Given" value={stats?.reactionsGiven ?? 0} />
 <StatItem icon="📌" label="Pinned Messages" value={stats?.pinnedMessagesCount ?? 0} />
 <StatItem icon="📦" label="Archive Purchases" value={stats?.archivePurchases ?? 0} />
 <StatItem icon="⚠️" label="Total Kicks" value={stats?.kicksCount ?? 0} />
 <StatItem icon="🚫" label="Total Bans" value={stats?.bansCount ?? 0} />
 <StatItem icon="🔇" label="Total Mutes" value={stats?.mutesCount ?? 0} />
 </div>
 </div>
 );
}
