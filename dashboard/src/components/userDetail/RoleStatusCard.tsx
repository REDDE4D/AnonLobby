// SPDX-FileCopyrightText: 2025-2026 REDDE4D and contributors
// SPDX-License-Identifier: ISC

import type { User, Role } from '../../types';
import type { UseMutationResult } from '@tanstack/react-query';

interface RoleStatusCardProps {
 user: User;
 sortedRoles: Role[];
 roleMutation: UseMutationResult<unknown, Error, { roleId: number }>;
 whitelistMutation: UseMutationResult<unknown, Error, { whitelisted: boolean }>;
}

export default function RoleStatusCard({
 user,
 sortedRoles,
 roleMutation,
 whitelistMutation,
}: RoleStatusCardProps) {
 return (
 <div className="glass-panel rounded-xl p-5">
 <h2 className="text-[14px] font-semibold mb-4 text-white uppercase tracking-wide">Role & Status</h2>
 <div className="space-y-4">
 <div>
 <label className="block text-[12px] font-medium text-slate-400 mb-1.5">Role</label>
 <select
 value={user.roleId ?? ''}
 onChange={(e) => roleMutation.mutate({ roleId: Number(e.target.value) })}
 className="w-full px-3 py-2.5 border border-white/[0.08] rounded-lg bg-white/[0.04] text-[14px] text-white focus:outline-none focus:ring-2 focus:ring-indigo-500/40 focus:border-indigo-500/30 transition-all"
 disabled={roleMutation.isPending}
 >
 {sortedRoles.map((r) => (
 <option key={r.id} value={r.id}>
 {r.emoji ? `${r.emoji} ` : ''}{r.name}
 {r.display_tag ? ` [${r.display_tag}]` : ''}
 {` (lvl ${r.hierarchy_level})`}
 </option>
 ))}
 </select>
 </div>
 <div className="flex items-center justify-between py-1">
 <span className="text-[14px] text-slate-400">Whitelisted</span>
 <button
 onClick={() =>
 whitelistMutation.mutate({ whitelisted: !user.isWhitelisted })
 }
 className={`px-3 py-1.5 rounded-lg text-[13px] font-medium border transition-all ${
 user.isWhitelisted
 ? 'bg-emerald-500/15 border-emerald-500/25 text-emerald-400'
 : 'bg-white/[0.04] border-white/[0.08] text-slate-400 hover:bg-white/[0.08]'
 }`}
 disabled={whitelistMutation.isPending}
 >
 {user.isWhitelisted ? 'Yes' : 'No'}
 </button>
 </div>
 </div>
 </div>
 );
}
