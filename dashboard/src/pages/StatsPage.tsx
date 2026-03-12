import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  getStatsOverview,
  getLeaderboard,
  getMediaStats,
  getRetentionAnalytics,
  getModerationAnalytics,
  getApprovalAnalytics,
  getMessageAnalytics,
  getBlockAnalytics,
} from '../api/client';
import StatCard from '../components/StatCard';
import { LineChart, BarChart, PieChart, AreaChart } from '../components/charts';

type LeaderboardType = 'reputation' | 'daily' | 'weekly' | 'monthly';
type TabType = 'overview' | 'users' | 'messages' | 'moderation' | 'approvals';

// SVG Icons (Heroicons Outline)
const UsersIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-6 h-6">
    <path strokeLinecap="round" strokeLinejoin="round" d="M15 19.128a9.38 9.38 0 0 0 2.625.372 9.337 9.337 0 0 0 4.121-.952 4.125 4.125 0 0 0-7.533-2.493M15 19.128v-.003c0-1.113-.285-2.16-.786-3.07M15 19.128v.106A12.318 12.318 0 0 1 8.624 21c-2.331 0-4.512-.645-6.374-1.766l-.001-.109a6.375 6.375 0 0 1 11.964-3.07M12 6.375a3.375 3.375 0 1 1-6.75 0 3.375 3.375 0 0 1 6.75 0Zm8.25 2.25a2.625 2.625 0 1 1-5.25 0 2.625 2.625 0 0 1 5.25 0Z" />
  </svg>
);

const CheckCircleIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-6 h-6">
    <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75 11.25 15 15 9.75M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />
  </svg>
);

const FilmIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-6 h-6">
    <path strokeLinecap="round" strokeLinejoin="round" d="m15.75 10.5 4.72-4.72a.75.75 0 0 1 1.28.53v11.38a.75.75 0 0 1-1.28.53l-4.72-4.72M4.5 18.75h9a2.25 2.25 0 0 0 2.25-2.25v-9a2.25 2.25 0 0 0-2.25-2.25h-9A2.25 2.25 0 0 0 2.25 7.5v9a2.25 2.25 0 0 0 2.25 2.25Z" />
  </svg>
);

const ChartBarIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-6 h-6">
    <path strokeLinecap="round" strokeLinejoin="round" d="M3 13.125C3 12.504 3.504 12 4.125 12h2.25c.621 0 1.125.504 1.125 1.125v6.75C7.5 20.496 6.996 21 6.375 21h-2.25A1.125 1.125 0 0 1 3 19.875v-6.75ZM9.75 8.625c0-.621.504-1.125 1.125-1.125h2.25c.621 0 1.125.504 1.125 1.125v11.25c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 0 1-1.125-1.125V8.625ZM16.5 4.125c0-.621.504-1.125 1.125-1.125h2.25C20.496 3 21 3.504 21 4.125v15.75c0 .621-.504 1.125-1.125 1.125h-2.25a1.125 1.125 0 0 1-1.125-1.125V4.125Z" />
  </svg>
);

const TrophyIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-5 h-5">
    <path strokeLinecap="round" strokeLinejoin="round" d="M16.5 18.75h-9m9 0a3 3 0 0 1 3 3h-15a3 3 0 0 1 3-3m9 0v-3.375c0-.621-.503-1.125-1.125-1.125h-.871M7.5 18.75v-3.375c0-.621.504-1.125 1.125-1.125h.872m5.007 0H9.497m5.007 0a7.454 7.454 0 0 1-.982-3.172M9.497 14.25a7.454 7.454 0 0 0 .981-3.172M5.25 4.236c-.982.143-1.954.317-2.916.52A6.003 6.003 0 0 0 7.73 9.728M5.25 4.236V4.5c0 2.108.966 3.99 2.48 5.228M5.25 4.236V2.721C7.456 2.41 9.71 2.25 12 2.25c2.291 0 4.545.16 6.75.47v1.516M7.73 9.728a6.726 6.726 0 0 0 2.748 1.35m8.272-6.842V4.5c0 2.108-.966 3.99-2.48 5.228m2.48-5.492a46.32 46.32 0 0 1 2.916.52 6.003 6.003 0 0 1-5.395 4.972m0 0a6.726 6.726 0 0 1-2.749 1.35m0 0a6.772 6.772 0 0 1-2.927 0" />
  </svg>
);

const PhotoIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-5 h-5">
    <path strokeLinecap="round" strokeLinejoin="round" d="m2.25 15.75 5.159-5.159a2.25 2.25 0 0 1 3.182 0l5.159 5.159m-1.5-1.5 1.409-1.409a2.25 2.25 0 0 1 3.182 0l2.909 2.909m-18 3.75h16.5a1.5 1.5 0 0 0 1.5-1.5V6a1.5 1.5 0 0 0-1.5-1.5H3.75A1.5 1.5 0 0 0 2.25 6v12a1.5 1.5 0 0 0 1.5 1.5Zm10.5-11.25h.008v.008h-.008V8.25Zm.375 0a.375.375 0 1 1-.75 0 .375.375 0 0 1 .75 0Z" />
  </svg>
);

const VideoCameraIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-5 h-5">
    <path strokeLinecap="round" strokeLinejoin="round" d="m15.75 10.5 4.72-4.72a.75.75 0 0 1 1.28.53v11.38a.75.75 0 0 1-1.28.53l-4.72-4.72M4.5 18.75h9a2.25 2.25 0 0 0 2.25-2.25v-9a2.25 2.25 0 0 0-2.25-2.25h-9A2.25 2.25 0 0 0 2.25 7.5v9a2.25 2.25 0 0 0 2.25 2.25Z" />
  </svg>
);

const DocumentIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-5 h-5">
    <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 0 0-3.375-3.375h-1.5A1.125 1.125 0 0 1 13.5 7.125v-1.5a3.375 3.375 0 0 0-3.375-3.375H8.25m2.25 0H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 0 0-9-9Z" />
  </svg>
);

const MusicalNoteIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-5 h-5">
    <path strokeLinecap="round" strokeLinejoin="round" d="m9 9 10.5-3m0 6.553v3.75a2.25 2.25 0 0 1-1.632 2.163l-1.32.377a1.803 1.803 0 1 1-.99-3.467l2.31-.66a2.25 2.25 0 0 0 1.632-2.163Zm0 0V4.103A2.25 2.25 0 0 0 17.77 2.1l-5.25 1.5A2.25 2.25 0 0 0 10.5 5.85v5.098M9 19.25a2.25 2.25 0 1 1-4.5 0 2.25 2.25 0 0 1 4.5 0Zm0 0v-9.35" />
  </svg>
);

const MicrophoneIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-5 h-5">
    <path strokeLinecap="round" strokeLinejoin="round" d="M12 18.75a6 6 0 0 0 6-6v-1.5m-6 7.5a6 6 0 0 1-6-6v-1.5m6 7.5v3.75m-3.75 0h7.5M12 15.75a3 3 0 0 1-3-3V4.5a3 3 0 1 1 6 0v8.25a3 3 0 0 1-3 3Z" />
  </svg>
);

const GifIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-5 h-5">
    <path strokeLinecap="round" strokeLinejoin="round" d="M12.75 8.25v7.5m-6-3.75h3m-3 0V15m0-6.75v3m9-3v7.5M3.375 5.25c-.621 0-1.125.504-1.125 1.125v11.25c0 .621.504 1.125 1.125 1.125h17.25c.621 0 1.125-.504 1.125-1.125V6.375c0-.621-.504-1.125-1.125-1.125H3.375Z" />
  </svg>
);

const SparklesIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-5 h-5">
    <path strokeLinecap="round" strokeLinejoin="round" d="M9.813 15.904 9 18.75l-.813-2.846a4.5 4.5 0 0 0-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 0 0 3.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 0 0 3.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 0 0-3.09 3.09ZM18.259 8.715 18 9.75l-.259-1.035a3.375 3.375 0 0 0-2.455-2.456L14.25 6l1.036-.259a3.375 3.375 0 0 0 2.455-2.456L18 2.25l.259 1.035a3.375 3.375 0 0 0 2.456 2.456L21.75 6l-1.035.259a3.375 3.375 0 0 0-2.456 2.456ZM16.894 20.567 16.5 21.75l-.394-1.183a2.25 2.25 0 0 0-1.423-1.423L13.5 18.75l1.183-.394a2.25 2.25 0 0 0 1.423-1.423l.394-1.183.394 1.183a2.25 2.25 0 0 0 1.423 1.423l1.183.394-1.183.394a2.25 2.25 0 0 0-1.423 1.423Z" />
  </svg>
);

const PlayCircleIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-5 h-5">
    <path strokeLinecap="round" strokeLinejoin="round" d="M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />
    <path strokeLinecap="round" strokeLinejoin="round" d="M15.91 11.672a.375.375 0 0 1 0 .656l-5.603 3.113a.375.375 0 0 1-.557-.328V8.887c0-.286.307-.466.557-.327l5.603 3.112Z" />
  </svg>
);

const PaperClipIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-5 h-5">
    <path strokeLinecap="round" strokeLinejoin="round" d="m18.375 12.739-7.693 7.693a4.5 4.5 0 0 1-6.364-6.364l10.94-10.94A3 3 0 1 1 19.5 7.372L8.552 18.32m.009-.01-.01.01m5.699-9.941-7.81 7.81a1.5 1.5 0 0 0 2.112 2.13" />
  </svg>
);

// Gradient colors for avatar backgrounds based on rank position
const avatarGradients = [
  'bg-gradient-to-br from-amber-400 to-orange-500', // 1st place - gold
  'bg-gradient-to-br from-slate-300 to-slate-500',  // 2nd place - silver
  'bg-gradient-to-br from-amber-600 to-amber-800',  // 3rd place - bronze
  'bg-gradient-to-br from-blue-400 to-indigo-500',
  'bg-gradient-to-br from-purple-400 to-pink-500',
  'bg-gradient-to-br from-emerald-400 to-teal-500',
  'bg-gradient-to-br from-rose-400 to-red-500',
  'bg-gradient-to-br from-cyan-400 to-blue-500',
  'bg-gradient-to-br from-violet-400 to-purple-500',
  'bg-gradient-to-br from-fuchsia-400 to-pink-500',
];

const tabs: { id: TabType; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'users', label: 'Users' },
  { id: 'messages', label: 'Messages' },
  { id: 'moderation', label: 'Moderation' },
  { id: 'approvals', label: 'Approvals' },
];

