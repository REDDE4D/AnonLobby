// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import { useQuery } from '@tanstack/react-query';
import { getUserIntroduction } from '../../api/client';

interface IntroductionCardProps {
 userId: number;
}

export default function IntroductionCard({ userId }: IntroductionCardProps) {
 const { data, isLoading } = useQuery({
 queryKey: ['user-introduction', userId],
 queryFn: () => getUserIntroduction(userId),
 });

 if (isLoading) {
 return (
 <div className="glass-panel rounded-2xl p-6">
 <h2 className="text-[17px] font-semibold mb-5 text-[var(--color-text-primary)]">Introduction</h2>
 <div className="flex items-center justify-center py-4">
 <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-blue-600" />
 </div>
 </div>
 );
 }

 if (!data?.introduction) return null;

 const intro = data.introduction;

 return (
 <div className="glass-panel rounded-2xl p-6">
 <div className="flex items-center justify-between mb-5">
 <h2 className="text-[17px] font-semibold text-[var(--color-text-primary)]">Introduction</h2>
 <span className="text-[12px] text-[var(--color-text-tertiary)]">
 {intro.characterCount} chars
 </span>
 </div>

 <div className="p-4 bg-white/[0.02] rounded-xl">
 <p className="text-[14px] text-[var(--color-text-primary)] whitespace-pre-wrap leading-relaxed">
 {intro.text}
 </p>
 </div>

 <p className="text-[12px] text-[var(--color-text-tertiary)] mt-3">
 Submitted {new Date(intro.submittedAt).toLocaleDateString('en-US', {
 month: 'short', day: 'numeric', year: 'numeric',
 })}
 </p>
 </div>
 );
}
