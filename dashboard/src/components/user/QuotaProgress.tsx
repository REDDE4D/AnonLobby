interface QuotaProgressProps {
  weeklyMediaCount: number;
  weeklyMediaRequired: number;
  isWhitelisted: boolean;
}

export default function QuotaProgress({
  weeklyMediaCount,
  weeklyMediaRequired,
  isWhitelisted,
}: QuotaProgressProps) {
  const percentage = weeklyMediaRequired > 0
    ? Math.min((weeklyMediaCount / weeklyMediaRequired) * 100, 100)
    : 100;

  const isMet = weeklyMediaCount >= weeklyMediaRequired;

  return (
    <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
      <h2 className="text-[17px] font-semibold mb-5 text-gray-900 dark:text-white">Weekly Quota</h2>

      {isWhitelisted ? (
        <div className="p-3 bg-green-50 dark:bg-green-500/10 rounded-xl">
          <p className="text-[14px] font-medium text-green-700 dark:text-green-400">
            Whitelisted - Quota exempt
          </p>
        </div>
      ) : (
        <div>
          <div className="flex items-end justify-between mb-2">
            <div>
              <span className="text-2xl md:text-[28px] font-bold tabular-nums text-gray-900 dark:text-white">
                {weeklyMediaCount}
              </span>
              <span className="text-[15px] text-gray-400 dark:text-gray-500 ml-1">
                / {weeklyMediaRequired}
              </span>
            </div>
            <span className={`text-[13px] font-medium px-2.5 py-1 rounded-lg ${
              isMet
                ? 'bg-green-100 dark:bg-green-500/15 text-green-700 dark:text-green-400'
                : 'bg-orange-100 dark:bg-orange-500/15 text-orange-700 dark:text-orange-400'
            }`}>
              {isMet ? 'Met' : 'In progress'}
            </span>
          </div>

          <div className="h-3 bg-gray-100 dark:bg-white/[0.08] rounded-full overflow-hidden">
            <div
              className={`h-full rounded-full transition-all duration-500 ${
                isMet
                  ? 'bg-gradient-to-r from-green-400 to-green-600'
                  : 'bg-gradient-to-r from-orange-400 to-orange-600'
              }`}
              style={{ width: `${percentage}%` }}
            />
          </div>

          <p className="text-[12px] text-gray-400 dark:text-gray-500 mt-2">
            {isMet
              ? `${weeklyMediaCount - weeklyMediaRequired} over requirement`
              : `${weeklyMediaRequired - weeklyMediaCount} more media needed this week`}
          </p>
        </div>
      )}
    </div>
  );
}
