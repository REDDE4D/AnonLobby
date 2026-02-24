import { useQuery } from '@tanstack/react-query';
import { getUserBlocks } from '../../api/client';

interface BlockListProps {
  userId: number;
}

export default function BlockList({ userId }: BlockListProps) {
  const { data, isLoading } = useQuery({
    queryKey: ['user-blocks', userId],
    queryFn: () => getUserBlocks(userId),
  });

  if (isLoading) {
    return (
      <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
        <h2 className="text-[17px] font-semibold mb-5 text-gray-900 dark:text-white">Block Relationships</h2>
        <div className="animate-pulse space-y-3">
          <div className="h-4 bg-gray-200 dark:bg-white/10 rounded w-1/2" />
          <div className="h-4 bg-gray-200 dark:bg-white/10 rounded w-1/3" />
        </div>
      </div>
    );
  }

  const blocking = data?.blocking || [];
  const blockedBy = data?.blockedBy || [];

  return (
    <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
      <h2 className="text-[17px] font-semibold mb-5 text-gray-900 dark:text-white">Block Relationships</h2>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Users this person blocks */}
        <div>
          <h3 className="text-[13px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-3">
            Blocking ({blocking.length})
          </h3>
          {blocking.length === 0 ? (
            <p className="text-[13px] text-gray-400 dark:text-gray-500 italic">Not blocking anyone</p>
          ) : (
            <div className="space-y-1.5 max-h-48 overflow-y-auto">
              {blocking.map((user) => (
                <div key={user.userId} className="flex items-center gap-2 px-3 py-2 bg-gray-50 dark:bg-white/[0.04] rounded-lg">
                  <div className="w-6 h-6 rounded-full bg-red-100 dark:bg-red-500/20 flex items-center justify-center text-[10px] font-bold text-red-600 dark:text-red-400">
                    {user.alias?.[0]?.toUpperCase() || '?'}
                  </div>
                  <span className="text-[13px] text-gray-900 dark:text-white font-medium truncate">
                    {user.alias}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Users who block this person */}
        <div>
          <h3 className="text-[13px] font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wider mb-3">
            Blocked By ({blockedBy.length})
          </h3>
          {blockedBy.length === 0 ? (
            <p className="text-[13px] text-gray-400 dark:text-gray-500 italic">Not blocked by anyone</p>
          ) : (
            <div className="space-y-1.5 max-h-48 overflow-y-auto">
              {blockedBy.map((user) => (
                <div key={user.userId} className="flex items-center gap-2 px-3 py-2 bg-gray-50 dark:bg-white/[0.04] rounded-lg">
                  <div className="w-6 h-6 rounded-full bg-orange-100 dark:bg-orange-500/20 flex items-center justify-center text-[10px] font-bold text-orange-600 dark:text-orange-400">
                    {user.alias?.[0]?.toUpperCase() || '?'}
                  </div>
                  <span className="text-[13px] text-gray-900 dark:text-white font-medium truncate">
                    {user.alias}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
