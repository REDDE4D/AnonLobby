// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { getStatsOverview, getApprovals, getFlags, getDailyStats } from '../api/client';
import { useBot } from '../context/BotContext';
import { useSocket } from '../context/SocketContext';
import { PageHeader, Card, Badge, Button } from '../components/ui';
import StatCard from '../components/StatCard';
import AreaChart from '../components/charts/AreaChart';

// Icons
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

const MediaIcon = () => (
 <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M2.25 15.75l5.159-5.159a2.25 2.25 0 013.182 0l5.159 5.159m-1.5-1.5l1.409-1.409a2.25 2.25 0 013.182 0l2.909 2.909m-18 3.75h16.5a1.5 1.5 0 001.5-1.5V6a1.5 1.5 0 00-1.5-1.5H3.75A1.5 1.5 0 002.25 6v12a1.5 1.5 0 001.5 1.5zm10.5-11.25h.008v.008h-.008V8.25zm.375 0a.375.375 0 11-.75 0 .375.375 0 01.75 0z" />
 </svg>
);

const PendingIcon = () => (
 <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 11-18 0 9 9 0 0118 0z" />
 </svg>
);

const FlagIcon = () => (
 <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M3 3v1.5M3 21v-6m0 0l2.77-.693a9 9 0 016.208.682l.108.054a9 9 0 006.086.71l3.114-.732a48.524 48.524 0 01-.005-10.499l-3.11.732a9 9 0 01-6.085-.711l-.108-.054a9 9 0 00-6.208-.682L3 4.5M3 15V4.5" />
 </svg>
);

// Event type colors for timeline
const EVENT_COLORS: Record<string, string> = {
 'approval:created': 'bg-yellow-500',
 'approval:approved': 'bg-green-500',
 'approval:rejected': 'bg-red-500',
 'approval:blocked': 'bg-red-700',
 'flag:created': 'bg-orange-500',
 'flag:resolved': 'bg-blue-500',
 'flag:dismissed': 'bg-[var(--color-surface-secondary)]0',
 'user:banned': 'bg-red-600',
 'user:warned': 'bg-amber-500',
 'user:muted': 'bg-purple-500',
 'user:kicked': 'bg-red-400',
 'user:unbanned': 'bg-green-400',
 'user:created': 'bg-blue-400',
 'settings:changed': 'bg-gray-400',
};

const STATUS_COLORS: Record<string, string> = {
 connected: 'bg-green-500',
 disconnected: 'bg-red-500',
 error: 'bg-yellow-500',
 unknown: 'bg-gray-400',
};

