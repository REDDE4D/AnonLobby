// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

export function MatchBadge({ score, showLabel }: { score: number; showLabel?: boolean }) {
 const pct = Math.round(score * 100);
 const colorClass =
 score >= 0.6
 ? 'bg-green-500/15 text-green-400'
 : score >= 0.3
 ? 'bg-amber-500/15 text-amber-400'
 : 'bg-[var(--color-surface-tertiary)] text-[var(--color-text-secondary)]';

 return (
 <span className={`px-1.5 py-0.5 text-[10px] font-medium rounded shrink-0 ${colorClass}`}>
 {pct}%{showLabel ? ' match' : ''}
 </span>
 );
}
