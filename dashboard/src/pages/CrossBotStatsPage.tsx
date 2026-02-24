import { useQuery } from '@tanstack/react-query';
import { getCrossBotStats } from '../api/botClient';
import StatCard from '../components/StatCard';
import BarChart from '../components/charts/BarChart';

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
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl md:text-[28px] font-semibold text-gray-900 dark:text-white tracking-tight">
            Network Overview
          </h1>
          <p className="mt-1 text-[15px] text-gray-500 dark:text-gray-400">
            Aggregated statistics across all connected bots
          </p>
        </div>
        <button
          onClick={() => refetch()}
          className="px-4 py-2 text-[13px] font-medium text-gray-700 dark:text-gray-300 bg-white dark:bg-[#1c1c1e] border border-black/[0.08] dark:border-white/[0.1] rounded-lg hover:bg-gray-50 dark:hover:bg-white/[0.05] transition-colors"
        >
          Refresh
        </button>
      </div>

      {error && (
        <div className="p-4 bg-red-50 dark:bg-red-900/20 text-red-600 dark:text-red-400 text-[14px] rounded-xl">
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
        <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm overflow-hidden">
          <div className="px-6 py-5 border-b border-gray-100 dark:border-white/[0.08]">
            <h2 className="text-[17px] font-semibold text-gray-900 dark:text-white">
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
      <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm overflow-hidden">
        <div className="px-6 py-5 border-b border-gray-100 dark:border-white/[0.08]">
          <h2 className="text-[17px] font-semibold text-gray-900 dark:text-white">
            Detailed Breakdown
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-gray-100 dark:border-white/[0.08]">
                <th className="px-3 sm:px-6 py-3 text-left text-[12px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide">Bot</th>
                <th className="px-3 sm:px-6 py-3 text-right text-[12px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide">Status</th>
                <th className="px-3 sm:px-6 py-3 text-right text-[12px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide">Users</th>
                <th className="px-3 sm:px-6 py-3 text-right text-[12px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide">Active</th>
                <th className="px-3 sm:px-6 py-3 text-right text-[12px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide">Banned</th>
                <th className="px-3 sm:px-6 py-3 text-right text-[12px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide">Media Today</th>
                <th className="px-3 sm:px-6 py-3 text-right text-[12px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide">Media/Week</th>
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr>
                  <td colSpan={7} className="px-3 sm:px-6 py-8 text-center text-[14px] text-gray-500 dark:text-gray-400">
                    Loading...
                  </td>
                </tr>
              ) : data?.perBot.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-3 sm:px-6 py-8 text-center text-[14px] text-gray-500 dark:text-gray-400">
                    No bots connected
                  </td>
                </tr>
              ) : (
                <>
                  {data?.perBot.map((bot) => (
                    <tr key={bot.botId} className="border-b border-gray-50 dark:border-white/[0.04] hover:bg-gray-50 dark:hover:bg-white/[0.02] transition-colors">
                      <td className="px-3 sm:px-6 py-4">
                        <div className="flex items-center gap-2.5">
                          <span className={`w-2 h-2 rounded-full ${STATUS_DOT[bot.status] || STATUS_DOT.unknown}`} />
                          <span className="text-[14px] font-medium text-gray-900 dark:text-white">
                            {bot.lobbyName || bot.botName}
                          </span>
                        </div>
                      </td>
                      <td className="px-3 sm:px-6 py-4 text-right">
                        <span className={`text-[12px] font-medium capitalize ${
                          bot.status === 'connected' ? 'text-green-600 dark:text-green-400' :
                          bot.status === 'error' ? 'text-yellow-600 dark:text-yellow-400' :
                          'text-red-600 dark:text-red-400'
                        }`}>
                          {bot.status}
                        </span>
                      </td>
                      <td className="px-3 sm:px-6 py-4 text-right text-[14px] text-gray-900 dark:text-white font-medium">
                        {bot.stats?.users.total ?? '-'}
                      </td>
                      <td className="px-3 sm:px-6 py-4 text-right text-[14px] text-gray-600 dark:text-gray-300">
                        {bot.stats?.users.active ?? '-'}
                      </td>
                      <td className="px-3 sm:px-6 py-4 text-right text-[14px] text-gray-600 dark:text-gray-300">
                        {bot.stats?.users.banned ?? '-'}
                      </td>
                      <td className="px-3 sm:px-6 py-4 text-right text-[14px] text-gray-600 dark:text-gray-300">
                        {bot.stats?.media.today ?? '-'}
                      </td>
                      <td className="px-3 sm:px-6 py-4 text-right text-[14px] text-gray-600 dark:text-gray-300">
                        {bot.stats?.media.thisWeek ?? '-'}
                      </td>
                    </tr>
                  ))}
                  {/* Totals row */}
                  {(data?.perBot.length ?? 0) > 1 && (
                    <tr className="bg-gray-50 dark:bg-white/[0.03] font-semibold">
                      <td className="px-3 sm:px-6 py-4 text-[14px] text-gray-900 dark:text-white">Total</td>
                      <td className="px-3 sm:px-6 py-4"></td>
                      <td className="px-3 sm:px-6 py-4 text-right text-[14px] text-gray-900 dark:text-white">{data?.totals.totalUsers}</td>
                      <td className="px-3 sm:px-6 py-4 text-right text-[14px] text-gray-900 dark:text-white">{data?.totals.activeUsers}</td>
                      <td className="px-3 sm:px-6 py-4 text-right text-[14px] text-gray-900 dark:text-white">{data?.totals.bannedUsers}</td>
                      <td className="px-3 sm:px-6 py-4 text-right text-[14px] text-gray-900 dark:text-white">{data?.totals.mediaToday}</td>
                      <td className="px-3 sm:px-6 py-4 text-right text-[14px] text-gray-900 dark:text-white">{data?.totals.mediaThisWeek}</td>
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
