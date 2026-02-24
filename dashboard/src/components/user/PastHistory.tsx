import { useQuery } from '@tanstack/react-query';
import { getUserRemovals, getUserArchives } from '../../api/client';
import type { UserRemoval, UserArchiveRecord } from '../../types';

interface PastHistoryProps {
  userId: number;
}

const reasonLabels: Record<string, string> = {
  rejected: 'Rejected',
  quota_weekly: 'Weekly Quota',
  quota_initial: 'Initial Quota',
  kicked: 'Kicked',
  banned: 'Banned',
  incomplete: 'Incomplete',
  admin_manual: 'Admin Action',
  account_blocked_bot: 'Blocked Bot',
  account_deactivated: 'Deactivated',
  bot_migration: 'Bot Migration',
  other: 'Other',
};

function formatDate(dateStr: string): string {
  return new Date(dateStr).toLocaleDateString('en-US', {
    month: 'short', day: 'numeric', year: 'numeric',
  });
}

function RemovalItem({ removal }: { removal: UserRemoval }) {
  return (
    <div className="p-3 bg-red-50 dark:bg-red-500/5 rounded-xl border border-red-100 dark:border-red-500/10">
      <div className="flex items-center justify-between mb-1">
        <span className="text-[13px] font-medium text-red-700 dark:text-red-400">
          {reasonLabels[removal.reason] || removal.reason}
        </span>
        <span className="text-[11px] text-gray-400 dark:text-gray-500">
          {formatDate(removal.removedAt)}
        </span>
      </div>
      {removal.reasonText && (
        <p className="text-[12px] text-gray-600 dark:text-gray-400">{removal.reasonText}</p>
      )}
      <div className="flex items-center gap-3 mt-1.5 text-[11px] text-gray-400 dark:text-gray-500">
        {removal.userAlias && <span>Alias: {removal.userAlias}</span>}
        {removal.removedByAdminAlias && <span>By: {removal.removedByAdminAlias}</span>}
        {removal.acknowledgedAt && <span>Acknowledged</span>}
      </div>
    </div>
  );
}

function ArchiveItem({ archive }: { archive: UserArchiveRecord }) {
  return (
    <div className="p-3 bg-gray-50 dark:bg-white/[0.04] rounded-xl border border-gray-100 dark:border-white/[0.06]">
      <div className="flex items-center justify-between mb-1">
        <div className="flex items-center gap-2">
          <span className="text-[13px] font-medium text-gray-700 dark:text-gray-300">
            {archive.alias || 'No alias'}
          </span>
          <span className="px-1.5 py-0.5 text-[10px] font-medium rounded bg-gray-200 dark:bg-white/10 text-gray-600 dark:text-gray-400">
            {archive.role}
          </span>
        </div>
        <span className="text-[11px] text-gray-400 dark:text-gray-500">
          {formatDate(archive.archivedAt)}
        </span>
      </div>
      <div className="flex items-center gap-3 text-[12px] text-gray-500 dark:text-gray-400">
        <span>{reasonLabels[archive.deletionReason] || archive.deletionReason}</span>
        <span>Rep: {archive.reputation}</span>
        {archive.restoredAt && (
          <span className="text-green-600 dark:text-green-400">
            Restored {formatDate(archive.restoredAt)}
          </span>
        )}
      </div>
    </div>
  );
}

export default function PastHistory({ userId }: PastHistoryProps) {
  const { data: removalsData, isLoading: removalsLoading } = useQuery({
    queryKey: ['user-removals', userId],
    queryFn: () => getUserRemovals(userId),
  });

  const { data: archivesData, isLoading: archivesLoading } = useQuery({
    queryKey: ['user-archives', userId],
    queryFn: () => getUserArchives(userId),
  });

  const removals = removalsData?.removals || [];
  const archives = archivesData?.archives || [];
  const isLoading = removalsLoading || archivesLoading;
  const hasData = removals.length > 0 || archives.length > 0;

  if (!isLoading && !hasData) return null;

  return (
    <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
      <h2 className="text-[17px] font-semibold mb-5 text-gray-900 dark:text-white">Past History</h2>

      {isLoading ? (
        <div className="flex items-center justify-center py-4">
          <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-blue-600" />
        </div>
      ) : (
        <div className="space-y-4">
          {removals.length > 0 && (
            <div>
              <p className="text-[13px] font-medium text-gray-500 dark:text-gray-400 mb-2">
                Removal Records ({removals.length})
              </p>
              <div className="space-y-2">
                {removals.map((r) => <RemovalItem key={r.id} removal={r} />)}
              </div>
            </div>
          )}

          {archives.length > 0 && (
            <div>
              <p className="text-[13px] font-medium text-gray-500 dark:text-gray-400 mb-2">
                Archived Records ({archives.length})
              </p>
              <div className="space-y-2">
                {archives.map((a) => <ArchiveItem key={a.archiveId} archive={a} />)}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
