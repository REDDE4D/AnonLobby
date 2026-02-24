import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getUserFlags } from '../../api/client';

interface UserFlagsProps {
  userId: number;
}

export default function UserFlags({ userId }: UserFlagsProps) {
  const [tab, setTab] = useState<'against' | 'created'>('against');

  const { data, isLoading } = useQuery({
    queryKey: ['user-flags', userId],
    queryFn: () => getUserFlags(userId),
  });

  if (isLoading) {
    return (
      <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
        <h2 className="text-[17px] font-semibold mb-5 text-gray-900 dark:text-white">Flags</h2>
        <div className="animate-pulse space-y-3">
          <div className="h-4 bg-gray-200 dark:bg-white/10 rounded w-1/2" />
          <div className="h-4 bg-gray-200 dark:bg-white/10 rounded w-2/3" />
        </div>
      </div>
    );
  }

  const flagsAgainst = data?.flagsAgainst || [];
  const flagsCreated = data?.flagsCreated || [];
  const currentFlags = tab === 'against' ? flagsAgainst : flagsCreated;

  const statusColors: Record<string, string> = {
    open: 'bg-red-100 dark:bg-red-500/20 text-red-700 dark:text-red-400',
    resolved: 'bg-green-100 dark:bg-green-500/20 text-green-700 dark:text-green-400',
    dismissed: 'bg-gray-100 dark:bg-gray-500/20 text-gray-700 dark:text-gray-400',
  };

  return (
    <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
      <h2 className="text-[17px] font-semibold mb-4 text-gray-900 dark:text-white">Flags</h2>

      {/* Tab switcher */}
      <div className="flex gap-1 p-1 bg-gray-100 dark:bg-white/[0.06] rounded-xl mb-4">
        <button
          onClick={() => setTab('against')}
          className={`flex-1 px-3 py-2 text-[13px] font-medium rounded-lg transition-all ${
            tab === 'against'
              ? 'bg-white dark:bg-[#2c2c2e] text-gray-900 dark:text-white shadow-sm'
              : 'text-gray-500 dark:text-gray-400'
          }`}
        >
          Against ({flagsAgainst.length})
        </button>
        <button
          onClick={() => setTab('created')}
          className={`flex-1 px-3 py-2 text-[13px] font-medium rounded-lg transition-all ${
            tab === 'created'
              ? 'bg-white dark:bg-[#2c2c2e] text-gray-900 dark:text-white shadow-sm'
              : 'text-gray-500 dark:text-gray-400'
          }`}
        >
          Created ({flagsCreated.length})
        </button>
      </div>

      {currentFlags.length === 0 ? (
        <p className="text-[13px] text-gray-400 dark:text-gray-500 italic py-2">
          {tab === 'against' ? 'No flags against this user' : 'No flags created by this user'}
        </p>
      ) : (
        <div className="space-y-2 max-h-64 overflow-y-auto">
          {currentFlags.map((flag) => (
            <div key={flag.id} className="p-3 bg-gray-50 dark:bg-white/[0.04] rounded-xl">
              <div className="flex items-center gap-2 mb-1">
                <span className={`px-2 py-0.5 text-[11px] font-medium rounded-md ${statusColors[flag.status] || statusColors.open}`}>
                  {flag.status}
                </span>
                <span className="text-[11px] text-gray-400 dark:text-gray-500">
                  #{flag.id}
                </span>
                <span className="text-[11px] text-gray-400 dark:text-gray-500">
                  {new Date(flag.createdAt).toLocaleDateString()}
                </span>
              </div>
              {flag.reason && (
                <p className="text-[13px] text-gray-700 dark:text-gray-300">{flag.reason}</p>
              )}
              {tab === 'against' && flag.reporterAlias && (
                <p className="text-[12px] text-gray-400 dark:text-gray-500 mt-1">
                  By: {flag.reporterAlias}
                </p>
              )}
              {tab === 'created' && flag.flaggedAlias && (
                <p className="text-[12px] text-gray-400 dark:text-gray-500 mt-1">
                  Against: {flag.flaggedAlias}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
