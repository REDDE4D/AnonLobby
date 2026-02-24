import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { getSystemHealth, getQueueStats, getSystemInfo, cleanQueues } from '../api/client';
import { useAuth } from '../context/AuthContext';
import { Navigate } from 'react-router-dom';

// Heroicons SVG components (outline style)
const CubeIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-6 h-6">
    <path strokeLinecap="round" strokeLinejoin="round" d="m21 7.5-9-5.25L3 7.5m18 0-9 5.25m9-5.25v9l-9 5.25M3 7.5l9 5.25M3 7.5v9l9 5.25m0-9v9" />
  </svg>
);

const ClockIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-6 h-6">
    <path strokeLinecap="round" strokeLinejoin="round" d="M12 6v6h4.5m4.5 0a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />
  </svg>
);

const GlobeAltIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-6 h-6">
    <path strokeLinecap="round" strokeLinejoin="round" d="M12 21a9.004 9.004 0 0 0 8.716-6.747M12 21a9.004 9.004 0 0 1-8.716-6.747M12 21c2.485 0 4.5-4.03 4.5-9S14.485 3 12 3m0 18c-2.485 0-4.5-4.03-4.5-9S9.515 3 12 3m0 0a8.997 8.997 0 0 1 7.843 4.582M12 3a8.997 8.997 0 0 0-7.843 4.582m15.686 0A11.953 11.953 0 0 1 12 10.5c-2.998 0-5.74-1.1-7.843-2.918m15.686 0A8.959 8.959 0 0 1 21 12c0 .778-.099 1.533-.284 2.253m0 0A17.919 17.919 0 0 1 12 16.5c-3.162 0-6.133-.815-8.716-2.247m0 0A9.015 9.015 0 0 1 3 12c0-1.605.42-3.113 1.157-4.418" />
  </svg>
);

const CheckCircleIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-6 h-6">
    <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75 11.25 15 15 9.75M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />
  </svg>
);

const ExclamationTriangleIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-6 h-6">
    <path strokeLinecap="round" strokeLinejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126ZM12 15.75h.007v.008H12v-.008Z" />
  </svg>
);

const ServerIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-5 h-5">
    <path strokeLinecap="round" strokeLinejoin="round" d="M21.75 17.25v-.228a4.5 4.5 0 0 0-.12-1.03l-2.268-9.64a3.375 3.375 0 0 0-3.285-2.602H7.923a3.375 3.375 0 0 0-3.285 2.602l-2.268 9.64a4.5 4.5 0 0 0-.12 1.03v.228m19.5 0a3 3 0 0 1-3 3H5.25a3 3 0 0 1-3-3m19.5 0a3 3 0 0 0-3-3H5.25a3 3 0 0 0-3 3m16.5 0h.008v.008h-.008v-.008Zm-3 0h.008v.008h-.008v-.008Z" />
  </svg>
);

const CircleStackIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-5 h-5">
    <path strokeLinecap="round" strokeLinejoin="round" d="M20.25 6.375c0 2.278-3.694 4.125-8.25 4.125S3.75 8.653 3.75 6.375m16.5 0c0-2.278-3.694-4.125-8.25-4.125S3.75 4.097 3.75 6.375m16.5 0v11.25c0 2.278-3.694 4.125-8.25 4.125s-8.25-1.847-8.25-4.125V6.375m16.5 0v3.75m-16.5-3.75v3.75m16.5 0v3.75C20.25 16.153 16.556 18 12 18s-8.25-1.847-8.25-4.125v-3.75m16.5 0c0 2.278-3.694 4.125-8.25 4.125s-8.25-1.847-8.25-4.125" />
  </svg>
);

const ChatBubbleLeftRightIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-5 h-5">
    <path strokeLinecap="round" strokeLinejoin="round" d="M20.25 8.511c.884.284 1.5 1.128 1.5 2.097v4.286c0 1.136-.847 2.1-1.98 2.193-.34.027-.68.052-1.02.072v3.091l-3-3c-1.354 0-2.694-.055-4.02-.163a2.115 2.115 0 0 1-.825-.242m9.345-8.334a2.126 2.126 0 0 0-.476-.095 48.64 48.64 0 0 0-8.048 0c-1.131.094-1.976 1.057-1.976 2.192v4.286c0 .837.46 1.58 1.155 1.951m9.345-8.334V6.637c0-1.621-1.152-3.026-2.76-3.235A48.455 48.455 0 0 0 11.25 3c-2.115 0-4.198.137-6.24.402-1.608.209-2.76 1.614-2.76 3.235v6.226c0 1.621 1.152 3.026 2.76 3.235.577.075 1.157.14 1.74.194V21l4.155-4.155" />
  </svg>
);

const CpuChipIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-5 h-5">
    <path strokeLinecap="round" strokeLinejoin="round" d="M8.25 3v1.5M4.5 8.25H3m18 0h-1.5M4.5 12H3m18 0h-1.5m-15 3.75H3m18 0h-1.5M8.25 19.5V21M12 3v1.5m0 15V21m3.75-18v1.5m0 15V21m-9-1.5h10.5a2.25 2.25 0 0 0 2.25-2.25V6.75a2.25 2.25 0 0 0-2.25-2.25H6.75A2.25 2.25 0 0 0 4.5 6.75v10.5a2.25 2.25 0 0 0 2.25 2.25Zm.75-12h9v9h-9v-9Z" />
  </svg>
);

const QueueListIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-5 h-5">
    <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 12h16.5m-16.5 3.75h16.5M3.75 19.5h16.5M5.625 4.5h12.75a1.875 1.875 0 0 1 0 3.75H5.625a1.875 1.875 0 0 1 0-3.75Z" />
  </svg>
);

const InformationCircleIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor" className="w-5 h-5">
    <path strokeLinecap="round" strokeLinejoin="round" d="m11.25 11.25.041-.02a.75.75 0 0 1 1.063.852l-.708 2.836a.75.75 0 0 0 1.063.853l.041-.021M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9-3.75h.008v.008H12V8.25Z" />
  </svg>
);

const CheckIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-3.5 h-3.5">
    <path strokeLinecap="round" strokeLinejoin="round" d="m4.5 12.75 6 6 9-13.5" />
  </svg>
);

const XMarkIcon = () => (
  <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor" className="w-3.5 h-3.5">
    <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
  </svg>
);

