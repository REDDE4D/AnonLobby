import { useQuery } from '@tanstack/react-query';
import { getUserApprovalHistory } from '../../api/client';

interface ApprovalHistoryProps {
  userId: number;
}

const STATUS_STYLES: Record<string, { bg: string; text: string; label: string }> = {
  pending: { bg: 'bg-yellow-100 dark:bg-yellow-500/20', text: 'text-yellow-700 dark:text-yellow-400', label: 'Pending' },
  approved: { bg: 'bg-green-100 dark:bg-green-500/20', text: 'text-green-700 dark:text-green-400', label: 'Approved' },
  rejected: { bg: 'bg-red-100 dark:bg-red-500/20', text: 'text-red-700 dark:text-red-400', label: 'Rejected' },
  blocked: { bg: 'bg-red-100 dark:bg-red-500/20', text: 'text-red-700 dark:text-red-400', label: 'Blocked' },
};

export default function ApprovalHistory({ userId }: ApprovalHistoryProps) {
  const { data, isLoading } = useQuery({
    queryKey: ['user-approval-history', userId],
    queryFn: () => getUserApprovalHistory(userId),
  });

  if (isLoading) {
    return (
      <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
        <h2 className="text-[17px] font-semibold mb-5 text-gray-900 dark:text-white">Approval History</h2>
        <div className="animate-pulse space-y-3">
          <div className="h-4 bg-gray-200 dark:bg-white/10 rounded w-1/2" />
          <div className="h-4 bg-gray-200 dark:bg-white/10 rounded w-1/3" />
        </div>
      </div>
    );
  }

  const approvals = data?.approvals || [];

  return (
    <div className="bg-white dark:bg-[#1c1c1e] rounded-2xl border border-black/[0.04] dark:border-white/[0.08] shadow-sm p-6">
      <h2 className="text-[17px] font-semibold mb-5 text-gray-900 dark:text-white">Approval History</h2>

      {approvals.length === 0 ? (
        <p className="text-[13px] text-gray-400 dark:text-gray-500 italic">No approval records</p>
      ) : (
        <div className="space-y-3">
          {approvals.map((approval) => {
            const style = STATUS_STYLES[approval.status] || STATUS_STYLES.pending;
            return (
              <div key={approval.id} className="relative pl-6 pb-3 border-l-2 border-gray-200 dark:border-white/[0.08] last:pb-0">
                {/* Timeline dot */}
                <div className={`absolute -left-[5px] top-1 w-2 h-2 rounded-full ${
                  approval.status === 'approved' ? 'bg-green-500' :
                  approval.status === 'rejected' || approval.status === 'blocked' ? 'bg-red-500' :
                  'bg-yellow-500'
                }`} />

                <div className="flex items-center gap-2 mb-1">
                  <span className={`px-2 py-0.5 text-[11px] font-medium rounded-md ${style.bg} ${style.text}`}>
                    {style.label}
                  </span>
                  <span className="text-[11px] text-gray-400 dark:text-gray-500">
                    {new Date(approval.createdAt).toLocaleString()}
                  </span>
                </div>

                {approval.introductionText && (
                  <p className="text-[13px] text-gray-700 dark:text-gray-300 bg-gray-50 dark:bg-white/[0.04] rounded-lg p-2.5 mt-1.5 italic">
                    "{approval.introductionText}"
                  </p>
                )}

                {approval.moderatorAlias && (
                  <p className="text-[12px] text-gray-400 dark:text-gray-500 mt-1">
                    By: {approval.moderatorAlias}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
