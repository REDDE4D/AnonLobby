// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import React from 'react';

interface StatCardProps {
 title: string;
 value: string | number;
 icon?: React.ReactNode;
 subtitle?: string;
 trend?: 'up' | 'down' | 'neutral';
 trendValue?: string;
 className?: string;
 color?: 'blue' | 'green' | 'red' | 'orange' | 'purple' | 'gray';
}

const colorStyles = {
 blue: {
 iconBg: 'bg-blue-500/12',
 iconText: 'text-blue-400',
 },
 green: {
 iconBg: 'bg-emerald-500/12',
 iconText: 'text-emerald-400',
 },
 red: {
 iconBg: 'bg-red-500/12',
 iconText: 'text-red-400',
 },
 orange: {
 iconBg: 'bg-orange-500/12',
 iconText: 'text-orange-400',
 },
 purple: {
 iconBg: 'bg-violet-500/12',
 iconText: 'text-violet-400',
 },
 gray: {
 iconBg: 'bg-white/[0.06]',
 iconText: 'text-slate-400',
 },
};

function StatCard({
 title,
 value,
 icon,
 subtitle,
 trend,
 trendValue,
 className = '',
 color = 'blue',
}: StatCardProps) {
 const colors = colorStyles[color];

 return (
 <div
 className={`glass-panel rounded-xl p-3 ${className}`}
 >
 <div className="flex items-start justify-between">
 <div className="flex-1">
 <p className="text-[11px] font-medium text-slate-500 uppercase tracking-wider">
 {title}
 </p>
 <p className="mt-1.5 text-xl font-bold text-white tracking-tight">
 {value}
 </p>
 {subtitle && (
 <p className="mt-0.5 text-[13px] text-slate-500">{subtitle}</p>
 )}
 {trend && trendValue && (
 <div
 className={`mt-2 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold ${
 trend === 'up'
 ? 'bg-emerald-500/12 text-emerald-400'
 : trend === 'down'
 ? 'bg-red-500/12 text-red-400'
 : 'bg-white/[0.06] text-slate-400'
 }`}
 >
 {trend === 'up' && (
 <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 15.75l7.5-7.5 7.5 7.5" />
 </svg>
 )}
 {trend === 'down' && (
 <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M19.5 8.25l-7.5 7.5-7.5-7.5" />
 </svg>
 )}
 {trend === 'neutral' && (
 <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
 <path strokeLinecap="round" strokeLinejoin="round" d="M4.5 12h15" />
 </svg>
 )}
 <span>{trendValue}</span>
 </div>
 )}
 </div>
 {icon && (
 <div className={`p-2.5 rounded-lg ${colors.iconBg}`}>
 <div className={colors.iconText}>{icon}</div>
 </div>
 )}
 </div>
 </div>
 );
}

export default React.memo(StatCard);
