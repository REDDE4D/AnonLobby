import type { ExtendedStats } from '../../types';

interface SocialStatsProps {
  extendedStats?: ExtendedStats;
}

function RatioBar({ given, received, label }: { given: number; received: number; label: string }) {
  const total = given + received;
  const givenPct = total > 0 ? (given / total) * 100 : 50;

  return (
    <div>
      <div className="flex items-center justify-between mb-1.5">
        <span className="text-[12px] font-medium text-gray-500 dark:text-gray-400">{label}</span>
        <span className="text-[12px] tabular-nums text-gray-400 dark:text-gray-500">
          {given} given / {received} received
        </span>
      </div>
      <div className="flex h-2.5 rounded-full overflow-hidden bg-gray-100 dark:bg-white/[0.08]">
        <div
          className="bg-blue-500 dark:bg-blue-400 transition-all duration-500"
          style={{ width: `${givenPct}%` }}
        />
        <div
          className="bg-purple-500 dark:bg-purple-400 transition-all duration-500"
          style={{ width: `${100 - givenPct}%` }}
        />
      </div>
      <div className="flex justify-between mt-1">
        <span className="text-[11px] text-blue-600 dark:text-blue-400">Given</span>
        <span className="text-[11px] text-purple-600 dark:text-purple-400">Received</span>
      </div>
    </div>
  );
}

export default function SocialStats({ extendedStats }: SocialStatsProps) {
  if (!extendedStats) return null;

  return (
    <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
      <h2 className="text-[17px] font-semibold mb-5 text-gray-900 dark:text-white">Social</h2>

      {/* Followers / Following */}
      <div className="flex gap-6 mb-6">
        <div>
          <p className="text-2xl font-bold tabular-nums text-gray-900 dark:text-white">
            {extendedStats.followersCount}
          </p>
          <p className="text-[12px] text-gray-500 dark:text-gray-400">Followers</p>
        </div>
        <div>
          <p className="text-2xl font-bold tabular-nums text-gray-900 dark:text-white">
            {extendedStats.followingCount}
          </p>
          <p className="text-[12px] text-gray-500 dark:text-gray-400">Following</p>
        </div>
      </div>

      {/* Likes Ratio */}
      <div className="space-y-5">
        <RatioBar
          given={extendedStats.likesGiven}
          received={extendedStats.likesReceived}
          label="Likes"
        />
        <RatioBar
          given={extendedStats.dislikesGiven}
          received={extendedStats.dislikesReceived}
          label="Dislikes"
        />
      </div>
    </div>
  );
}
