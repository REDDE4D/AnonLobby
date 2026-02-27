import type { User } from '../../types';

interface UserStatisticsProps {
  user: User;
}

export default function UserStatistics({ user }: UserStatisticsProps) {
  if (!user.stats) return null;

  const mediaByType = user.stats.mediaByType || {};
  const mediaTypes = Object.entries(mediaByType).filter(([, count]) => count > 0);

  return (
    <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
      <h2 className="text-[17px] font-semibold mb-5 text-gray-900 dark:text-white">Statistics</h2>
      <dl className="grid grid-cols-2 md:grid-cols-4 gap-5">
        <div className="bg-gray-50 dark:bg-white/[0.04] rounded-xl p-4">
          <dt className="text-[13px] text-gray-500 dark:text-gray-400 mb-1">Total Messages</dt>
          <dd className="text-[24px] font-semibold tracking-tight text-gray-900 dark:text-white">{user.stats.totalMessages}</dd>
        </div>
        <div className="bg-gray-50 dark:bg-white/[0.04] rounded-xl p-4">
          <dt className="text-[13px] text-gray-500 dark:text-gray-400 mb-1">Total Media</dt>
          <dd className="text-[24px] font-semibold tracking-tight text-gray-900 dark:text-white">{user.stats.totalMedia}</dd>
        </div>
        <div className="bg-gray-50 dark:bg-white/[0.04] rounded-xl p-4">
          <dt className="text-[13px] text-gray-500 dark:text-gray-400 mb-1">Reputation</dt>
          <dd className="text-[24px] font-semibold tracking-tight text-gray-900 dark:text-white">{user.reputation}</dd>
        </div>
        <div className="bg-orange-50 dark:bg-orange-500/10 rounded-xl p-4">
          <dt className="text-[13px] text-gray-500 dark:text-gray-400 mb-1">Warnings</dt>
          <dd className="text-[24px] font-semibold tracking-tight text-orange-600 dark:text-orange-400">
            {user.stats.warningsCount}
          </dd>
        </div>
      </dl>

      {/* Media Breakdown */}
      {mediaTypes.length > 0 && (
        <div className="mt-5 pt-5 border-t border-gray-100 dark:border-white/[0.06]">
          <h3 className="text-[13px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-3">Media Breakdown</h3>
          <div className="flex flex-wrap gap-2">
            {mediaTypes.map(([type, count]) => (
              <div key={type} className="flex items-center gap-2 px-3 py-2 bg-gray-50 dark:bg-white/[0.04] rounded-lg">
                <span className="text-[13px] text-gray-500 dark:text-gray-400 capitalize">{type}</span>
                <span className="text-[14px] font-semibold text-gray-900 dark:text-white">{count}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
