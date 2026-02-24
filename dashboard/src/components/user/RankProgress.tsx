interface RankTier {
  emoji: string;
  name: string;
  minRep: number;
  maxRep: number;
}

const RANK_TIERS: RankTier[] = [
  { emoji: '🔰', name: 'Newcomer', minRep: 0, maxRep: 24 },
  { emoji: '📗', name: 'Regular', minRep: 25, maxRep: 99 },
  { emoji: '🥉', name: 'Bronze', minRep: 100, maxRep: 249 },
  { emoji: '🥈', name: 'Silver', minRep: 250, maxRep: 499 },
  { emoji: '🥇', name: 'Gold', minRep: 500, maxRep: 799 },
  { emoji: '🏆', name: 'Platinum', minRep: 800, maxRep: 1199 },
  { emoji: '💎', name: 'Diamond', minRep: 1200, maxRep: 1799 },
  { emoji: '👑', name: 'Master', minRep: 1800, maxRep: 2599 },
  { emoji: '⭐', name: 'Legend', minRep: 2600, maxRep: 3599 },
  { emoji: '🌟', name: 'Mythic', minRep: 3600, maxRep: 4999 },
  { emoji: '💫', name: 'Divine', minRep: 5000, maxRep: 6999 },
  { emoji: '♾️', name: 'Immortal', minRep: 7000, maxRep: Infinity },
];

function getCurrentTier(reputation: number): { current: RankTier; next: RankTier | null; progress: number } {
  for (let i = 0; i < RANK_TIERS.length; i++) {
    const tier = RANK_TIERS[i];
    if (reputation >= tier.minRep && reputation <= tier.maxRep) {
      const next = i < RANK_TIERS.length - 1 ? RANK_TIERS[i + 1] : null;
      const range = tier.maxRep - tier.minRep;
      const progress = range === Infinity ? 100 : ((reputation - tier.minRep) / (range + 1)) * 100;
      return { current: tier, next, progress };
    }
  }
  // Fallback
  return { current: RANK_TIERS[0], next: RANK_TIERS[1], progress: 0 };
}

interface RankProgressProps {
  reputation: number;
  rankName?: string;
  rankEmoji?: string;
}

export default function RankProgress({ reputation, rankName, rankEmoji }: RankProgressProps) {
  const { current, next, progress } = getCurrentTier(reputation);

  // Use provided values or fall back to calculated
  const displayEmoji = rankEmoji || current.emoji;
  const displayName = rankName || current.name;

  return (
    <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
      <h2 className="text-[17px] font-semibold mb-5 text-gray-900 dark:text-white">Rank & Reputation</h2>

      <div className="flex items-center gap-4 mb-5">
        <div className="w-14 h-14 bg-gradient-to-br from-amber-100 to-yellow-200 dark:from-amber-900/30 dark:to-yellow-800/30 rounded-2xl flex items-center justify-center text-2xl">
          {displayEmoji}
        </div>
        <div>
          <p className="text-[20px] font-bold text-gray-900 dark:text-white">{displayName}</p>
          <p className="text-[14px] text-gray-500 dark:text-gray-400">
            {reputation.toLocaleString()} reputation points
          </p>
        </div>
      </div>

      {/* Progress bar to next rank */}
      {next ? (
        <div>
          <div className="flex justify-between text-[12px] text-gray-500 dark:text-gray-400 mb-1.5">
            <span>{current.emoji} {current.name}</span>
            <span>{next.emoji} {next.name}</span>
          </div>
          <div className="h-2.5 bg-gray-100 dark:bg-white/[0.08] rounded-full overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-blue-400 to-blue-600 rounded-full transition-all duration-500"
              style={{ width: `${Math.min(progress, 100)}%` }}
            />
          </div>
          <p className="text-[12px] text-gray-400 dark:text-gray-500 mt-1.5">
            {(next.minRep - reputation).toLocaleString()} points until {next.name}
          </p>
        </div>
      ) : (
        <div className="p-3 bg-gradient-to-r from-amber-50 to-yellow-50 dark:from-amber-900/10 dark:to-yellow-900/10 rounded-xl">
          <p className="text-[13px] font-medium text-amber-700 dark:text-amber-400">
            Maximum rank achieved - Quota exempt
          </p>
        </div>
      )}
    </div>
  );
}
