// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import type { User } from '../../types';
import type { UseMutationResult } from '@tanstack/react-query';

interface ModerationActionsProps {
 user: User;
 unbanMutation: UseMutationResult<unknown, Error, void>;
 unmuteMutation: UseMutationResult<unknown, Error, void>;
 onShowWarnModal: () => void;
 onShowMuteModal: () => void;
 onShowBanModal: () => void;
}

export default function ModerationActions({
 user,
 unbanMutation,
 unmuteMutation,
 onShowWarnModal,
 onShowMuteModal,
 onShowBanModal,
}: ModerationActionsProps) {
 return (
 <div className="glass-panel rounded-xl p-5">
 <h2 className="text-[14px] font-semibold mb-4 text-white uppercase tracking-wide">Actions</h2>
 <div className="space-y-2">
 {user.isBanned ? (
 <button
 onClick={() => unbanMutation.mutate()}
 className="w-full flex items-center gap-3 px-3 py-2.5 bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 rounded-lg hover:bg-emerald-500/20 transition-all text-[14px] font-medium"
 disabled={unbanMutation.isPending}
 >
 <div className="w-7 h-7 bg-emerald-500/15 rounded-md flex items-center justify-center">
 <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
 </svg>
 </div>
 Unban User
 </button>
 ) : (
 <>
 <button
 onClick={onShowWarnModal}
 className="w-full flex items-center gap-3 px-3 py-2.5 bg-white/[0.04] border border-white/[0.08] rounded-lg hover:bg-orange-500/10 hover:border-orange-500/20 transition-all group"
 >
 <div className="w-7 h-7 bg-orange-500/10 rounded-md flex items-center justify-center">
 <svg className="w-3.5 h-3.5 text-orange-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
 </svg>
 </div>
 <span className="text-[14px] font-medium text-slate-300 group-hover:text-orange-300 transition-colors">Warn</span>
 </button>
 {user.activeMute ? (
 <button
 onClick={() => unmuteMutation.mutate()}
 className="w-full flex items-center gap-3 px-3 py-2.5 bg-white/[0.04] border border-white/[0.08] rounded-lg hover:bg-blue-500/10 hover:border-blue-500/20 transition-all group"
 disabled={unmuteMutation.isPending}
 >
 <div className="w-7 h-7 bg-blue-500/10 rounded-md flex items-center justify-center">
 <svg className="w-3.5 h-3.5 text-blue-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.536 8.464a5 5 0 010 7.072m2.828-9.9a9 9 0 010 12.728M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z" />
 </svg>
 </div>
 <span className="text-[14px] font-medium text-slate-300 group-hover:text-blue-300 transition-colors">Unmute</span>
 </button>
 ) : (
 <button
 onClick={onShowMuteModal}
 className="w-full flex items-center gap-3 px-3 py-2.5 bg-white/[0.04] border border-white/[0.08] rounded-lg hover:bg-blue-500/10 hover:border-blue-500/20 transition-all group"
 >
 <div className="w-7 h-7 bg-blue-500/10 rounded-md flex items-center justify-center">
 <svg className="w-3.5 h-3.5 text-blue-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z" />
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 14l2-2m0 0l2-2m-2 2l-2-2m2 2l2 2" />
 </svg>
 </div>
 <span className="text-[14px] font-medium text-slate-300 group-hover:text-blue-300 transition-colors">Mute</span>
 </button>
 )}
 <button
 onClick={onShowBanModal}
 className="w-full flex items-center gap-3 px-3 py-2.5 bg-white/[0.04] border border-white/[0.08] rounded-lg hover:bg-red-500/10 hover:border-red-500/20 transition-all group"
 >
 <div className="w-7 h-7 bg-red-500/10 rounded-md flex items-center justify-center">
 <svg className="w-3.5 h-3.5 text-red-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
 <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636" />
 </svg>
 </div>
 <span className="text-[14px] font-medium text-slate-300 group-hover:text-red-300 transition-colors">Ban</span>
 </button>
 </>
 )}
 </div>
 {user.activeMute && (
 <div className="mt-4 p-3 bg-blue-500/10 border border-blue-500/20 rounded-lg">
 <p className="text-[13px] text-blue-400 font-medium">
 Muted until: {new Date(user.activeMute.mutedUntil).toLocaleString()}
 </p>
 <p className="text-[12px] text-blue-400/70 mt-0.5">{user.activeMute.reason}</p>
 </div>
 )}
 </div>
 );
}
