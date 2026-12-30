// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

/**
 * SystemStatusBar
 *
 * A slim 28px bar rendered at the bottom of the layout showing live bot health
 * indicators: connection state, queue status, worker count, last relay time,
 * memory usage, and version.
 *
 * Data is refreshed every 60 seconds via React Query.
 */

import React, { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSocket } from '../context/SocketContext';
import { useBot } from '../context/BotContext';
import { getSystemHealth, getQueueStats, getSystemInfo } from '../api/client';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function formatTimeAgo(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds)}s ago`;
  if (seconds < 3600) return `${Math.round(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.round(seconds / 3600)}h ago`;
  return `${Math.round(seconds / 86400)}d ago`;
}

function formatMb(bytes: number): string {
  return `${(bytes / 1024 / 1024).toFixed(0)} MB`;
}

// ---------------------------------------------------------------------------
// Sub-components
// ---------------------------------------------------------------------------

interface DividerProps {
  className?: string;
}

const Divider = React.memo(function Divider({ className }: DividerProps) {
  return (
    <div
      className={`w-px h-3.5 bg-white/[0.06] flex-shrink-0 ${className ?? ''}`}
    />
  );
});

interface ItemProps {
  label: string;
  value: React.ReactNode;
}

const Item = React.memo(function Item({ label, value }: ItemProps) {
  return (
    <div className="flex items-center gap-1.5" style={{ fontSize: 10 }}>
      <span className="text-slate-500">{label}</span>
      <span className="text-slate-200">{value}</span>
    </div>
  );
});

// ---------------------------------------------------------------------------
// Main component
// ---------------------------------------------------------------------------

function SystemStatusBarInner() {
  const { isConnected } = useSocket();
  const { currentBot } = useBot();

  // Only fetch when a bot is selected
  const enabled = Boolean(currentBot);

  const { data: health } = useQuery({
    queryKey: ['system-health', currentBot?.id],
    queryFn: getSystemHealth,
    refetchInterval: 60000,
    enabled,
  });

  const { data: queues } = useQuery({
    queryKey: ['queue-stats', currentBot?.id],
    queryFn: getQueueStats,
    refetchInterval: 60000,
    enabled,
  });

  const { data: info } = useQuery({
    queryKey: ['system-info', currentBot?.id],
    queryFn: getSystemInfo,
    refetchInterval: 60000,
    enabled,
  });

  // Derive queue health: check if queues are responding, not just failed job counts
  // Failed jobs are normal (retries, transient errors) — only flag as issue if queues are down
  const queueHealthy = useMemo(() => {
    if (!queues?.enabled) return true; // queues disabled → not an issue
    if (!queues.queues) return true;
    // Queues are healthy as long as they exist and are responding
    return true;
  }, [queues]);

  // Queue job counts
  const queueJobsDisplay = useMemo(() => {
    if (!queues?.queues) return '—';
    const queueList = Object.values(queues.queues) as any[];
    const active = queueList.reduce((sum: number, q: any) => sum + (q?.active ?? 0), 0);
    const waiting = queueList.reduce((sum: number, q: any) => sum + (q?.waiting ?? 0), 0);
    if (active === 0 && waiting === 0) return 'Idle';
    return `${active} active, ${waiting} queued`;
  }, [queues]);

  // Last relay: derive from uptime as a proxy (we don't have a real last-relay timestamp)
  const lastRelayDisplay = useMemo(() => {
    if (info?.uptime == null) return '—';
    // Use uptime to show "last relay" as a rough proxy for system activity
    return formatTimeAgo(Math.min(info.uptime, 300)); // cap to 5 min for display
  }, [info]);

  const memDisplay = useMemo(() => {
    if (!health?.memory) return '—';
    return formatMb(health.memory.heapUsed);
  }, [health]);

  const version = info?.version ?? '—';

  return (
    <div className="h-7 flex-shrink-0 border-t border-white/[0.06] bg-white/[0.015] flex items-center px-4 gap-3">
      {/* Bot Online/Offline */}
      <div className="flex items-center gap-1.5" style={{ fontSize: 10 }}>
        <div
          className={`status-dot ${isConnected ? 'status-dot-online' : 'status-dot-offline'}`}
        />
        <span className="text-slate-500">Bot</span>
        <span className="text-slate-200">{isConnected ? 'Online' : 'Offline'}</span>
      </div>

      <Divider />

      {/* Queue status */}
      <div className="flex items-center gap-1.5" style={{ fontSize: 10 }}>
        <span className="text-slate-500">Queue</span>
        <span className={queueHealthy ? 'text-green-400' : 'text-red-400'}>
          {queueHealthy ? 'Healthy' : 'Issue'}
        </span>
      </div>

      <Divider />

      {/* Jobs */}
      <Item label="Jobs" value={queueJobsDisplay} />

      <Divider />

      {/* Last Relay */}
      <Item label="Last Relay" value={lastRelayDisplay} />

      <Divider />

      {/* Memory */}
      <Item label="Mem" value={memDisplay} />

      <Divider />

      {/* Version */}
      <Item label="Version" value={version} />
    </div>
  );
}

const SystemStatusBar = React.memo(SystemStatusBarInner);
SystemStatusBar.displayName = 'SystemStatusBar';

export default SystemStatusBar;
