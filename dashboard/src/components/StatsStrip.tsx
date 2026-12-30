// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { useBot } from '../context/BotContext';
import { getStatsOverview } from '../api/client';

function formatValue(n: number): string {
  if (n >= 1000) {
    return (n / 1000).toFixed(1).replace(/\.0$/, '') + 'K';
  }
  return String(n);
}

interface MetricProps {
  icon: React.ReactNode;
  iconBg: string;
  value: string;
  valueColor: string;
  label: string;
}

function Metric({ icon, iconBg, value, valueColor, label }: MetricProps) {
  return (
    <div className="flex items-center gap-2.5 px-4 py-2.5">
      <div
        className={`flex items-center justify-center rounded-lg ${iconBg} shrink-0`}
        style={{ width: 32, height: 32 }}
      >
        {icon}
      </div>
      <div className="flex flex-col leading-none">
        <span className={`text-[16px] font-bold leading-none ${valueColor}`}>{value}</span>
        <span className="text-[10px] text-white/40 mt-0.5 leading-none">{label}</span>
      </div>
    </div>
  );
}

function StatsStrip() {
  const { currentBot } = useBot();

  const { data } = useQuery({
    queryKey: ['stats-overview', currentBot?.id],
    queryFn: getStatsOverview,
    enabled: !!currentBot,
    refetchInterval: 30000,
  });

  const totalUsers = data?.users.total ?? 0;
  const activeNow = data?.users.active ?? 0;
  const pending = data?.pendingApprovals ?? 0;
  const openFlags = data?.openFlags ?? 0;
  const mediaToday = data?.media.today ?? 0;

  return (
    <div className="flex items-center border-b border-white/[0.06] bg-white/[0.04] overflow-x-auto">
      <Metric
        iconBg="bg-indigo-500/20"
        icon={
          <svg className="text-indigo-400" width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
            <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
            <circle cx="9" cy="7" r="4" />
            <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
            <path d="M16 3.13a4 4 0 0 1 0 7.75" />
          </svg>
        }
        value={formatValue(totalUsers)}
        valueColor="text-white"
        label="Total Users"
      />

      <div className="w-px bg-white/[0.06] self-stretch" />

      <Metric
        iconBg="bg-emerald-500/20"
        icon={
          <svg className="text-emerald-400" width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="10" />
            <circle cx="12" cy="12" r="3" fill="currentColor" />
          </svg>
        }
        value={formatValue(activeNow)}
        valueColor="text-emerald-400"
        label="Active Now"
      />

      <div className="w-px bg-white/[0.06] self-stretch" />

      <Metric
        iconBg="bg-orange-500/20"
        icon={
          <svg className="text-orange-400" width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="10" />
            <line x1="12" y1="8" x2="12" y2="12" />
            <line x1="12" y1="16" x2="12.01" y2="16" />
          </svg>
        }
        value={formatValue(pending)}
        valueColor="text-orange-400"
        label="Pending"
      />

      <div className="w-px bg-white/[0.06] self-stretch" />

      <Metric
        iconBg="bg-red-500/20"
        icon={
          <svg className="text-red-400" width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 3l18 18" />
            <path d="M10.585 10.587a2 2 0 0 0 2.829 2.828" />
            <path d="M7.362 7.561C5.68 8.74 4.279 10.42 3.458 12c1.65 3.37 5.12 6 8.542 6 1.358 0 2.66-.374 3.822-.976" />
            <path d="M14.897 14.899C13.951 15.59 12.998 16 12 16" />
            <path d="M12 8c3.422 0 6.892 2.63 8.542 6-.408.83-.99 1.67-1.694 2.438" />
          </svg>
        }
        value={formatValue(openFlags)}
        valueColor="text-red-400"
        label="Open Flags"
      />

      <div className="w-px bg-white/[0.06] self-stretch" />

      <Metric
        iconBg="bg-cyan-500/20"
        icon={
          <svg className="text-cyan-400" width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
            <circle cx="8.5" cy="8.5" r="1.5" />
            <polyline points="21 15 16 10 5 21" />
          </svg>
        }
        value={formatValue(mediaToday)}
        valueColor="text-cyan-400"
        label="Media Today"
      />
    </div>
  );
}

export default React.memo(StatsStrip);
