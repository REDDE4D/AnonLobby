// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import type { User, Role, TelegramInfo } from '../../types';

function getAccountAge(joinedAt: string): string {
 const joined = new Date(joinedAt);
 const now = new Date();
 const diffMs = now.getTime() - joined.getTime();
 const days = Math.floor(diffMs / (1000 * 60 * 60 * 24));
 if (days < 1) return 'Today';
 if (days === 1) return '1 day';
 if (days < 30) return `${days} days`;
 const months = Math.floor(days / 30);
 if (months === 1) return '1 month';
 if (months < 12) return `${months} months`;
 const years = Math.floor(months / 12);
 const remainingMonths = months % 12;
 if (remainingMonths === 0) return `${years} year${years > 1 ? 's' : ''}`;
 return `${years}y ${remainingMonths}m`;
}

interface UserDetailHeaderProps {
 user: User;
 userRole?: Role;
 telegramInfo?: TelegramInfo;
 onBack: () => void;
}

export default function UserDetailHeader({ user, userRole, telegramInfo, onBack }: UserDetailHeaderProps) {
 return (
 <div className="flex items-center gap-3 sm:gap-6">
 <button
 onClick={onBack}
 className="p-2 -ml-2 text-slate-500 hover:text-slate-200 hover:bg-white/[0.05] rounded-lg transition-all"
 >
 <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
 </svg>
 </button>
 <div className="flex items-center gap-4 flex-1">
 {telegramInfo?.profilePhotoUrl ? (
 <img
 src={telegramInfo.profilePhotoUrl}
 alt={user.alias || 'User'}
 className="w-14 h-14 rounded-xl object-cover ring-1 ring-white/[0.1]"
 />
 ) : (
 <div className="w-14 h-14 bg-gradient-to-br from-indigo-500 to-violet-600 rounded-xl flex items-center justify-center text-white text-xl font-semibold ring-1 ring-white/[0.1]">
 {user.alias?.charAt(0).toUpperCase() || '?'}
 </div>
 )}
 <div className="flex-1">
 <div className="flex items-center gap-2.5 flex-wrap">
 <h1 className="text-[22px] md:text-[26px] font-semibold tracking-tight text-white">
 {user.stats?.rankEmoji} {user.alias}
 </h1>
 {/* Role badge */}
 <span
 className={`px-2 py-0.5 text-[11px] font-semibold rounded-md border ${
 userRole?.color
 ? ''
 : user.role === 'admin'
 ? 'bg-violet-500/15 border-violet-500/25 text-violet-400'
 : user.role === 'mod'
 ? 'bg-blue-500/15 border-blue-500/25 text-blue-400'
 : 'bg-white/[0.06] border-white/[0.1] text-slate-400'
 }`}
 style={userRole?.color ? {
 backgroundColor: `${userRole.color}1A`,
 borderColor: `${userRole.color}33`,
 color: userRole.color,
 } : undefined}
 >
 {userRole?.emoji && `${userRole.emoji} `}
 {userRole?.display_tag || userRole?.name || user.role}
 </span>
 {user.isWhitelisted && (
 <span className="px-2 py-0.5 text-[11px] font-semibold rounded-md bg-emerald-500/15 border border-emerald-500/25 text-emerald-400">
 Whitelisted
 </span>
 )}
 {user.isBanned && (
 <span className="px-2 py-0.5 text-[11px] font-semibold rounded-md bg-red-500/15 border border-red-500/25 text-red-400">
 Banned
 </span>
 )}
 {user.activeMute && (
 <span className="px-2 py-0.5 text-[11px] font-semibold rounded-md bg-orange-500/15 border border-orange-500/25 text-orange-400">
 Muted
 </span>
 )}
 </div>
 <p className="text-[14px] text-slate-500 mt-0.5">
 {user.joinedAt ? `Member for ${getAccountAge(user.joinedAt)}` : 'Join date unknown'}
 {user.lastActiveAt && ` · Last active ${new Date(user.lastActiveAt).toLocaleDateString()}`}
 </p>
 </div>
 </div>
 </div>
 );
}