function formatDate(dateStr: string): string {
  const date = new Date(dateStr);
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export default function StatsPage() {
  const [activeTab, setActiveTab] = useState<TabType>('overview');
  const [leaderboardType, setLeaderboardType] = useState<LeaderboardType>('reputation');

  const { data: stats } = useQuery({
    queryKey: ['stats-overview'],
    queryFn: getStatsOverview,
  });

  const { data: leaderboard, isLoading: leaderboardLoading } = useQuery({
    queryKey: ['leaderboard', leaderboardType],
    queryFn: () => getLeaderboard(leaderboardType, 20),
  });

  const { data: mediaStats } = useQuery({
    queryKey: ['media-stats'],
    queryFn: getMediaStats,
  });

  // Analytics queries - only fetch when tab is active
  const { data: retentionData } = useQuery({
    queryKey: ['analytics-retention'],
    queryFn: () => getRetentionAnalytics(30),
    enabled: activeTab === 'users' || activeTab === 'overview',
  });

  const { data: moderationData } = useQuery({
    queryKey: ['analytics-moderation'],
    queryFn: getModerationAnalytics,
    enabled: activeTab === 'moderation' || activeTab === 'overview',
  });

  const { data: approvalData } = useQuery({
    queryKey: ['analytics-approvals'],
    queryFn: () => getApprovalAnalytics(30),
    enabled: activeTab === 'approvals' || activeTab === 'overview',
  });

  const { data: messageData } = useQuery({
    queryKey: ['analytics-messages'],
    queryFn: () => getMessageAnalytics(30),
    enabled: activeTab === 'messages' || activeTab === 'overview',
  });

  const { data: blockData } = useQuery({
    queryKey: ['analytics-blocks'],
    queryFn: getBlockAnalytics,
    enabled: activeTab === 'users',
  });

  const renderOverviewTab = () => (
    <div className="space-y-6">
      {/* Overview Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-5">
        <StatCard
          title="Total Users"
          value={stats?.users.total ?? 0}
          icon={<UsersIcon />}
        />
        <StatCard
          title="Active Users"
          value={stats?.users.active ?? 0}
          icon={<CheckCircleIcon />}
        />
        <StatCard
          title="Media Today"
          value={stats?.media.today ?? 0}
          icon={<FilmIcon />}
        />
        <StatCard
          title="Media This Week"
          value={stats?.media.thisWeek ?? 0}
          icon={<ChartBarIcon />}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Leaderboard */}
        <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
          <div className="flex items-center justify-between mb-5">
            <div className="flex items-center gap-2">
              <div className="text-amber-500">
                <TrophyIcon />
              </div>
              <h2 className="text-[13px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
                Leaderboard
              </h2>
            </div>
            <select
              value={leaderboardType}
              onChange={(e) => setLeaderboardType(e.target.value as LeaderboardType)}
              className="px-3 py-1.5 border border-black/[0.08] dark:border-white/[0.12] rounded-lg text-[13px] bg-gray-50 dark:bg-white/[0.05] text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            >
              <option value="reputation">Reputation</option>
              <option value="daily">Daily Media</option>
              <option value="weekly">Weekly Media</option>
              <option value="monthly">Monthly Media</option>
            </select>
          </div>

          {leaderboardLoading ? (
            <div className="flex items-center justify-center h-64">
              <div className="animate-spin rounded-full h-8 w-8 border-2 border-blue-500 border-t-transparent"></div>
            </div>
          ) : !leaderboard?.entries?.length ? (
            <p className="text-[15px] text-gray-500 dark:text-gray-400 text-center py-8">
              No data available
            </p>
          ) : (
            <div className="space-y-2 max-h-[400px] overflow-y-auto">
              {leaderboard.entries.slice(0, 10).map((entry, index) => (
                <div
                  key={entry.userId}
                  className="flex items-center gap-3 p-3 bg-gray-50/50 dark:bg-white/[0.03] rounded-xl hover:bg-gray-100/50 dark:hover:bg-white/[0.05] transition-colors"
                >
                  <span className="w-8 text-center text-[13px] font-semibold text-gray-400 dark:text-gray-500">
                    #{entry.rank}
                  </span>
                  <div className={`w-9 h-9 rounded-full flex items-center justify-center text-white text-sm font-medium ${avatarGradients[index % avatarGradients.length]}`}>
                    {(entry.alias || '?').charAt(0).toUpperCase()}
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-[15px] font-medium truncate text-gray-900 dark:text-white">
                      {entry.alias}
                    </p>
                    <p className="text-[13px] text-gray-500 dark:text-gray-400">
                      {entry.rankEmoji} {entry.rankName}
                    </p>
                  </div>
                  <span className="text-[15px] font-semibold tabular-nums text-gray-900 dark:text-white">
                    {entry.score.toLocaleString()}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Media Breakdown */}
        <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
          <div className="flex items-center gap-2 mb-5">
            <div className="text-blue-500">
              <ChartBarIcon />
            </div>
            <h2 className="text-[13px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
              Media Breakdown
            </h2>
          </div>
          {!mediaStats?.breakdown?.length ? (
            <p className="text-[15px] text-gray-500 dark:text-gray-400 text-center py-8">
              No media data
            </p>
          ) : (
            <div className="space-y-4">
              {mediaStats.breakdown.map((item) => {
                const total = mediaStats.breakdown.reduce(
                  (sum, i) => sum + i.count,
                  0
                );
                const percent = total > 0 ? (item.count / total) * 100 : 0;

                return (
                  <div key={item.type}>
                    <div className="flex items-center justify-between mb-2">
                      <div className="flex items-center gap-2">
                        <span className="text-gray-500 dark:text-gray-400">
                          {getMediaTypeIcon(item.type)}
                        </span>
                        <span className="text-[14px] font-medium capitalize text-gray-900 dark:text-white">
                          {item.type.replace('_', ' ')}
                        </span>
                      </div>
                      <span className="text-[13px] tabular-nums text-gray-500 dark:text-gray-400">
                        {item.count.toLocaleString()} ({percent.toFixed(1)}%)
                      </span>
                    </div>
                    <div className="w-full bg-gray-100 dark:bg-white/[0.06] rounded-full h-2 overflow-hidden">
                      <div
                        className={`h-2 rounded-full transition-all duration-500 ${getMediaTypeColor(item.type)}`}
                        style={{ width: `${percent}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Activity Trends - Mini charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Message Trend Mini */}
        {messageData?.dailyTrend && messageData.dailyTrend.length > 0 && (
          <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
            <h2 className="text-[13px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 mb-4">
              Message Activity (30 Days)
            </h2>
            <AreaChart
              data={messageData.dailyTrend}
              xAxisKey="date"
              series={[
                { dataKey: 'messages', name: 'Messages', color: '#3b82f6' },
                { dataKey: 'media', name: 'Media', color: '#10b981' },
              ]}
              height={200}
              showLegend={true}
              xAxisFormatter={formatDate}
            />
          </div>
        )}

        {/* User Growth Mini */}
        {retentionData?.newUsersDaily && retentionData.newUsersDaily.length > 0 && (
          <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
            <h2 className="text-[13px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 mb-4">
              New Users (30 Days)
            </h2>
            <AreaChart
              data={retentionData.newUsersDaily}
              xAxisKey="date"
              series={[
                { dataKey: 'count', name: 'New Users', color: '#8b5cf6' },
              ]}
              height={200}
              showLegend={false}
              xAxisFormatter={formatDate}
            />
          </div>
        )}
      </div>
    </div>
  );

  const renderUsersTab = () => (
    <div className="space-y-6">
      {/* User Totals */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
        <StatCard
          title="Active Users"
          value={retentionData?.totals.activeUsers ?? 0}
          icon={<CheckCircleIcon />}
        />
        <StatCard
          title="Banned Users"
          value={retentionData?.totals.bannedUsers ?? 0}
          icon={<UsersIcon />}
        />
        <StatCard
          title="Total Users"
          value={retentionData?.totals.totalUsers ?? 0}
          icon={<UsersIcon />}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Active Users Trend */}
        <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
          <h2 className="text-[13px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 mb-4">
            Active Users Over Time
          </h2>
          {retentionData?.daily && retentionData.daily.length > 0 ? (
            <LineChart
              data={retentionData.daily}
              xAxisKey="date"
              series={[
                { dataKey: 'activeUsers', name: 'Active Users', color: '#3b82f6' },
              ]}
              height={300}
              xAxisFormatter={formatDate}
            />
          ) : (
            <p className="text-center text-gray-500 py-12">No data available</p>
          )}
        </div>

        {/* Churn by Reason */}
        <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
          <h2 className="text-[13px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 mb-4">
            Churn by Reason (30 Days)
          </h2>
          {retentionData?.churnByReason && retentionData.churnByReason.length > 0 ? (
            <PieChart
              data={retentionData.churnByReason.map((item) => ({
                name: item.reason.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase()),
                value: item.count,
              }))}
              height={300}
              innerRadius={60}
              outerRadius={100}
            />
          ) : (
            <p className="text-center text-gray-500 py-12">No churn data</p>
          )}
        </div>
      </div>

      {/* Block Analytics */}
      {blockData && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
            <h2 className="text-[13px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 mb-4">
              Block Statistics
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="text-center p-4 bg-gray-50 dark:bg-white/[0.03] rounded-xl">
                <p className="text-2xl font-bold text-gray-900 dark:text-white">
                  {blockData.totals.totalBlocks}
                </p>
                <p className="text-[13px] text-gray-500 dark:text-gray-400">Total Blocks</p>
              </div>
              <div className="text-center p-4 bg-gray-50 dark:bg-white/[0.03] rounded-xl">
                <p className="text-2xl font-bold text-gray-900 dark:text-white">
                  {blockData.totals.usersWhoBlock}
                </p>
                <p className="text-[13px] text-gray-500 dark:text-gray-400">Users Blocking</p>
              </div>
              <div className="text-center p-4 bg-gray-50 dark:bg-white/[0.03] rounded-xl">
                <p className="text-2xl font-bold text-gray-900 dark:text-white">
                  {blockData.totals.usersBlocked}
                </p>
                <p className="text-[13px] text-gray-500 dark:text-gray-400">Users Blocked</p>
              </div>
            </div>
          </div>

          <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
            <h2 className="text-[13px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 mb-4">
              Most Blocked Users
            </h2>
            {blockData.mostBlocked.length > 0 ? (
              <BarChart
                data={blockData.mostBlocked.slice(0, 5)}
                xAxisKey="alias"
                series={[{ dataKey: 'blockCount', name: 'Blocks', color: '#ef4444' }]}
                height={250}
                layout="vertical"
                showLegend={false}
              />
            ) : (
              <p className="text-center text-gray-500 py-12">No data</p>
            )}
          </div>
        </div>
      )}
    </div>
  );

  const renderMessagesTab = () => (
    <div className="space-y-6">
      {/* Message Stats */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-5">
        <StatCard
          title="Total Likes"
          value={messageData?.ratings.likes ?? 0}
          icon={<ChartBarIcon />}
        />
        <StatCard
          title="Total Dislikes"
          value={messageData?.ratings.dislikes ?? 0}
          icon={<ChartBarIcon />}
        />
        <StatCard
          title="Like Ratio"
          value={`${messageData?.ratings.likeRatio ?? 0}%`}
          icon={<ChartBarIcon />}
        />
        <StatCard
          title="Total Ratings"
          value={messageData?.ratings.total ?? 0}
          icon={<ChartBarIcon />}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Messages vs Media Trend */}
        <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
          <h2 className="text-[13px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 mb-4">
            Messages vs Media Per Day
          </h2>
          {messageData?.dailyTrend && messageData.dailyTrend.length > 0 ? (
            <LineChart
              data={messageData.dailyTrend}
              xAxisKey="date"
              series={[
                { dataKey: 'messages', name: 'Total Messages', color: '#3b82f6' },
                { dataKey: 'media', name: 'Media', color: '#10b981' },
              ]}
              height={300}
              xAxisFormatter={formatDate}
            />
          ) : (
            <p className="text-center text-gray-500 py-12">No data available</p>
          )}
        </div>

        {/* Peak Activity Hours */}
        <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
          <h2 className="text-[13px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 mb-4">
            Peak Activity Hours (UTC)
          </h2>
          {messageData?.peakHours && messageData.peakHours.length > 0 ? (
            <BarChart
              data={messageData.peakHours}
              xAxisKey="hour"
              series={[{ dataKey: 'count', name: 'Messages', color: '#8b5cf6' }]}
              height={300}
              showLegend={false}
              colorByData={true}
              xAxisFormatter={(h) => `${h}:00`}
            />
          ) : (
            <p className="text-center text-gray-500 py-12">No data available</p>
          )}
        </div>
      </div>

      {/* Top Rated Content */}
      {messageData?.topRated && messageData.topRated.length > 0 && (
        <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
          <h2 className="text-[13px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 mb-4">
            Top Rated Content
          </h2>
          <div className="space-y-3">
            {messageData.topRated.map((item, idx) => (
              <div
                key={item.id}
                className="flex items-center gap-4 p-3 bg-gray-50 dark:bg-white/[0.03] rounded-xl"
              >
                <span className="w-8 text-center text-[13px] font-semibold text-gray-400">
                  #{idx + 1}
                </span>
                <div className="flex-1 min-w-0">
                  <p className="text-[14px] font-medium text-gray-900 dark:text-white truncate">
                    {item.senderAlias} - {item.type}
                  </p>
                  {item.caption && (
                    <p className="text-[13px] text-gray-500 dark:text-gray-400 truncate">
                      {item.caption}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2 text-[13px]">
                  <span className="text-green-500">{item.likes} likes</span>
                  <span className="text-gray-400">/</span>
                  <span className="text-red-500">{item.dislikes} dislikes</span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );

  const renderModerationTab = () => (
    <div className="space-y-6">
      {/* Moderation Stats */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-5">
        <StatCard
          title="Bans (24h)"
          value={moderationData?.counts.hour24.bans ?? 0}
          icon={<UsersIcon />}
        />
        <StatCard
          title="Warnings (24h)"
          value={moderationData?.counts.hour24.warnings ?? 0}
          icon={<UsersIcon />}
        />
        <StatCard
          title="Kicks (24h)"
          value={moderationData?.counts.hour24.kicks ?? 0}
          icon={<UsersIcon />}
        />
        <StatCard
          title="Mutes (24h)"
          value={moderationData?.counts.hour24.mutes ?? 0}
          icon={<UsersIcon />}
        />
      </div>

      {/* Time Period Comparison */}
      <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
        <h2 className="text-[13px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 mb-4">
          Moderation Actions by Period
        </h2>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-gray-100 dark:border-white/[0.08]">
                <th className="text-left py-3 px-4 text-[13px] font-semibold text-gray-500 dark:text-gray-400">Action</th>
                <th className="text-right py-3 px-4 text-[13px] font-semibold text-gray-500 dark:text-gray-400">24 Hours</th>
                <th className="text-right py-3 px-4 text-[13px] font-semibold text-gray-500 dark:text-gray-400">7 Days</th>
                <th className="text-right py-3 px-4 text-[13px] font-semibold text-gray-500 dark:text-gray-400">All Time</th>
              </tr>
            </thead>
            <tbody>
              {['bans', 'warnings', 'kicks', 'mutes'].map((action) => (
                <tr key={action} className="border-b border-gray-50 dark:border-white/[0.04]">
                  <td className="py-3 px-4 text-[14px] font-medium capitalize text-gray-900 dark:text-white">{action}</td>
                  <td className="py-3 px-4 text-[14px] text-right tabular-nums text-gray-600 dark:text-gray-300">
                    {moderationData?.counts.hour24[action as keyof typeof moderationData.counts.hour24] ?? 0}
                  </td>
                  <td className="py-3 px-4 text-[14px] text-right tabular-nums text-gray-600 dark:text-gray-300">
                    {moderationData?.counts.days7[action as keyof typeof moderationData.counts.days7] ?? 0}
                  </td>
                  <td className="py-3 px-4 text-[14px] text-right tabular-nums font-semibold text-gray-900 dark:text-white">
                    {moderationData?.counts.allTime[action as keyof typeof moderationData.counts.allTime] ?? 0}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Bans by Reason */}
        <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
          <h2 className="text-[13px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 mb-4">
            Bans by Reason
          </h2>
          {moderationData?.bansByReason && moderationData.bansByReason.length > 0 ? (
            <PieChart
              data={moderationData.bansByReason.map((item) => ({
                name: item.reason.length > 30 ? item.reason.substring(0, 30) + '...' : item.reason,
                value: item.count,
              }))}
              height={300}
              innerRadius={50}
              outerRadius={90}
            />
          ) : (
            <p className="text-center text-gray-500 py-12">No ban data</p>
          )}
        </div>

        {/* Actions by Moderator */}
        <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
          <h2 className="text-[13px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 mb-4">
            Actions by Moderator
          </h2>
          {moderationData?.actionsByModerator && moderationData.actionsByModerator.length > 0 ? (
            <BarChart
              data={moderationData.actionsByModerator.slice(0, 8)}
              xAxisKey="moderator"
              series={[{ dataKey: 'total', name: 'Actions', color: '#3b82f6' }]}
              height={300}
              layout="vertical"
              showLegend={false}
            />
          ) : (
            <p className="text-center text-gray-500 py-12">No data</p>
          )}
        </div>
      </div>

      {/* Moderation Trend */}
      {moderationData?.dailyTrend && moderationData.dailyTrend.length > 0 && (
        <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
          <h2 className="text-[13px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 mb-4">
            Moderation Activity Trend (30 Days)
          </h2>
          <LineChart
            data={moderationData.dailyTrend}
            xAxisKey="date"
            series={[
              { dataKey: 'bans', name: 'Bans', color: '#ef4444' },
              { dataKey: 'warnings', name: 'Warnings', color: '#f59e0b' },
              { dataKey: 'kicks', name: 'Kicks', color: '#3b82f6' },
              { dataKey: 'mutes', name: 'Mutes', color: '#8b5cf6' },
            ]}
            height={300}
            xAxisFormatter={formatDate}
          />
        </div>
      )}
    </div>
  );

  const renderApprovalsTab = () => (
    <div className="space-y-6">
      {/* Approval Funnel */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-5">
        <StatCard
          title="Pending"
          value={approvalData?.funnel.pending ?? 0}
          icon={<UsersIcon />}
        />
        <StatCard
          title="Approved"
          value={approvalData?.funnel.approved ?? 0}
          icon={<CheckCircleIcon />}
        />
        <StatCard
          title="Rejected"
          value={approvalData?.funnel.rejected ?? 0}
          icon={<UsersIcon />}
        />
        <StatCard
          title="Conversion Rate"
          value={`${approvalData?.funnel.conversionRate ?? 0}%`}
          icon={<ChartBarIcon />}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Approval Trend */}
        <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
          <h2 className="text-[13px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 mb-4">
            Approval Trend (30 Days)
          </h2>
          {approvalData?.dailyTrend && approvalData.dailyTrend.length > 0 ? (
            <LineChart
              data={approvalData.dailyTrend}
              xAxisKey="date"
              series={[
                { dataKey: 'approved', name: 'Approved', color: '#10b981' },
                { dataKey: 'rejected', name: 'Rejected', color: '#ef4444' },
              ]}
              height={300}
              xAxisFormatter={formatDate}
            />
          ) : (
            <p className="text-center text-gray-500 py-12">No data available</p>
          )}
        </div>

        {/* Rejection Reasons */}
        <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
          <h2 className="text-[13px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400 mb-4">
            Rejection Reasons
          </h2>
          {approvalData?.rejectionReasons && approvalData.rejectionReasons.length > 0 ? (
            <PieChart
              data={approvalData.rejectionReasons.map((item) => ({
                name: item.reason,
                value: item.count,
              }))}
              height={300}
              innerRadius={50}
              outerRadius={90}
            />
          ) : (
            <p className="text-center text-gray-500 py-12">No rejection data</p>
          )}
        </div>
      </div>
    </div>
  );

  const renderActiveTab = () => {
    switch (activeTab) {
      case 'overview':
        return renderOverviewTab();
      case 'users':
        return renderUsersTab();
      case 'messages':
        return renderMessagesTab();
      case 'moderation':
        return renderModerationTab();
      case 'approvals':
        return renderApprovalsTab();
      default:
        return renderOverviewTab();
    }
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div>
        <h1 className="text-2xl md:text-[28px] font-semibold tracking-tight text-gray-900 dark:text-white">
          Statistics
        </h1>
        <p className="text-[15px] text-gray-500 dark:text-gray-400 mt-1">
          Overview of lobby activity and user engagement
        </p>
      </div>

      {/* Tabs */}
      <div className="border-b border-gray-200 dark:border-white/[0.08]">
        <nav className="-mb-px flex space-x-8 overflow-x-auto scrollbar-hide">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`whitespace-nowrap py-3 px-1 border-b-2 font-medium text-[14px] transition-colors ${
                activeTab === tab.id
                  ? 'border-blue-500 text-blue-600 dark:text-blue-400'
                  : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300 dark:text-gray-400 dark:hover:text-gray-300'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </nav>
      </div>

      {/* Tab Content */}
      {renderActiveTab()}
    </div>
  );
}

function getMediaTypeIcon(type: string): React.ReactNode {
  const icons: Record<string, React.ReactNode> = {
    photo: <PhotoIcon />,
    video: <VideoCameraIcon />,
    document: <DocumentIcon />,
    audio: <MusicalNoteIcon />,
    voice: <MicrophoneIcon />,
    animation: <GifIcon />,
    sticker: <SparklesIcon />,
    video_note: <PlayCircleIcon />,
  };
  return icons[type] || <PaperClipIcon />;
}

function getMediaTypeColor(type: string): string {
  const colors: Record<string, string> = {
    photo: 'bg-gradient-to-r from-blue-500 to-blue-600',
    video: 'bg-gradient-to-r from-purple-500 to-purple-600',
    document: 'bg-gradient-to-r from-amber-500 to-amber-600',
    audio: 'bg-gradient-to-r from-green-500 to-green-600',
    voice: 'bg-gradient-to-r from-rose-500 to-rose-600',
    animation: 'bg-gradient-to-r from-pink-500 to-pink-600',
    sticker: 'bg-gradient-to-r from-indigo-500 to-indigo-600',
    video_note: 'bg-gradient-to-r from-cyan-500 to-cyan-600',
  };
  return colors[type] || 'bg-gradient-to-r from-gray-500 to-gray-600';
}
