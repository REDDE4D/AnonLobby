// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { useQuery } from '@tanstack/react-query';
import { getCrossBotStats } from '../api/botClient';
import StatCard from '../components/StatCard';
import BarChart from '../components/charts/BarChart';
import { PageHeader } from '../components/ui';

const UsersIcon = () => (
 <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M15 19.128a9.38 9.38 0 002.625.372 9.337 9.337 0 004.121-.952 4.125 4.125 0 00-7.533-2.493M15 19.128v-.003c0-1.113-.285-2.16-.786-3.07M15 19.128v.106A12.318 12.318 0 018.624 21c-2.331 0-4.512-.645-6.374-1.766l-.001-.109a6.375 6.375 0 0111.964-3.07M12 6.375a3.375 3.375 0 11-6.75 0 3.375 3.375 0 016.75 0zm8.25 2.25a2.625 2.625 0 11-5.25 0 2.625 2.625 0 015.25 0z" />
 </svg>
);

const ActiveIcon = () => (
 <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75L11.25 15 15 9.75M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
 </svg>
);

const BannedIcon = () => (
 <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636" />
 </svg>
);

const ConnectedIcon = () => (
 <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M13.19 8.688a4.5 4.5 0 011.242 7.244l-4.5 4.5a4.5 4.5 0 01-6.364-6.364l1.757-1.757m9.86-2.556a4.5 4.5 0 00-1.242-7.244l4.5-4.5a4.5 4.5 0 016.364 6.364l-1.757 1.757" />
 </svg>
);

const STATUS_DOT: Record<string, string> = {
 connected: 'bg-green-500',
 disconnected: 'bg-red-500',
 error: 'bg-yellow-500',
 unknown: 'bg-gray-400',
};

