// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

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
 <div className="glass-panel rounded-2xl p-6">
 <h2 className="text-[17px] font-semibold mb-5 text-[var(--color-text-primary)]">Weekly Quota</h2>

 {isWhitelisted ? (
 <div className="p-3 bg-green-500/10 rounded-xl">
 <p className="text-[14px] font-medium text-green-400">
 Whitelisted - Quota exempt
 </p>
 </div>
 ) : (
 <div>
 <div className="flex items-end justify-between mb-2">
 <div>
 <span className="text-2xl md:text-[28px] font-bold tabular-nums text-[var(--color-text-primary)]">
 {weeklyMediaCount}
 </span>
 <span className="text-[15px] text-[var(--color-text-tertiary)] ml-1">
 / {weeklyMediaRequired}
 </span>
 </div>
 <span className={`text-[13px] font-medium px-2.5 py-1 rounded-lg ${
 isMet
 ? 'bg-green-500/15 text-green-400'
 : 'bg-orange-500/15 text-orange-400'
 }`}>
 {isMet ? 'Met' : 'In progress'}
 </span>
 </div>

 <div className="h-3 bg-[var(--color-surface-tertiary)] rounded-full overflow-hidden">
 <div
 className={`h-full rounded-full transition-all duration-500 ${
 isMet
 ? 'bg-gradient-to-r from-green-400 to-green-600'
 : 'bg-gradient-to-r from-orange-400 to-orange-600'
 }`}
 style={{ width: `${percentage}%` }}
 />
 </div>

 <p className="text-[12px] text-[var(--color-text-tertiary)] mt-2">
 {isMet
 ? `${weeklyMediaCount - weeklyMediaRequired} over requirement`
 : `${weeklyMediaRequired - weeklyMediaCount} more media needed this week`}
 </p>
 </div>
 )}
 </div>
 );
}
