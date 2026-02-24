import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { getBotStats, refreshBotStats } from '../api/botClient';

interface BotStatsPanelProps {
  botId: string;
  botStatus: 'connected' | 'disconnected' | 'error' | 'unknown';
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(1)) + ' ' + sizes[i];
}

function formatDate(dateString: string): string {
  const date = new Date(dateString);
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function formatDateTime(dateString: string): string {
  const date = new Date(dateString);
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function ProgressBar({
  value,
  max,
  color = 'blue',
}: {
  value: number;
  max: number;
  color?: 'blue' | 'green' | 'yellow' | 'red';
}) {
  const percentage = Math.min((value / max) * 100, 100);
  const colorClasses = {
    blue: 'bg-blue-500',
    green: 'bg-green-500',
    yellow: 'bg-yellow-500',
    red: 'bg-red-500',
  };

  return (
    <div className="w-full h-2 bg-gray-200 dark:bg-white/10 rounded-full overflow-hidden">
      <div
        className={`h-full ${colorClasses[color]} transition-all duration-300`}
        style={{ width: `${percentage}%` }}
      />
    </div>
  );
}

function StatBar({
  label,
  count,
  total,
  percentage,
}: {
  label: string;
  count: number;
  total: number;
  percentage: number;
}) {
  const maxWidth = 60; // percentage of parent width for the bar
  const barWidth = (count / total) * maxWidth;

  return (
    <div className="flex items-center gap-2 text-sm">
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2">
          <div
            className="h-2 bg-blue-500 dark:bg-blue-400 rounded"
            style={{ width: `${barWidth}%`, minWidth: count > 0 ? '4px' : '0' }}
          />
          <span className="text-gray-700 dark:text-gray-300 truncate flex-1">
            {label}
          </span>
        </div>
      </div>
      <span className="text-gray-500 dark:text-gray-400 whitespace-nowrap">
        {count} ({percentage.toFixed(0)}%)
      </span>
    </div>
  );
}

function StatsSection({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-2">
      <h4 className="text-sm font-medium text-gray-700 dark:text-gray-300">
        {title}
      </h4>
      {children}
    </div>
  );
}

export default function BotStatsPanel({ botId, botStatus }: BotStatsPanelProps) {
  const queryClient = useQueryClient();

  const { data: stats, isLoading, error } = useQuery({
    queryKey: ['botStats', botId],
    queryFn: () => getBotStats(botId),
    enabled: botStatus === 'connected',
    staleTime: 60000, // 1 minute
    retry: false,
  });

  const refreshMutation = useMutation({
    mutationFn: () => refreshBotStats(botId),
    onSuccess: (newStats) => {
      queryClient.setQueryData(['botStats', botId], newStats);
    },
  });

  if (botStatus !== 'connected') {
    return (
      <div className="px-4 py-6 text-center text-gray-500 dark:text-gray-400">
        <svg className="w-8 h-8 mx-auto mb-2 opacity-50" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M18.364 5.636a9 9 0 010 12.728m0 0l-2.829-2.829m2.829 2.829L21 21M15.536 8.464a5 5 0 010 7.072m0 0l-2.829-2.829m-4.243 2.829a4.978 4.978 0 01-1.414-2.83m-1.414 5.658a9 9 0 01-2.167-9.238m7.824 2.167a1 1 0 111.414 1.414m-1.414-1.414L3 3m8.293 8.293l1.414 1.414" />
        </svg>
        <p className="text-sm">Bot is not connected</p>
        <p className="text-xs mt-1">Stats are only available when the bot is online</p>
      </div>
    );
  }

  if (isLoading) {
    return (
      <div className="px-4 py-6 text-center">
        <div className="animate-pulse space-y-4">
          <div className="h-4 bg-gray-200 dark:bg-white/10 rounded w-3/4 mx-auto" />
          <div className="h-4 bg-gray-200 dark:bg-white/10 rounded w-1/2 mx-auto" />
          <div className="h-4 bg-gray-200 dark:bg-white/10 rounded w-2/3 mx-auto" />
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="px-4 py-6 text-center text-gray-500 dark:text-gray-400">
        <svg className="w-8 h-8 mx-auto mb-2 text-red-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
        </svg>
        <p className="text-sm">Failed to load stats</p>
        <button
          onClick={() => refreshMutation.mutate()}
          disabled={refreshMutation.isPending}
          className="mt-2 text-xs text-blue-500 hover:text-blue-600 dark:text-blue-400"
        >
          {refreshMutation.isPending ? 'Retrying...' : 'Try again'}
        </button>
      </div>
    );
  }

  if (!stats) {
    return (
      <div className="px-4 py-6 text-center text-gray-500 dark:text-gray-400">
        <p className="text-sm">No stats available</p>
      </div>
    );
  }

  const memoryPercentage = (stats.memory.heapUsed / stats.memory.heapTotal) * 100;
  const memoryColor = memoryPercentage > 80 ? 'red' : memoryPercentage > 60 ? 'yellow' : 'green';

  return (
    <div className="px-4 py-4 space-y-6 border-t border-gray-200 dark:border-white/10 bg-gray-50 dark:bg-white/5">
      {/* Header with refresh button */}
      <div className="flex items-center justify-between">
        <span className="text-xs text-gray-500 dark:text-gray-400">
          Last updated: {formatDateTime(stats.collectedAt)}
        </span>
        <button
          onClick={() => refreshMutation.mutate()}
          disabled={refreshMutation.isPending}
          className="flex items-center gap-1 text-xs text-blue-500 hover:text-blue-600 dark:text-blue-400 disabled:opacity-50"
        >
          <svg
            className={`w-4 h-4 ${refreshMutation.isPending ? 'animate-spin' : ''}`}
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
          >
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
          </svg>
          {refreshMutation.isPending ? 'Refreshing...' : 'Refresh'}
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
        {/* Memory Usage */}
        <StatsSection title="Memory Usage">
          <div className="space-y-2">
            <div className="flex items-center justify-between text-sm">
              <span className="text-gray-600 dark:text-gray-400">Heap</span>
              <span className="text-gray-900 dark:text-white font-medium">
                {formatBytes(stats.memory.heapUsed)} / {formatBytes(stats.memory.heapTotal)}
              </span>
            </div>
            <ProgressBar
              value={stats.memory.heapUsed}
              max={stats.memory.heapTotal}
              color={memoryColor}
            />
            <div className="flex items-center justify-between text-xs text-gray-500 dark:text-gray-400">
              <span>RSS: {formatBytes(stats.memory.rss)}</span>
              <span>External: {formatBytes(stats.memory.external)}</span>
            </div>
          </div>
        </StatsSection>

        {/* Ban Reasons */}
        <StatsSection title={`Ban Reasons (${stats.bans.total} total)`}>
          {stats.bans.byReason.length === 0 ? (
            <p className="text-sm text-gray-500 dark:text-gray-400">No bans recorded</p>
          ) : (
            <div className="space-y-1.5">
              {stats.bans.byReason.slice(0, 5).map((ban, index) => (
                <StatBar
                  key={index}
                  label={ban.reason}
                  count={ban.count}
                  total={stats.bans.total}
                  percentage={ban.percentage}
                />
              ))}
              {stats.bans.byReason.length > 5 && (
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-2">
                  +{stats.bans.byReason.length - 5} more reasons
                </p>
              )}
            </div>
          )}
        </StatsSection>

        {/* Rejection Reasons */}
        <StatsSection title={`Rejection Reasons (${stats.rejections.total} total)`}>
          {stats.rejections.byReason.length === 0 ? (
            <p className="text-sm text-gray-500 dark:text-gray-400">No rejections recorded</p>
          ) : (
            <div className="space-y-1.5">
              {stats.rejections.byReason.slice(0, 5).map((rejection, index) => (
                <StatBar
                  key={index}
                  label={rejection.isCustom ? `${rejection.reasonText} (custom)` : rejection.reasonText}
                  count={rejection.count}
                  total={stats.rejections.total}
                  percentage={rejection.percentage}
                />
              ))}
              {stats.rejections.byReason.length > 5 && (
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-2">
                  +{stats.rejections.byReason.length - 5} more reasons
                </p>
              )}
            </div>
          )}
        </StatsSection>

        {/* Telegram Account Status */}
        <StatsSection title="Telegram Account Status">
          {stats.telegramAccounts.latestCheck ? (
            <div className="space-y-2">
              <p className="text-xs text-gray-500 dark:text-gray-400">
                Last check: {formatDate(stats.telegramAccounts.latestCheck.checkDate)}
              </p>
              <div className="grid grid-cols-2 gap-2 text-sm">
                <div className="bg-red-50 dark:bg-red-500/10 rounded-lg p-2">
                  <p className="text-red-600 dark:text-red-400 font-medium">
                    {stats.telegramAccounts.latestCheck.blockedCount}
                  </p>
                  <p className="text-xs text-red-600/70 dark:text-red-400/70">Blocked bot</p>
                </div>
                <div className="bg-gray-100 dark:bg-white/5 rounded-lg p-2">
                  <p className="text-gray-700 dark:text-gray-300 font-medium">
                    {stats.telegramAccounts.latestCheck.deactivatedCount}
                  </p>
                  <p className="text-xs text-gray-500 dark:text-gray-400">Deactivated</p>
                </div>
              </div>
              <div className="pt-2 border-t border-gray-200 dark:border-white/10">
                <p className="text-xs text-gray-500 dark:text-gray-400 mb-1">7-day totals</p>
                <div className="flex items-center gap-4 text-sm">
                  <span className="text-red-600 dark:text-red-400">
                    {stats.telegramAccounts.last7Days.blockedCount} blocked
                  </span>
                  <span className="text-gray-600 dark:text-gray-400">
                    {stats.telegramAccounts.last7Days.deactivatedCount} deactivated
                  </span>
                </div>
              </div>
            </div>
          ) : (
            <p className="text-sm text-gray-500 dark:text-gray-400">No check data available</p>
          )}
        </StatsSection>
      </div>
    </div>
  );
}