export default function DashboardPage() {
 const { currentBot, bots, isMultiBot } = useBot();
 const { notifications, isConnected } = useSocket();
 const [timeRange, setTimeRange] = useState<'7d' | '30d' | '90d'>('7d');

 const { data: stats, isLoading: statsLoading, dataUpdatedAt } = useQuery({
 queryKey: ['stats-overview', currentBot?.id],
 queryFn: getStatsOverview,
 refetchInterval: 30000,
 enabled: !!currentBot,
 });

 const { data: approvals } = useQuery({
 queryKey: ['approvals', currentBot?.id],
 queryFn: getApprovals,
 enabled: !!currentBot,
 });

 const { data: flags } = useQuery({
 queryKey: ['flags', currentBot?.id],
 queryFn: () => getFlags('open'),
 enabled: !!currentBot,
 });

 const { data: dailyStats } = useQuery({
 queryKey: ['daily-stats', currentBot?.id, timeRange],
 queryFn: () => getDailyStats(timeRange === '7d' ? 7 : timeRange === '30d' ? 30 : 90),
 enabled: !!currentBot,
 });

 const pendingCount = approvals?.approvals?.length ?? 0;
 const openFlagsCount = flags?.flags?.length ?? 0;

 const lastUpdated = dataUpdatedAt
 ? new Date(dataUpdatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
 : null;

 return (
 <div className="space-y-8">
 {/* Header */}
 <PageHeader
 title="Dashboard"
 description="Overview of your lobby's activity and status"
 accentColor="var(--color-section-overview)"
 actions={
 <>
 {isConnected && (
 <Badge variant="success" dot>Live</Badge>
 )}
 {lastUpdated && (
 <span className="text-[12px]" style={{ color: 'var(--color-text-tertiary)' }}>
 Updated {lastUpdated}
 </span>
 )}
 </>
 }
 />

 {/* Stats Grid - 5 cards */}
 <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-4">
 <StatCard
 title="Total Users"
 value={statsLoading ? '...' : stats?.users.total ?? 0}
 icon={<UsersIcon />}
 color="blue"
 />
 <StatCard
 title="Active Users"
 value={statsLoading ? '...' : stats?.users.active ?? 0}
 icon={<ActiveIcon />}
 color="green"
 />
 <StatCard
 title="Banned"
 value={statsLoading ? '...' : stats?.users.banned ?? 0}
 icon={<BannedIcon />}
 color="red"
 />
 <StatCard
 title="Media Today"
 value={statsLoading ? '...' : stats?.media.today ?? 0}
 icon={<MediaIcon />}
 subtitle={`${stats?.media.thisWeek ?? 0} this week`}
 color="purple"
 />
 <StatCard
 title="Pending"
 value={pendingCount}
 icon={<PendingIcon />}
 color="orange"
 />
 </div>

 {/* Chart + Live Activity — 2:1 grid */}
 <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
 {/* Activity Chart — 2fr */}
 <Card padding="none" className="overflow-hidden lg:col-span-2">
 <div className="px-6 py-4 border-b border-white/[0.06] flex items-center justify-between">
 <h2 className="text-[15px] font-semibold text-white">
 Activity
 </h2>
 <div className="flex rounded-lg p-0.5 bg-white/[0.04] border border-white/[0.06]">
 {(['7d', '30d', '90d'] as const).map((r) => (
 <button
 key={r}
 onClick={() => setTimeRange(r)}
 className={`px-3 py-1 text-[12px] font-medium rounded-md transition-all ${
 timeRange === r
 ? 'bg-indigo-500/20 border border-indigo-500/30 text-indigo-300'
 : 'text-slate-400 hover:text-slate-200'
 }`}
 >
 {r}
 </button>
 ))}
 </div>
 </div>
 <div className="p-6">
 <AreaChart
 data={dailyStats?.daily?.map(d => ({
 date: d.date,
 Messages: d.messages,
 Media: d.media,
 'New Users': d.newUsers,
 })) || []}
 xAxisKey="date"
 series={[
 { dataKey: 'Messages', name: 'Messages', color: '#6366f1' },
 { dataKey: 'Media', name: 'Media', color: '#8b5cf6' },
 { dataKey: 'New Users', name: 'New Users', color: '#10b981' },
 ]}
 height={260}
 xAxisFormatter={(v) => {
 const d = new Date(v);
 return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
 }}
 />
 </div>
 </Card>

 {/* Live Activity Feed — 1fr */}
 <Card padding="none" className="overflow-hidden flex flex-col">
 <div className="px-5 py-4 border-b border-white/[0.06] flex items-center justify-between flex-shrink-0">
 <div className="flex items-center gap-2">
 <span className={`w-2 h-2 rounded-full ${isConnected ? 'bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.6)]' : 'bg-slate-500'}`} />
 <h2 className="text-[15px] font-semibold text-white">Live Activity</h2>
 </div>
 <Link
 to="/notifications"
 className="text-[12px] font-medium text-indigo-400 hover:text-indigo-300 transition-colors"
 >
 All
 </Link>
 </div>
 <div className="flex-1 overflow-y-auto p-3">
 {notifications.length === 0 ? (
 <div className="flex flex-col items-center justify-center h-full py-8 gap-2">
 <div className="w-10 h-10 rounded-full bg-white/[0.04] flex items-center justify-center">
 <svg className="w-5 h-5 text-slate-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M14.857 17.082a23.848 23.848 0 005.454-1.31A8.967 8.967 0 0118 9.75v-.7V9A6 6 0 006 9v.75a8.967 8.967 0 01-2.312 6.022c1.733.64 3.56 1.085 5.455 1.31m5.714 0a24.255 24.255 0 01-5.714 0m5.714 0a3 3 0 11-5.714 0" />
 </svg>
 </div>
 <p className="text-[12px] text-slate-500">No events yet</p>
 </div>
 ) : (
 <div className="space-y-0.5">
 {notifications.slice(0, 12).map((notification) => (
 <div
 key={notification.id}
 className="flex items-start gap-2.5 px-3 py-2.5 rounded-lg hover:bg-white/[0.03] transition-colors group"
 >
 <span className={`mt-1.5 w-1.5 h-1.5 rounded-full shrink-0 ${EVENT_COLORS[notification.type] || 'bg-slate-500'}`} />
 <div className="min-w-0 flex-1">
 <p className="text-[12px] font-medium text-white leading-tight truncate">
 {notification.title}
 </p>
 <p className="text-[11px] text-slate-500 truncate mt-0.5">
 {notification.message}
 </p>
 </div>
 <span className="text-[10px] text-slate-600 shrink-0 mt-0.5 group-hover:text-slate-500 transition-colors">
 {new Date(notification.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
 </span>
 </div>
 ))}
 </div>
 )}
 </div>
 </Card>
 </div>

 {/* Per-Bot Overview (only when multi-bot) */}
 {isMultiBot && (
 <div>
 <h2 className="text-[13px] font-semibold text-[var(--color-text-secondary)] uppercase tracking-wide mb-4">
 Connected Bots
 </h2>
 <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
 {bots.map((bot) => (
 <Card key={bot.id} padding="md">
 <div className="flex items-center justify-between mb-3">
 <div className="flex items-center gap-2.5">
 <span className={`w-2.5 h-2.5 rounded-full ${STATUS_COLORS[bot.status] || STATUS_COLORS.unknown}`} />
 <span className="text-[15px] font-semibold" style={{ color: 'var(--color-text-primary)' }}>
 {bot.lobbyName || bot.name}
 </span>
 </div>
 {bot.version && (
 <Badge variant="neutral" size="sm">v{bot.version}</Badge>
 )}
 </div>
 <div className="flex items-center gap-4 text-[13px]" style={{ color: 'var(--color-text-secondary)' }}>
 <span className="capitalize">{bot.status}</span>
 {bot.telegramBotUsername && (
 <span className="truncate">@{bot.telegramBotUsername}</span>
 )}
 </div>
 {bot.lastHealthCheck && (
 <p className="mt-2 text-[11px]" style={{ color: 'var(--color-text-tertiary)' }}>
 Last check: {new Date(bot.lastHealthCheck).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
 </p>
 )}
 </Card>
 ))}
 </div>
 </div>
 )}

 {/* Bottom row: Quick Actions + Alert Cards */}
 <div className="space-y-4">
 <h2 className="text-[11px] font-semibold text-slate-500 uppercase tracking-widest">
 Quick Actions
 </h2>
 <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
 {[
 { to: '/users', label: 'Users', color: 'indigo', iconPath: 'M19 7.5v3m0 0v3m0-3h3m-3 0h-3m-2.25-4.125a3.375 3.375 0 11-6.75 0 3.375 3.375 0 016.75 0zM4 19.235v-.11a6.375 6.375 0 0112.75 0v.109A12.318 12.318 0 0110.374 21c-2.331 0-4.512-.645-6.374-1.766z' },
 { to: '/moderation', label: 'Moderation', color: 'violet', iconPath: 'M9 12.75L11.25 15 15 9.75m-3-7.036A11.959 11.959 0 013.598 6 11.99 11.99 0 003 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285z' },
 { to: '/stats', label: 'Statistics', color: 'emerald', iconPath: 'M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 013 19.875v-6.75zM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V8.625zM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 01-1.125-1.125V4.125z' },
 { to: '/settings', label: 'Settings', color: 'slate', iconPath: 'M9.594 3.94c.09-.542.56-.94 1.11-.94h2.593c.55 0 1.02.398 1.11.94l.213 1.281c.063.374.313.686.645.87.074.04.147.083.22.127.324.196.72.257 1.075.124l1.217-.456a1.125 1.125 0 011.37.49l1.296 2.247a1.125 1.125 0 01-.26 1.431l-1.003.827c-.293.24-.438.613-.431.992a6.759 6.759 0 010 .255c-.007.378.138.75.43.99l1.005.828c.424.35.534.954.26 1.43l-1.298 2.247a1.125 1.125 0 01-1.369.491l-1.217-.456c-.355-.133-.75-.072-1.076.124a6.57 6.57 0 01-.22.128c-.331.183-.581.495-.644.869l-.213 1.28c-.09.543-.56.941-1.11.941h-2.594c-.55 0-1.02-.398-1.11-.94l-.213-1.281c-.062-.374-.312-.686-.644-.87a6.52 6.52 0 01-.22-.127c-.325-.196-.72-.257-1.076-.124l-1.217.456a1.125 1.125 0 01-1.369-.49l-1.297-2.247a1.125 1.125 0 01.26-1.431l1.004-.827c.292-.24.437-.613.43-.992a6.932 6.932 0 010-.255c.007-.378-.138-.75-.43-.99l-1.004-.828a1.125 1.125 0 01-.26-1.43l1.297-2.247a1.125 1.125 0 011.37-.491l1.216.456c.356.133.751.072 1.076-.124.072-.044.146-.087.22-.128.332-.183.582-.495.644-.869l.214-1.281z M15 12a3 3 0 11-6 0 3 3 0 016 0z' },
 ].map(({ to, label, color, iconPath }) => (
 <Link
 key={to}
 to={to}
 className={`group glass-panel rounded-xl p-4 hover:-translate-y-0.5 hover:shadow-[0_8px_24px_rgba(0,0,0,0.2)] transition-all duration-200`}
 >
 <div className={`w-8 h-8 rounded-lg bg-${color}-500/10 border border-${color}-500/20 flex items-center justify-center mb-3 group-hover:scale-110 transition-transform`}>
 <svg className={`w-4 h-4 text-${color}-400`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d={iconPath} />
 </svg>
 </div>
 <p className="text-[13px] font-medium text-white">{label}</p>
 </Link>
 ))}
 </div>

 {/* Pending Approvals + Open Flags alert row */}
 {(pendingCount > 0 || openFlagsCount > 0) && (
 <div className="flex flex-col sm:flex-row gap-3">
 {pendingCount > 0 && (
 <Card padding="none" className="overflow-hidden flex-1">
 <div className="px-4 py-3 flex items-center justify-between">
 <div className="flex items-center gap-3">
 <div className="p-1.5 bg-orange-500/10 rounded-lg border border-orange-500/20">
 <PendingIcon />
 </div>
 <div>
 <p className="text-[13px] font-semibold text-white">
 {pendingCount} Pending Approval{pendingCount !== 1 ? 's' : ''}
 </p>
 <p className="text-[11px] text-slate-500">Users waiting for review</p>
 </div>
 </div>
 <Link to="/moderation">
 <Button variant="warning" size="sm">Review</Button>
 </Link>
 </div>
 </Card>
 )}

 {openFlagsCount > 0 && (
 <Card padding="none" className="overflow-hidden flex-1">
 <div className="px-4 py-3 flex items-center justify-between">
 <div className="flex items-center gap-3">
 <div className="p-1.5 bg-red-500/10 rounded-lg border border-red-500/20">
 <FlagIcon />
 </div>
 <div>
 <p className="text-[13px] font-semibold text-white">
 {openFlagsCount} Open Flag{openFlagsCount !== 1 ? 's' : ''}
 </p>
 <p className="text-[11px] text-slate-500">Reports needing attention</p>
 </div>
 </div>
 <Link to="/moderation">
 <Button variant="danger" size="sm">Review</Button>
 </Link>
 </div>
 </Card>
 )}
 </div>
 )}
 </div>
 </div>
 );
}
