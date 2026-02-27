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
    <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
      <h2 className="text-[17px] font-semibold mb-5 text-gray-900 dark:text-white">Role & Status</h2>
      <div className="space-y-5">
        <div>
          <label className="block text-[13px] text-gray-500 dark:text-gray-400 mb-2">Role</label>
          <select
            value={user.roleId ?? ''}
            onChange={(e) => roleMutation.mutate({ roleId: Number(e.target.value) })}
            className="w-full px-4 py-2.5 border border-black/[0.08] dark:border-white/[0.12] rounded-xl bg-white dark:bg-[#2c2c2e] text-[15px] text-gray-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500/40"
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
        <div className="flex items-center justify-between">
          <span className="text-[15px] text-gray-600 dark:text-gray-300">Whitelisted</span>
          <button
            onClick={() =>
              whitelistMutation.mutate({ whitelisted: !user.isWhitelisted })
            }
            className={`px-4 py-2 rounded-xl text-[14px] font-medium transition-colors ${
              user.isWhitelisted
                ? 'bg-green-500/10 text-green-600 dark:text-green-400'
                : 'bg-gray-100 dark:bg-white/[0.08] text-gray-600 dark:text-gray-400'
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