export default function SystemPage() {
  const { isAdmin } = useAuth();
  const queryClient = useQueryClient();

  const { data: health, isLoading: healthLoading } = useQuery({
    queryKey: ['system-health'],
    queryFn: getSystemHealth,
    refetchInterval: 10000, // Refresh every 10 seconds
  });

  const { data: queues, isLoading: queuesLoading } = useQuery({
    queryKey: ['queue-stats'],
    queryFn: getQueueStats,
    refetchInterval: 5000, // Refresh every 5 seconds
  });

  const { data: info, isLoading: infoLoading } = useQuery({
    queryKey: ['system-info'],
    queryFn: getSystemInfo,
  });

  const cleanMutation = useMutation({
    mutationFn: cleanQueues,
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['queue-stats'] });
    },
  });

  if (!isAdmin) {
    return <Navigate to="/" replace />;
  }

  const formatBytes = (bytes: number) => {
    const units = ['B', 'KB', 'MB', 'GB'];
    let value = bytes;
    let unitIndex = 0;
    while (value >= 1024 && unitIndex < units.length - 1) {
      value /= 1024;
      unitIndex++;
    }
    return `${value.toFixed(1)} ${units[unitIndex]}`;
  };

  const formatUptime = (seconds: number) => {
    const days = Math.floor(seconds / 86400);
    const hours = Math.floor((seconds % 86400) / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const parts = [];
    if (days > 0) parts.push(`${days}d`);
    if (hours > 0) parts.push(`${hours}h`);
    if (minutes > 0) parts.push(`${minutes}m`);
    return parts.join(' ') || '< 1m';
  };

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl md:text-[28px] font-semibold tracking-tight text-gray-900 dark:text-white">System</h1>
        <p className="text-[15px] text-gray-500 dark:text-gray-400 mt-1">Monitor system health and performance</p>
      </div>

      {/* System Info Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard
          title="Version"
          value={infoLoading ? '...' : info?.version ?? 'Unknown'}
          icon={<CubeIcon />}
        />
        <StatCard
          title="Uptime"
          value={
            healthLoading ? '...' : health ? formatUptime(health.uptime) : 'N/A'
          }
          icon={<ClockIcon />}
        />
        <StatCard
          title="Environment"
          value={infoLoading ? '...' : info?.environment ?? 'Unknown'}
          icon={<GlobeAltIcon />}
        />
        <StatCard
          title="Status"
          value={healthLoading ? '...' : health?.status ?? 'Unknown'}
          icon={health?.status === 'healthy' ? <CheckCircleIcon /> : <ExclamationTriangleIcon />}
          valueColor={health?.status === 'healthy' ? 'text-green-600 dark:text-green-400' : 'text-amber-600 dark:text-amber-400'}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Component Health */}
        <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
          <div className="flex items-center gap-2 mb-5">
            <ServerIcon />
            <h2 className="text-[13px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">Component Health</h2>
          </div>
          {healthLoading ? (
            <div className="flex items-center justify-center h-32">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div>
            </div>
          ) : !health ? (
            <p className="text-[15px] text-gray-500 dark:text-gray-400">Unable to fetch health status</p>
          ) : (
            <div className="space-y-3">
              <HealthItem
                name="Database"
                icon={<CircleStackIcon />}
                status={health.components.database.status}
                details={
                  health.components.database.pool
                    ? `Pool: ${health.components.database.pool.idleCount}/${health.components.database.pool.totalCount} idle`
                    : undefined
                }
              />
              <HealthItem
                name="Telegram"
                icon={<ChatBubbleLeftRightIcon />}
                status={health.components.telegram.status}
              />
              <HealthItem
                name="Redis"
                icon={<CpuChipIcon />}
                status={health.components.redis.status}
                details={!health.components.redis.enabled ? 'Disabled' : undefined}
              />
            </div>
          )}
        </div>

        {/* Memory Usage */}
        <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
          <div className="flex items-center gap-2 mb-5">
            <CpuChipIcon />
            <h2 className="text-[13px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">Memory Usage</h2>
          </div>
          {healthLoading ? (
            <div className="flex items-center justify-center h-32">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div>
            </div>
          ) : !health?.memory ? (
            <p className="text-[15px] text-gray-500 dark:text-gray-400">Unable to fetch memory stats</p>
          ) : (
            <div className="space-y-5">
              <MemoryBar
                label="Heap Used"
                used={health.memory.heapUsed}
                total={health.memory.heapTotal}
              />
              <MemoryBar
                label="RSS"
                used={health.memory.rss}
                total={health.memory.rss * 1.2}
                description={formatBytes(health.memory.rss)}
              />
              <div className="grid grid-cols-2 gap-4 pt-3 border-t border-black/[0.04] dark:border-white/[0.08]">
                <div>
                  <p className="text-[13px] text-gray-500 dark:text-gray-400 mb-1">Heap Total</p>
                  <p className="text-[15px] font-medium text-gray-900 dark:text-white">{formatBytes(health.memory.heapTotal)}</p>
                </div>
                <div>
                  <p className="text-[13px] text-gray-500 dark:text-gray-400 mb-1">External</p>
                  <p className="text-[15px] font-medium text-gray-900 dark:text-white">{formatBytes(health.memory.external)}</p>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Queue Stats */}
        <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
          <div className="flex items-center justify-between mb-5">
            <div className="flex items-center gap-2">
              <QueueListIcon />
              <h2 className="text-[13px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">Queue Stats</h2>
            </div>
            {queues?.enabled && (
              <button
                onClick={() => cleanMutation.mutate('all')}
                disabled={cleanMutation.isPending}
                className="px-3 py-1.5 text-[13px] font-medium bg-gray-100 dark:bg-white/[0.08] text-gray-700 dark:text-gray-300 rounded-lg hover:bg-gray-200 dark:hover:bg-white/[0.12] disabled:opacity-50 transition-colors"
              >
                Clean Jobs
              </button>
            )}
          </div>
          {queuesLoading ? (
            <div className="flex items-center justify-center h-32">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div>
            </div>
          ) : !queues?.enabled ? (
            <p className="text-[15px] text-gray-500 dark:text-gray-400">Queue system is not enabled</p>
          ) : !queues.queues ? (
            <p className="text-[15px] text-gray-500 dark:text-gray-400">Unable to fetch queue stats</p>
          ) : (
            <div className="space-y-5">
              {/* Relay Queue */}
              <div>
                <p className="text-[13px] font-medium text-gray-700 dark:text-gray-300 mb-2">Relay Queue</p>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                  <QueueStat label="Waiting" value={queues.queues.relay?.waiting ?? 0} />
                  <QueueStat label="Active" value={queues.queues.relay?.active ?? 0} highlight />
                  <QueueStat label="Completed" value={queues.queues.relay?.completed ?? 0} color="green" />
                  <QueueStat label="Failed" value={queues.queues.relay?.failed ?? 0} color="red" />
                </div>
              </div>
              {/* Media Group Queue */}
              <div>
                <p className="text-[13px] font-medium text-gray-700 dark:text-gray-300 mb-2">Media Group Queue</p>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                  <QueueStat label="Waiting" value={queues.queues.mediaGroup?.waiting ?? 0} />
                  <QueueStat label="Active" value={queues.queues.mediaGroup?.active ?? 0} highlight />
                  <QueueStat label="Completed" value={queues.queues.mediaGroup?.completed ?? 0} color="green" />
                  <QueueStat label="Failed" value={queues.queues.mediaGroup?.failed ?? 0} color="red" />
                </div>
              </div>
              {/* Admin Ops Queue */}
              <div>
                <p className="text-[13px] font-medium text-gray-700 dark:text-gray-300 mb-2">Admin Ops Queue</p>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                  <QueueStat label="Waiting" value={queues.queues.adminOps?.waiting ?? 0} />
                  <QueueStat label="Active" value={queues.queues.adminOps?.active ?? 0} highlight />
                  <QueueStat label="Completed" value={queues.queues.adminOps?.completed ?? 0} color="green" />
                  <QueueStat label="Failed" value={queues.queues.adminOps?.failed ?? 0} color="red" />
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Bot Info */}
        <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
          <div className="flex items-center gap-2 mb-5">
            <InformationCircleIcon />
            <h2 className="text-[13px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">Bot Information</h2>
          </div>
          {infoLoading ? (
            <div className="flex items-center justify-center h-32">
              <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div>
            </div>
          ) : !info ? (
            <p className="text-[15px] text-gray-500 dark:text-gray-400">Unable to fetch bot info</p>
          ) : (
            <div className="space-y-3">
              <InfoItem label="Lobby Name" value={info.lobbyName} />
              <InfoItem
                label="Bot Username"
                value={info.bot?.username ? `@${info.bot.username}` : 'Not available'}
              />
              <InfoItem label="Node Version" value={info.nodeVersion} />
              <InfoItem label="Platform" value={info.platform} />
              <div className="pt-4 border-t border-black/[0.04] dark:border-white/[0.08]">
                <p className="text-[13px] text-gray-500 dark:text-gray-400 mb-3">Features</p>
                <div className="flex flex-wrap gap-2">
                  <FeatureBadge
                    name="Queues"
                    enabled={info.features.queueEnabled}
                  />
                  <FeatureBadge
                    name="Dashboard"
                    enabled={info.features.dashboardEnabled}
                  />
                  <FeatureBadge
                    name="Archive Payments"
                    enabled={info.features.archivePaymentsEnabled}
                  />
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function StatCard({
  title,
  value,
  icon,
  valueColor,
}: {
  title: string;
  value: string;
  icon: React.ReactNode;
  valueColor?: string;
}) {
  return (
    <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-5">
      <div className="flex items-center justify-between">
        <div>
          <p className="text-[13px] text-gray-500 dark:text-gray-400 mb-1">{title}</p>
          <p className={`text-[22px] font-semibold ${valueColor || 'text-gray-900 dark:text-white'}`}>{value}</p>
        </div>
        <div className="text-gray-400 dark:text-gray-500">
          {icon}
        </div>
      </div>
    </div>
  );
}

function HealthItem({
  name,
  icon,
  status,
  details,
}: {
  name: string;
  icon: React.ReactNode;
  status: 'ok' | 'error' | 'unknown';
  details?: string;
}) {
  return (
    <div className="flex items-center justify-between p-3 bg-gray-50 dark:bg-white/[0.04] rounded-xl">
      <div className="flex items-center gap-3">
        <div className="text-gray-500 dark:text-gray-400">
          {icon}
        </div>
        <div>
          <p className="text-[15px] font-medium text-gray-900 dark:text-white">{name}</p>
          {details && <p className="text-[13px] text-gray-500 dark:text-gray-400">{details}</p>}
        </div>
      </div>
      <span
        className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[12px] font-medium rounded-full ${
          status === 'ok'
            ? 'bg-green-100 dark:bg-green-500/20 text-green-700 dark:text-green-400'
            : status === 'error'
            ? 'bg-red-100 dark:bg-red-500/20 text-red-700 dark:text-red-400'
            : 'bg-gray-100 dark:bg-white/[0.08] text-gray-600 dark:text-gray-400'
        }`}
      >
        {status === 'ok' ? (
          <>
            <CheckIcon />
            OK
          </>
        ) : status === 'error' ? (
          <>
            <XMarkIcon />
            Error
          </>
        ) : (
          'Unknown'
        )}
      </span>
    </div>
  );
}

function MemoryBar({
  label,
  used,
  total,
  description,
}: {
  label: string;
  used: number;
  total: number;
  description?: string;
}) {
  const percent = total > 0 ? (used / total) * 100 : 0;
  const formatBytes = (bytes: number) => {
    if (bytes >= 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`;
    if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
    if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${bytes} B`;
  };

  const getBarColor = () => {
    if (percent > 80) return 'bg-gradient-to-r from-red-500 to-red-400';
    if (percent > 60) return 'bg-gradient-to-r from-amber-500 to-amber-400';
    return 'bg-gradient-to-r from-blue-600 to-blue-500';
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-2">
        <span className="text-[14px] font-medium text-gray-900 dark:text-white">{label}</span>
        <span className="text-[13px] text-gray-500 dark:text-gray-400">
          {description || `${formatBytes(used)} / ${formatBytes(total)}`}
        </span>
      </div>
      <div className="w-full bg-gray-100 dark:bg-white/[0.08] rounded-full h-2">
        <div
          className={`h-2 rounded-full ${getBarColor()}`}
          style={{ width: `${Math.min(percent, 100)}%` }}
        />
      </div>
    </div>
  );
}

function QueueStat({
  label,
  value,
  highlight,
  color,
}: {
  label: string;
  value: number;
  highlight?: boolean;
  color?: 'green' | 'red';
}) {
  return (
    <div className={`p-3 rounded-xl ${highlight ? 'bg-blue-50 dark:bg-blue-500/10' : 'bg-gray-50 dark:bg-white/[0.04]'}`}>
      <p className="text-[12px] text-gray-500 dark:text-gray-400 mb-0.5">{label}</p>
      <p
        className={`text-[20px] font-semibold ${
          color === 'green'
            ? 'text-green-600 dark:text-green-400'
            : color === 'red'
            ? 'text-red-600 dark:text-red-400'
            : highlight
            ? 'text-blue-600 dark:text-blue-400'
            : 'text-gray-900 dark:text-white'
        }`}
      >
        {value.toLocaleString()}
      </p>
    </div>
  );
}

function InfoItem({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between py-2">
      <span className="text-[14px] text-gray-500 dark:text-gray-400">{label}</span>
      <span className="text-[14px] font-medium text-gray-900 dark:text-white">{value}</span>
    </div>
  );
}

function FeatureBadge({ name, enabled }: { name: string; enabled: boolean }) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[12px] font-medium rounded-full ${
        enabled
          ? 'bg-green-100 dark:bg-green-500/20 text-green-700 dark:text-green-400'
          : 'bg-gray-100 dark:bg-white/[0.08] text-gray-500 dark:text-gray-400'
      }`}
    >
      {enabled && <CheckIcon />}
      {name}
    </span>
  );
}