export default function CrossBotStatsPage() {
 const { data, isLoading, error, refetch } = useQuery({
 queryKey: ['cross-bot-stats'],
 queryFn: getCrossBotStats,
 refetchInterval: 60000,
 });

 const chartData = data?.perBot
 ?.filter(b => b.stats)
 .map(b => ({
 name: b.lobbyName || b.botName,
 'Total Users': b.stats!.users.total,
 'Active Users': b.stats!.users.active,
 'Media Today': b.stats!.media.today,
 })) || [];

 return (
 <div className="space-y-8">
 <PageHeader
 title="Network Overview"
 description="Aggregated statistics across all connected bots"
 accentColor="var(--color-section-analytics)"
 actions={
 <button
 onClick={() => refetch()}
 className="px-4 py-2 text-[13px] font-medium text-[var(--color-text-primary)] glass-panel rounded-lg hover:bg-[var(--color-surface-secondary)] transition-colors"
 >
 Refresh
 </button>
 }
 />

 {error && (
 <div className="p-4 bg-red-500/10 text-red-400 text-[14px] rounded-xl">
 Failed to load cross-bot stats. Make sure bots are connected.
 </div>
 )}

 {/* Aggregated Stats */}
 <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
 <StatCard
 title="Total Users"
 value={isLoading ? '...' : data?.totals.totalUsers ?? 0}
 icon={<UsersIcon />}
 color="blue"
 subtitle={`Across ${data?.botsConnected ?? 0} bots`}
 />
 <StatCard
 title="Active Users"
 value={isLoading ? '...' : data?.totals.activeUsers ?? 0}
 icon={<ActiveIcon />}
 color="green"
 />
 <StatCard
 title="Total Banned"
 value={isLoading ? '...' : data?.totals.bannedUsers ?? 0}
 icon={<BannedIcon />}
 color="red"
 />
 <StatCard
 title="Connected Bots"
 value={isLoading ? '...' : `${data?.botsConnected ?? 0}/${data?.botsTotal ?? 0}`}
 icon={<ConnectedIcon />}
 color="purple"
 />
 </div>

 {/* Bot Comparison Chart */}
 {chartData.length > 1 && (
 <div className="glass-panel rounded-2xl overflow-hidden">
 <div className="px-6 py-5 border-b border-[var(--color-border-default)]">
 <h2 className="text-[17px] font-semibold text-[var(--color-text-primary)]">
 Bot Comparison
 </h2>
 </div>
 <div className="p-6">
 <BarChart
 data={chartData}
 xAxisKey="name"
 series={[
 { dataKey: 'Total Users', name: 'Total Users', color: '#3b82f6' },
 { dataKey: 'Active Users', name: 'Active Users', color: '#10b981' },
 { dataKey: 'Media Today', name: 'Media Today', color: '#8b5cf6' },
 ]}
 height={300}
 />
 </div>
 </div>
 )}

 {/* Per-Bot Detailed Table */}
 <div className="glass-panel rounded-2xl overflow-hidden">
 <div className="px-6 py-5 border-b border-[var(--color-border-default)]">
 <h2 className="text-[17px] font-semibold text-[var(--color-text-primary)]">
 Detailed Breakdown
 </h2>
 </div>
 <div className="overflow-x-auto">
 <table className="w-full">
 <thead>
 <tr className="border-b border-[var(--color-border-default)]">
 <th className="px-3 sm:px-6 py-3 text-left text-[12px] font-semibold text-[var(--color-text-secondary)] uppercase tracking-wide">Bot</th>
 <th className="px-3 sm:px-6 py-3 text-right text-[12px] font-semibold text-[var(--color-text-secondary)] uppercase tracking-wide">Status</th>
 <th className="px-3 sm:px-6 py-3 text-right text-[12px] font-semibold text-[var(--color-text-secondary)] uppercase tracking-wide">Users</th>
 <th className="px-3 sm:px-6 py-3 text-right text-[12px] font-semibold text-[var(--color-text-secondary)] uppercase tracking-wide">Active</th>
 <th className="px-3 sm:px-6 py-3 text-right text-[12px] font-semibold text-[var(--color-text-secondary)] uppercase tracking-wide">Banned</th>
 <th className="px-3 sm:px-6 py-3 text-right text-[12px] font-semibold text-[var(--color-text-secondary)] uppercase tracking-wide">Media Today</th>
 <th className="px-3 sm:px-6 py-3 text-right text-[12px] font-semibold text-[var(--color-text-secondary)] uppercase tracking-wide">Media/Week</th>
 </tr>
 </thead>
 <tbody>
 {isLoading ? (
 <tr>
 <td colSpan={7} className="px-3 sm:px-6 py-8 text-center text-[14px] text-[var(--color-text-secondary)]">
 Loading...
 </td>
 </tr>
 ) : data?.perBot.length === 0 ? (
 <tr>
 <td colSpan={7} className="px-3 sm:px-6 py-8 text-center text-[14px] text-[var(--color-text-secondary)]">
 No bots connected
 </td>
 </tr>
 ) : (
 <>
 {data?.perBot.map((bot) => (
 <tr key={bot.botId} className="border-b border-white/[0.04] hover:bg-[var(--color-surface-secondary)] transition-colors">
 <td className="px-3 sm:px-6 py-4">
 <div className="flex items-center gap-2.5">
 <span className={`w-2 h-2 rounded-full ${STATUS_DOT[bot.status] || STATUS_DOT.unknown}`} />
 <span className="text-[14px] font-medium text-[var(--color-text-primary)]">
 {bot.lobbyName || bot.botName}
 </span>
 </div>
 </td>
 <td className="px-3 sm:px-6 py-4 text-right">
 <span className={`text-[12px] font-medium capitalize ${
 bot.status === 'connected' ? 'text-green-400' :
 bot.status === 'error' ? 'text-yellow-400' :
 'text-red-400'
 }`}>
 {bot.status}
 </span>
 </td>
 <td className="px-3 sm:px-6 py-4 text-right text-[14px] text-[var(--color-text-primary)] font-medium">
 {bot.stats?.users.total ?? '-'}
 </td>
 <td className="px-3 sm:px-6 py-4 text-right text-[14px] text-[var(--color-text-secondary)]">
 {bot.stats?.users.active ?? '-'}
 </td>
 <td className="px-3 sm:px-6 py-4 text-right text-[14px] text-[var(--color-text-secondary)]">
 {bot.stats?.users.banned ?? '-'}
 </td>
 <td className="px-3 sm:px-6 py-4 text-right text-[14px] text-[var(--color-text-secondary)]">
 {bot.stats?.media.today ?? '-'}
 </td>
 <td className="px-3 sm:px-6 py-4 text-right text-[14px] text-[var(--color-text-secondary)]">
 {bot.stats?.media.thisWeek ?? '-'}
 </td>
 </tr>
 ))}
 {/* Totals row */}
 {(data?.perBot.length ?? 0) > 1 && (
 <tr className="bg-[var(--color-surface-secondary)] font-semibold">
 <td className="px-3 sm:px-6 py-4 text-[14px] text-[var(--color-text-primary)]">Total</td>
 <td className="px-3 sm:px-6 py-4"></td>
 <td className="px-3 sm:px-6 py-4 text-right text-[14px] text-[var(--color-text-primary)]">{data?.totals.totalUsers}</td>
 <td className="px-3 sm:px-6 py-4 text-right text-[14px] text-[var(--color-text-primary)]">{data?.totals.activeUsers}</td>
 <td className="px-3 sm:px-6 py-4 text-right text-[14px] text-[var(--color-text-primary)]">{data?.totals.bannedUsers}</td>
 <td className="px-3 sm:px-6 py-4 text-right text-[14px] text-[var(--color-text-primary)]">{data?.totals.mediaToday}</td>
 <td className="px-3 sm:px-6 py-4 text-right text-[14px] text-[var(--color-text-primary)]">{data?.totals.mediaThisWeek}</td>
 </tr>
 )}
 </>
 )}
 </tbody>
 </table>
 </div>
 </div>
 </div>
 );
}
