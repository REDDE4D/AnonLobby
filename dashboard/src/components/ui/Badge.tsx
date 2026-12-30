// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import React from 'react';

type BadgeVariant = 'success' | 'warning' | 'danger' | 'info' | 'neutral';
type BadgeSize = 'sm' | 'md';

interface BadgeProps {
 variant?: BadgeVariant;
 size?: BadgeSize;
 dot?: boolean;
 className?: string;
 children: React.ReactNode;
}

const variantClasses: Record<BadgeVariant, string> = {
 success: 'bg-emerald-500/12 text-emerald-400',
 warning: 'bg-amber-500/12 text-amber-400',
 danger: 'bg-red-500/12 text-red-400',
 info: 'bg-indigo-500/12 text-indigo-300',
 neutral: 'bg-white/[0.06] text-slate-400',
};

const dotColors: Record<BadgeVariant, string> = {
 success: 'bg-emerald-400 shadow-[0_0_4px_rgba(52,211,153,0.6)]',
 warning: 'bg-amber-400 shadow-[0_0_4px_rgba(251,191,36,0.6)]',
 danger: 'bg-red-400 shadow-[0_0_4px_rgba(248,113,113,0.6)]',
 info: 'bg-indigo-400 shadow-[0_0_4px_rgba(129,140,248,0.6)]',
 neutral: 'bg-slate-400',
};

const sizeClasses: Record<BadgeSize, string> = {
 sm: 'px-2 py-0.5 text-[11px]',
 md: 'px-2.5 py-1 text-[12px]',
};

function Badge({
 variant = 'neutral',
 size = 'sm',
 dot = false,
 className = '',
 children,
}: BadgeProps) {
 return (
 <span
 className={`inline-flex items-center gap-1.5 font-medium rounded-full ${variantClasses[variant]} ${sizeClasses[size]} ${className}`}
 >
 {dot && <span className={`w-1.5 h-1.5 rounded-full ${dotColors[variant]}`} />}
 {children}
 </span>
 );
}

export default React.memo(Badge);
